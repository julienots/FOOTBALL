// Course cycliste déterministe : 126 coureurs sur les derniers kilomètres d'une étape.
// Physique réelle (puissance, aérodynamique, pente, poids, aspiration), réserve d'énergie
// anaérobie (W'), fatigue, échappée et poursuite du peloton, équipiers qui roulent,
// attaques dans les cols, coureurs lâchés, trains de sprint, chutes et crevaisons.
// Recalculer l'étape depuis le début donne exactement la même course.
import { RNG, clamp } from '../core/rng.js';
import { getPeloton, getCourse, sampleCourse, KOM_POINTS, FINISH_POINTS, BONUS } from './data.js';

export const CDT = 0.2;          // pas de simulation (s)
const RHO = 1.2, G = 9.81, CRR = 0.0045, CDA = 0.32, BIKE = 7.5;
const GROUP_GAP = 12;            // m : au-delà, deux coureurs ne sont plus dans le même groupe
const MAX_T = 3050;              // s : durée maximale de la retransmission en direct

const powerAt = (v, grade, kg, df) => 0.5 * RHO * CDA * df * v * v * v + (kg + BIKE) * G * (CRR + grade / 100) * v;
function speedAt(P, grade, kg, df, v0 = 10) {
  const a = 0.5 * RHO * CDA * df, b = (kg + BIKE) * G * (CRR + grade / 100);
  let v = Math.max(3, v0);
  for (let i = 0; i < 6; i++) {
    const f = a * v * v * v + b * v - P;
    const d = Math.max(0.6, 3 * a * v * v + b);
    v = clamp(v - f / d, 0.8, 30);
  }
  return v;
}
// abri dans un groupe selon la position (seul l'aérodynamique est réduite)
const draftOf = (k) => (k <= 0 ? 1 : k === 1 ? 0.64 : k < 8 ? 0.58 : 0.53);

export class StageSim {
  constructor({ stage }) {
    this.stage = stage;
    this.C = getCourse(stage);
    this.len = this.C.len;
    this.rng = new RNG(stage.seed + '-race');
    const rng = this.rng;
    const P = getPeloton();
    this.wall = 0; this.t = 0; this.tick = 0;
    this.events = []; this.cursor = 0;
    this.finished = false; this.results = []; this.kom = {}; this.komLog = []; this.summitIdx = 0;
    this.km = Math.ceil(this.len / 1000);
    this.flagged = {};
    // forme du jour de chaque coureur
    this.R = P.riders.map((d, i) => ({
      d, i, s: 0, v: 12, lat: 0, wp: d.wp, wpMax: d.wp, form: clamp(1 + rng.normal(0, 0.022), 0.93, 1.06),
      fat: 0, mode: 'pack', modeT: 0, stopT: 0, fin: false, finT: 0, place: 0, pw: 200, stand: false, pull: false, gi: 0, k: 0,
    }));
    // situation au début de la retransmission : une échappée devant le peloton
    const type = stage.type;
    const eligible = this.R.filter(r => r.d.role !== 'leader' && r.d.role !== 'sprinteur' && (type !== 'plat' || r.d.role !== 'grimpeur'));
    const nBreak = type === 'plat' ? rng.int(2, 5) : rng.int(3, 7);
    rng.shuffle(eligible);
    const brk = [];
    const usedTeams = new Set();
    for (const r of eligible) { if (brk.length >= nBreak) break; if (usedTeams.has(r.d.team) && rng.chance(0.8)) continue; usedTeams.add(r.d.team); brk.push(r); }
    const gap0 = type === 'plat' ? rng.range(70, 200) : type === 'accidente' ? rng.range(60, 220) : rng.range(90, 300);
    this.gap0 = gap0;
    brk.forEach((r, k) => { r.s = gap0 * 12.5 - k * 1.9; r.brk = true; r.lat = (k % 2) * 0.6 - 0.3; });
    // peloton groupé derrière, les équipes de leaders et de sprinteurs devant
    const pel = this.R.filter(r => !r.brk);
    rng.shuffle(pel);
    pel.sort((a, b) => this.prio(b) - this.prio(a));
    pel.forEach((r, k) => { r.s = -this.depth(k, pel.length); r.lat = this.latOf(k, pel.length); });
    this.breakIds = brk.map(r => r.d.id);
    // plan de poursuite : à quel kilomètre de l'arrivée le peloton veut reprendre l'échappée
    const surv = type === 'plat' ? 0.18 : type === 'accidente' ? 0.3 : 0.38;
    this.catchKm = rng.chance(surv) ? -3 : type === 'plat' ? rng.range(2.5, 9) : rng.range(4, 14);
    this.chaseTeams = this.pickChaseTeams();
    this.pullers = [];
    this.pullT = 0;
    this.sorted = [...this.R].sort((a, b) => b.s - a.s);
    this.groups = [];
    this.buildGroups();
    this.lastBreakCount = brk.length;
    this.markers = [10, 5, 3, 2, 1].filter(k => k * 1000 < this.len - 200);
    this.emit('join', { km: this.len / 1000, n: brk.length, names: brk.map(r => r.d.short), gap: Math.round(gap0) });
  }

  // ---------- Utilitaires ----------
  emit(type, d = {}) {
    this.events.push({ type, t: this.t, kmLeft: Math.max(0, (this.len - this.front()) / 1000), ...d });
    if (this.events.length > 400) { this.events.splice(0, 200); this.cursor = Math.max(0, this.cursor - 200); }
  }
  pullEvents() { const o = this.events.slice(this.cursor); this.cursor = this.events.length; return o; }
  front() { let m = -1e9; for (const r of this.R) if (!r.fin && r.s > m) m = r.s; return m < -1e8 ? this.len : m; }
  prio(r) { const role = r.d.role; return (role === 'leader' ? 3 : role === 'sprinteur' || role === 'poisson' ? 2 : 0) + (r.d.star ? 1 : 0) + this.rng.next(); }
  depth(k, n) { if (n <= 8) return k * 1.9; const w = n > 40 ? 6 : n > 15 ? 4 : 3; return 0.4 + Math.floor(k / w) * 1.75; }
  latOf(k, n) { if (n <= 2) return 0; if (n <= 8) return (k % 2) * 0.7 - 0.35; const w = n > 40 ? 6 : n > 15 ? 4 : 3; return ((k % w) - (w - 1) / 2) * 0.85 + (Math.floor(k / w) % 2) * 0.35; }
  ftpEff(r) {
    const prog = clamp(this.t / 2700, 0, 1.3);
    return r.d.ftp * r.form * (1 - 0.05 * (1.05 - r.d.endurance) * prog * 2 - r.fat);
  }
  pickChaseTeams() {
    const P = getPeloton(), type = this.stage.type, brkTeams = new Set(this.breakIds.map(id => P.byId[id].team));
    const want = P.teams.filter(t => !brkTeams.has(t.id) && t.riders.some(r => (type === 'plat' ? r.role === 'sprinteur' : r.role === 'leader')));
    return this.rng.shuffle(want).slice(0, type === 'plat' ? 3 : 2).map(t => t.id);
  }
  syncTo(target, maxSteps = Infinity) {
    let n = 0;
    while (n < maxSteps) {
      if (this.finished) return true;
      if (this.wall >= target) return false;
      this.step(); n++;
    }
    return false;
  }

  // ---------- Groupes ----------
  buildGroups() {
    const S = this.sorted;
    S.sort((a, b) => (a.fin === b.fin ? b.s - a.s : a.fin ? 1 : -1));
    const groups = [];
    let cur = null;
    for (const r of S) {
      if (r.fin) continue;
      if (!cur || cur.last.s - r.s > GROUP_GAP || r.stopT > 0 || cur.stopped) { cur = { m: [], last: r, stopped: r.stopT > 0 }; groups.push(cur); }
      cur.m.push(r); cur.last = r;
    }
    let main = null;
    for (const g of groups) { g.front = g.m[0]; if (!main || g.m.length > main.m.length) main = g; }
    groups.forEach((g, gi) => { g.idx = gi; for (const r of g.m) r.gi = gi; });
    this.groups = groups; this.main = main;
  }

  // ---------- Pas de simulation ----------
  step() {
    this.tick++; this.wall += CDT; this.t += CDT;
    const rng = this.rng;
    if (this.tick % 5 === 0) { this.buildGroups(); this.tactics(); }
    const groups = this.groups, main = this.main;
    const mainIdx = main ? main.idx : 0;
    for (const g of groups) {
      // ordre interne : ceux qui roulent en tête, puis les autres
      const pullers = g.m.filter(r => r.pull && r.mode === 'pack');
      let others = g.m.filter(r => !(r.pull && r.mode === 'pack'));
      // dernier kilomètres d'une arrivée au sprint : les trains remontent leurs sprinteurs
      const leftG = this.len - g.m[0].s;
      if (leftG < 3500 && g.m.length > 5 && /sprint|descente/.test(this.stage.finish)) {
        const key = (r) => (r.mode === 'leadout' ? 0 : r.d.role === 'sprinteur' ? 1 : r.d.role === 'poisson' ? 1.5 : r.d.role === 'leader' ? 2.5 : 3);
        others = others.map((r, i) => [r, key(r) + i * 0.02]).sort((a, b) => a[1] - b[1]).map(x => x[0]);
      }
      const order = pullers.concat(others);
      const n = order.length;
      const fr = order[0];
      const pf = sampleCourse(this.C, fr.s);
      // puissance de tête du groupe
      let Pfront, dfFront = 1;
      const ahead = g.idx > 0 ? groups[g.idx - 1] : null;
      const gapAhead = ahead ? (ahead.last.s - fr.s) / Math.max(4, fr.v) : 0;
      const kmLeft = (this.len - fr.s) / 1000;
      if (g.idx < mainIdx) {
        // échappée : relais partagés
        let sum = 0; for (const r of g.m) sum += this.ftpEff(r);
        Pfront = (sum / n) * (kmLeft < 4 ? 1.0 : 0.93);
        dfFront = n === 1 ? 1 : (1 + (n - 1) * 0.62) / n;
      } else if (g === main) {
        const gapHead = g.idx > 0 ? (groups[0].m[0].s - fr.s) / Math.max(4, fr.v) : 0;
        Pfront = this.mainPower(g, fr, pf, kmLeft, gapHead);
        // poursuite organisée : plusieurs équipiers se relaient en tête
        if (g.idx > 0 && pf.g < 3 && this.catchKm > -1) dfFront = 0.74;
      } else {
        const leaderIn = g.m.some(r => r.d.role === 'leader');
        const chasing = gapAhead < 50 && (leaderIn || n <= 6) && kmLeft > 0.3;
        Pfront = this.ftpEff(fr) * (chasing ? 0.95 : this.stage.type === 'montagne' ? 0.8 : 0.84);
        dfFront = n === 1 ? 1 : (1 + (n - 1) * 0.62) / n;
      }
      const vG = speedAt(Pfront, pf.g, fr.d.kg, dfFront, fr.v);
      g.v = vG; g.order = order; g.Pfront = Pfront;
      for (let k = 0; k < n; k++) {
        const r = order[k];
        r.k = k;
        this.moveRider(r, g, k, n, vG, fr);
      }
    }
    // après la ligne : les coureurs se relèvent et roulent jusqu'à l'aire d'arrivée
    for (const r of this.R) if (r.fin && r.s < this.len + 220) { r.v = Math.max(3.5, r.v - 0.6 * CDT); r.s += r.v * CDT; r.stand = false; r.pw = 60; }
    // arrivée
    for (const r of this.R) {
      if (r.fin || r.s < this.len) continue;
      const over = (r.s - this.len) / Math.max(1, r.v);
      r.fin = true; r.finT = this.t - over; r.mode = 'done';
      this.results.push(r); r.place = this.results.length;
      if (r.place === 1) this.emit('win', { name: r.d.name, short: r.d.short, team: r.d.teamName, id: r.d.id, brk: !!r.brk, solo: true });
      if (r.place <= 3 || (r.place <= 10 && r.place === this.results.length)) this.emit('finish', { place: r.place, name: r.d.short, id: r.d.id });
    }
    if (this.results.length === 1 && this.results[0].place === 1 && !this.winMargin) {
      // écart avec le 2e (fixé dès que le 2e franchit la ligne)
    }
    if (this.results.length >= 2 && this.winMargin == null) {
      this.winMargin = this.results[1].finT - this.results[0].finT;
      this.emit('margin', { gap: this.winMargin, second: this.results[1].d.short });
    }
    // sommets : points du meilleur grimpeur
    const sm = this.C.summits[this.summitIdx];
    if (sm) {
      for (const r of this.sorted) {
        if (r.s < sm.s || r._sum === this.summitIdx + 1) continue;
        r._sum = this.summitIdx + 1;
        sm.order = sm.order || [];
        if (!this.komSeen) this.komSeen = {};
        const key = this.summitIdx;
        this.komSeen[key] = (this.komSeen[key] || 0) + 1;
        const pos = this.komSeen[key];
        const pts = (KOM_POINTS[sm.cat] || [])[pos - 1];
        if (pts) { this.kom[r.d.id] = (this.kom[r.d.id] || 0) + pts; }
        if (pos === 1) this.emit('kom', { name: r.d.short, full: r.d.name, climb: sm.name, cat: sm.cat, pts: pts || 0, id: r.d.id });
      }
      if (this.R.every(r => r.s >= sm.s || r.fin)) this.summitIdx++;
    }
    // panneaux kilométriques
    const fp = this.front();
    while (this.markers.length && this.len - fp <= this.markers[0] * 1000) { const k = this.markers.shift(); this.emit('km', { km: k }); }
    if (this.results.length >= this.R.length || this.t > MAX_T || (this.results.length && this.t > this.results[0].finT + 360)) this.finish();
  }

  mainPower(g, fr, pf, kmLeft, gapAhead) {
    const type = this.stage.type;
    const grade = pf.g;
    const climbing = grade > 3.2;
    const breakAhead = g.idx > 0;
    let P;
    if (climbing) {
      // tempo des équipiers des favoris : sélection par l'arrière
      P = this.ftpEff(fr) * (fr.pull ? 0.92 : 0.86);
      if (type === 'montagne' && kmLeft < 6) P = this.ftpEff(fr) * 0.95;
    } else if (breakAhead) {
      // poursuite pilotée : écart voulu qui diminue jusqu'au point de jonction prévu
      const startKm = this.len / 1000;
      const want = this.gap0 * clamp((kmLeft - this.catchKm) / Math.max(1, startKm - this.catchKm), 0, 1) - 20;
      const err = gapAhead - want;
      P = clamp(330 + err * 4 + (kmLeft < 10 ? 30 : 0), 240, 540);
      if (kmLeft < this.catchKm + 1.5) P = 540; // on rentre à fond
      if (this.catchKm < 0) P = Math.min(P, 330); // l'échappée va au bout
    } else {
      // pas d'échappée : tempo qui monte vers l'arrivée
      P = 280 + 220 * clamp((8 - kmLeft) / 8, 0, 1);
    }
    if (grade < -2.5) P = Math.min(P, 160);
    return P;
  }

  moveRider(r, g, k, n, vG, fr) {
    const rng = this.rng;
    const p = sampleCourse(this.C, r.s);
    const grade = p.g;
    const ftp = this.ftpEff(r);
    let vT, P;
    // aspiration derrière n'importe quel coureur juste devant
    const dfFree = k > 0 ? draftOf(k) : 1;
    if (r.stopT > 0) {
      r.stopT -= CDT; vT = 0; P = 0;
      if (r.stopT <= 0) { r.mode = 'chase'; r.modeT = 60; this.flagged[r.d.id] = 0; }
    } else if (r.mode === 'attack' || r.mode === 'bridge' || r.mode === 'chase') {
      const boost = r.mode === 'attack' ? 1.24 : r.mode === 'bridge' ? 1.18 : 1.06;
      P = ftp * boost;
      if (r.wp <= 0) P = ftp * 0.97;
      vT = speedAt(P, grade, r.d.kg, k > 0 ? dfFree : 1, r.v);
      r.modeT -= CDT;
      if (r.modeT <= 0 || r.wp <= 0) r.mode = k > 0 ? 'pack' : 'solo';
    } else if (r.mode === 'solo' && k > 0) {
      r.mode = 'pack'; vT = vG; P = powerAt(vT, grade, r.d.kg, dfFree);
    } else if (r.mode === 'sprint') {
      const el = r.modeT; r.modeT += CDT;
      P = r.d.sprint * r.form * (el < 9 ? 1 : Math.max(0.6, 1 - (el - 9) * 0.05)) * (1 - r.fat * 0.5);
      vT = speedAt(P, grade, r.d.kg, k > 0 ? Math.max(0.75, dfFree) : 1, r.v);
    } else if (r.mode === 'leadout') {
      r.modeT -= CDT;
      P = Math.max(ftp * 1.35, r.d.sprint * 0.55);
      vT = speedAt(P, grade, r.d.kg, k > 0 ? dfFree : 1, r.v);
      if (r.modeT <= 0) { r.mode = 'spent'; }
    } else if (r.mode === 'spent') {
      P = 170; vT = speedAt(P, grade, r.d.kg, dfFree, r.v);
    } else if (r.mode === 'solo' || k === 0) {
      // en tête de son groupe : impose l'allure du groupe (ou sa propre allure seul)
      vT = vG; P = powerAt(vT, grade, r.d.kg, g.m.length > 1 && g.idx < (this.main ? this.main.idx : 0) ? (1 + (n - 1) * 0.62) / n : 1);
      if (r.mode === 'solo') { P = ftp * (this.len - r.s < 3000 ? 1.03 : 0.98); vT = speedAt(P, grade, r.d.kg, 1, r.v); }
    } else {
      // dans le groupe : suivre la roue et tenir sa place
      const sT = fr.s - this.depth(k, n);
      const corr = clamp((sT - r.s) * 0.22, -0.9, 0.9);
      const want = vG + corr;
      const need = powerAt(want, grade, r.d.kg, dfFree);
      const cap = r.wp > 300 ? ftp * 1.6 : ftp * 0.985;
      if (need <= cap) { vT = want; P = need; }
      else { P = cap; vT = speedAt(cap, grade, r.d.kg, dfFree, r.v); }
    }
    // limites physiques : virages en descente, vitesse maximale
    const vCorner = Math.sqrt((5.2 * r.d.descent + 1.2) / Math.max(1e-4, Math.abs(p.k)));
    vT = Math.min(vT, vCorner, 24);
    // énergie anaérobie : dépense au-dessus du seuil, récupération en dessous
    if (P > ftp) r.wp = Math.max(0, r.wp - (P - ftp) * CDT);
    else r.wp = Math.min(r.wpMax, r.wp + (ftp - P) * CDT * 0.55);
    if (r.pull && P > ftp * 0.85) r.fat = Math.min(0.12, r.fat + CDT * 0.000045 * (P / ftp));
    r.pw = P;
    const acc = vT > r.v ? (r.mode === 'sprint' ? 1.6 : r.mode === 'attack' ? 1.1 : 0.55) : 1.8;
    r.v += clamp(vT - r.v, -acc * CDT, acc * CDT);
    r.s += r.v * CDT;
    // position latérale sur la route
    const latT = r.mode === 'solo' || r.mode === 'attack' ? (r.d.num % 3 - 1) * 0.8 : n > 1 ? this.latOf(k, n) : 0;
    r.lat += (latT - r.lat) * Math.min(1, CDT * 0.8);
    r.stand = r.mode === 'sprint' || r.mode === 'attack' || (grade > 7 && P > ftp * 1.05);
  }

  // ---------- Tactique (chaque seconde) ----------
  tactics() {
    const rng = this.rng, type = this.stage.type, fin = this.stage.finish;
    const groups = this.groups, main = this.main;
    if (!main) return;
    const fr = main.m[0];
    const kmLeft = (this.len - fr.s) / 1000;
    // équipiers qui roulent en tête du peloton (relais d'environ une minute)
    this.pullT -= 1;
    if (this.pullT <= 0) {
      for (const r of this.R) r.pull = false;
      const climbing = sampleCourse(this.C, fr.s).g > 3;
      const pool = main.m.filter(r => r.mode === 'pack' && (r.d.role === 'equipier' || r.d.role === 'rouleur' || (climbing && r.d.role === 'grimpeur')) && this.chaseTeams.includes(r.d.team) && r.fat < 0.09);
      const pool2 = pool.length ? pool : main.m.filter(r => r.mode === 'pack' && (r.d.role === 'equipier' || r.d.role === 'rouleur' || r.d.role === 'grimpeur') && r.fat < 0.1);
      if (pool2.length) { const pick = rng.pick(pool2); pick.pull = true; this.pullers = [pick]; }
      this.pullT = rng.range(40, 80);
    }
    // échappée reprise ?
    const brkAhead = groups.filter(g => g.idx < main.idx).reduce((a, g) => a + g.m.length, 0);
    if (brkAhead > 0) this.brkFor = (this.brkFor || 0) + 1;
    if (this.lastBreakCount > 0 && brkAhead === 0) {
      if (this.brkFor > 25 && kmLeft > 0.4) this.emit('caught', { km: kmLeft, solo: this.lastBreakCount === 1, first: !this.caughtMain });
      this.caughtMain = true; this.brkFor = 0;
    }
    this.lastBreakCount = brkAhead;
    // un coureur seul en tête
    const lead = groups[0];
    if (lead && lead.m.length === 1 && groups[1] && this.results.length === 0 && kmLeft > 0.3) {
      const r = lead.m[0];
      const gap = (r.s - groups[1].m[0].s) / Math.max(5, r.v);
      if (gap > 12 && this.flagged['solo' + r.d.id] !== 1) { this.flagged['solo' + r.d.id] = 1; this.emit('solo', { name: r.d.short, full: r.d.name, gap: Math.round(gap), id: r.d.id }); }
    }
    // favoris lâchés : en retard sur le groupe qui compte le plus de favoris
    const fav = (role) => { let best = null, bc = 0; for (const g of groups) { const c = g.m.filter(x => x.d.role === role).length; if (c > bc) { bc = c; best = g; } } return best; };
    if (kmLeft > 0.5 && this.results.length === 0) {
      for (const role of ['leader', 'sprinteur']) {
        if (role === 'sprinteur' && fin !== 'sprint') continue;
        const fg = fav(role);
        if (!fg) continue;
        for (const g of groups) {
          if (g.idx <= fg.idx) continue;
          for (const r of g.m) {
            if (r.d.role !== role || this.flagged[r.d.id] === 1 || r.stopT > 0) continue;
            const gap = (fg.last.s - r.s) / Math.max(4, r.v);
            if (gap > 15) { this.flagged[r.d.id] = 1; this.emit('dropped', { name: r.d.short, full: r.d.name, role, id: r.d.id, gap: Math.round(gap) }); }
          }
        }
      }
    }
    // incidents : crevaisons et chutes
    if (kmLeft > 1.5) {
      if (rng.chance(1.1 / 2700)) {
        const r = rng.pick(main.m); r.stopT = rng.range(16, 26); r.mode = 'pack';
        this.emit('puncture', { name: r.d.short, full: r.d.name, team: r.d.teamName, id: r.d.id });
      }
      if (rng.chance((type === 'plat' ? 0.45 : 0.28) / 2700) && main.m.length > 20) {
        const k0 = rng.int(5, main.m.length - 5), cnt = rng.int(1, 4);
        const who = main.m.slice(k0, k0 + cnt);
        for (const r of who) { r.stopT = rng.range(14, 40); r.fat += rng.range(0.01, 0.04); r.mode = 'pack'; }
        this.emit('crash', { names: who.map(r => r.d.short), n: who.length });
      }
    }
    // attaques
    for (const g of groups) {
      if (g.m.length < 2) continue;
      const gf = g.m[0];
      const left = (this.len - gf.s) / 1000;
      const grade = sampleCourse(this.C, gf.s + 150).g;
      const isBreak = g.idx < main.idx;
      for (const r of g.m) {
        if (r.mode !== 'pack' || r.stopT > 0 || r.wp < r.wpMax * 0.65) continue;
        const role = r.d.role;
        let p = 0;
        if (type === 'montagne' && grade > 4.5) {
          if (role === 'leader') p = left < 9 ? 0.0035 + (left < 4 ? 0.006 : 0) : left < 16 ? 0.0006 : 0;
          else if (role === 'grimpeur' && !isBreak) p = left < 12 ? 0.0015 : 0.0002;
          if (isBreak && (role === 'grimpeur' || role === 'puncheur' || role === 'leader')) p = left < 10 ? 0.004 : 0.0008;
        } else if (type === 'accidente' && grade > 3.5) {
          if (role === 'puncheur' || role === 'leader') p = left < 14 ? 0.003 : 0.0004;
          if (isBreak) p = left < 12 ? 0.004 : 0.001;
        } else if (isBreak && left < 5 && left > 0.6 && g.m.length > 1) {
          p = 0.006; // l'échappée se disloque dans le final
        } else if (!isBreak && left < 12 && left > 2 && (role === 'rouleur' || role === 'puncheur') && type !== 'montagne') {
          p = 0.00012; // contre-attaque
        }
        if (fin === 'sprint' && !isBreak && left < 2.5) p = 0;
        if (p && rng.chance(p * 0.45 * (r.d.star ? 1.3 : 1))) this.attack(r, g, left);
      }
    }
    // final : trains de sprint et sprints
    for (const g of groups.slice(0, 3)) {
      const gf = g.m[0];
      const left = this.len - gf.s;
      if (left > 1300 || gf.launched) continue;
      const flatFinish = fin === 'sprint' || fin === 'sprint-reduit' || fin === 'descente';
      if (flatFinish && g.m.length >= 6 && left < 1250) {
        this.leadTeams = this.leadTeams || new Set();
        const sprinters = g.m.filter(r => r.d.role === 'sprinteur' && !this.leadTeams.has(r.d.team));
        sprinters.forEach(sp => this.leadTeams.add(sp.d.team));
        let any = false;
        for (const sp of sprinters) {
          const mates = g.m.filter(x => x.d.team === sp.d.team && x !== sp && (x.d.role === 'poisson' || x.d.role === 'rouleur') && x.mode === 'pack');
          mates.forEach((m, j) => { m.mode = 'leadout'; m.modeT = rng.range(12, 22) + j * 10; any = true; });
        }
        if (any) this.emit('leadout', { team: sprinters.length ? sprinters[0].d.teamName : '' });
      }
      const launch = fin === 'puncheur' ? 300 : fin === 'sommet' ? 400 : 260;
      if (left < launch) {
        for (const r of g.m) r.launched = true;
        // les plus rapides lancent le sprint selon leur placement
        const cand = g.m.filter(r => r.mode !== 'spent' && r.stopT <= 0).slice(0, 25);
        let first = null;
        for (const r of cand) {
          const fast = r.d.role === 'sprinteur' || r.d.role === 'puncheur' || r.d.role === 'leader' || r.d.role === 'poisson';
          if (!fast && rng.chance(0.7)) continue;
          r.mode = 'sprint'; r.modeT = -rng.range(0, 1.6) * (r.k / 6);
          if (!first || r.d.sprint > first.d.sprint) first = r;
        }
        if (first && g.idx === 0) this.emit('sprint', { name: first.d.short, full: first.d.name, n: g.m.length });
      }
    }
  }

  attack(r, g, left) {
    const rng = this.rng;
    r.mode = 'attack'; r.modeT = rng.range(25, 60);
    this.emit('attack', { name: r.d.short, full: r.d.name, team: r.d.teamName, role: r.d.role, id: r.d.id, km: left, brk: g.idx < this.main.idx });
    // réponses : les meilleurs du groupe sautent dans la roue
    let resp = 0;
    for (const o of g.m) {
      if (o === r || o.mode !== 'pack' || o.wp < o.wpMax * 0.5) continue;
      const strong = o.d.ftp / (o.d.kg + BIKE) >= (r.d.ftp / (r.d.kg + BIKE)) * 0.95;
      const rival = o.d.role === 'leader' || (g.idx < this.main.idx);
      if (strong && rival && rng.chance(0.45) && resp < 3) {
        o.mode = 'bridge'; o.modeT = rng.range(15, 35); resp++;
        if (resp === 1) this.emit('respond', { name: o.d.short, full: o.d.name, of: r.d.short, id: o.d.id });
      }
    }
  }

  finish() {
    if (this.finished) return;
    // coureurs encore en course à la limite de temps : temps estimé
    for (const r of this.R) if (!r.fin) { r.fin = true; r.finT = this.t + (this.len - r.s) / Math.max(5, r.v); this.results.push(r); }
    this.results.sort((a, b) => a.finT - b.finT);
    this.results.forEach((r, i) => (r.place = i + 1));
    // règle des groupes : même temps pour un groupe qui arrive roue dans roue
    let base = this.results[0].finT;
    for (let i = 0; i < this.results.length; i++) {
      const r = this.results[i];
      if (i > 0 && r.finT - this.results[i - 1].finT <= 1.0) r.time = this.results[i - 1].time;
      else r.time = Math.round(r.finT);
      base = r.time;
    }
    this.finished = true;
    this.emit('end', {});
  }

  // ---------- Lecture ----------
  // Groupes pour l'habillage : tête de course, poursuivants, peloton...
  groupInfo() {
    const out = [];
    const g0 = this.groups[0];
    if (!g0) return out;
    for (const g of this.groups) {
      const f = g.m[0];
      const gap = g === g0 ? 0 : (g0.m[0].s - f.s) / Math.max(5, f.v);
      out.push({ n: g.m.length, gap, s: f.s, v: g.v || f.v, main: g === this.main, names: g.m.slice(0, 4).map(r => r.d.short), riders: g.m });
    }
    return out;
  }

  summary() {
    if (!this.finished) return null;
    const P = getPeloton();
    const pts = {};
    const table = FINISH_POINTS[this.stage.type] || FINISH_POINTS.plat;
    this.results.forEach((r, i) => { if (table[i]) pts[r.d.id] = table[i]; });
    const bonus = {};
    this.results.slice(0, 3).forEach((r, i) => (bonus[r.d.id] = BONUS[i]));
    const w = this.results[0];
    const baseTime = Math.round(((this.stage.totalKm - this.stage.liveKm) * 1000) / (this.stage.type === 'montagne' ? 10.6 : this.stage.type === 'accidente' ? 11.4 : 12.0));
    return {
      n: this.stage.n, edition: this.stage.edition,
      order: this.results.map(r => r.d.id),
      times: Object.fromEntries(this.results.map(r => [r.d.id, r.time - w.time])),
      raceTime: baseTime + w.time, winner: w.d.id, bonus, pts, kom: { ...this.kom },
      brk: !!w.brk, margin: this.winMargin || 0,
      avg: +(((this.stage.totalKm * 1000) / (baseTime + w.time)) * 3.6).toFixed(1),
    };
  }
}
