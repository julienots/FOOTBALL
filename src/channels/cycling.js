// Chaîne VÉLO+ : une étape du Grand Tour d'Azuria chaque heure, en direct.
// Présentation du profil, derniers kilomètres en direct (moto, hélicoptère, arrivée),
// écarts entre les groupes, commentaires, résultats et classements (maillots).
import { StageSim } from '../cycling/engine.js';
import { CyclingView } from '../cycling/view.js';
import { getStage, getCourse, getPeloton, STAGES, TOUR_NAME, TYPE_LABEL, CAT_LABEL, ROLE_LABEL } from '../cycling/data.js';
import { standingsBefore, standings, saveStage, cachedStage } from '../cycling/gc.js';
import { catchUp, budget } from '../core/catchup.js';
import { EPOCH } from '../data/season.js';
import { AdBreak, pickSpots } from '../tv/ads.js';
import { voice } from '../audio/voice.js';
import { audioCtx, StadiumSound } from '../audio/audio.js';
import { el, esc } from '../tv/overlay.js';

const CYCLE = 3600, PRE = 240;
const fmtTime = (ms) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const gapStr = (s) => { s = Math.round(s); return s < 60 ? `${s}"` : `${Math.floor(s / 60)}'${String(s % 60).padStart(2, '0')}"`; };
const gapSay = (s) => { s = Math.round(s); if (s < 60) return `${s} secondes`; const m = Math.floor(s / 60), r = s % 60; return `${m} minute${m > 1 ? 's' : ''}${r ? ' ' + r : ''}`; };
const hms = (s) => { s = Math.round(s); return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}'${String(s % 60).padStart(2, '0')}"`; };
const kmStr = (m) => (m >= 10000 ? (m / 1000).toFixed(0) : (m / 1000).toFixed(1)).replace('.', ',');
const JERSEY = { yellow: ['#ffd400', 'Maillot jaune'], green: ['#2e9d3a', 'Maillot vert'], polka: ['#fff', 'Maillot à pois'], white: ['#f5f5f5', 'Maillot blanc'] };

export class CyclingChannel {
  constructor(app, num) {
    this.app = app;
    this.id = 'cycling'; this.name = 'VÉLO+'; this.color = '#ffc400'; this.num = num;
    this.ads = new AdBreak(app.tvRoot, 'VÉLO+');
    this.tower = el('div', 'vl-tower hidden');
    this.prof = el('div', 'vl-prof hidden');
    this.cap = el('div', 'vl-cap hidden');
    app.tvRoot.append(this.tower, this.prof, this.cap);
    this.slot = null;
  }

  slotAt(t) {
    const slot = Math.floor((t - EPOCH) / (CYCLE * 1000));
    const start = EPOCH + slot * CYCLE * 1000;
    return { slot, start, go: start + PRE * 1000, end: start + CYCLE * 1000 };
  }

  stageOf(slot) {
    const s = ((slot % STAGES) + STAGES) % STAGES;
    return getStage(Math.floor(slot / STAGES), s);
  }

  async epg(now, count = 6) {
    const s = this.slotAt(now);
    return Array.from({ length: count }, (_, i) => {
      const st = this.stageOf(s.slot + i);
      return { start: s.start + i * CYCLE * 1000, end: s.start + (i + 1) * CYCLE * 1000, title: `${TOUR_NAME} · Étape ${st.num}`, sub: `${st.name} · ${TYPE_LABEL[st.type]} · ${st.totalKm} km`, live: i === 0 };
    });
  }

  prepare(now) {
    const s = this.slotAt(now);
    if (this.slot === s.slot && this.sim) return;
    if (this.view) { this.view.dispose(); this.view = null; }
    this.slot = s.slot; this.s = s;
    this.stage = this.stageOf(s.slot);
    this.course = getCourse(this.stage);
    this.sim = new StageSim({ stage: this.stage });
    const target = (now - s.go) / 1000;
    this.catching = target > 0;
    this.sim.pullEvents();
    this.introDone = false; this.saved = false; this.focus = null; this.post = null;
    this.before = null; this.after = null;
    const ed = this.stage.edition, n = this.stage.n, slot = s.slot;
    // classements avant l'étape (calculés en arrière-plan)
    standingsBefore(ed, n).then((st) => { if (this.slot === slot) { this.before = st; if (this.view) this.view.applyColors(st.jerseys); } }).catch((e) => console.warn('velo gc', e));
    if (this.visible) this.buildView();
  }

  buildView() {
    if (this.view || !this.sim) return;
    this.view = new CyclingView(this.app.renderer, { stage: this.stage, course: this.course, riders: getPeloton().riders }, this.app.settings.quality);
    if (this.before) this.view.applyColors(this.before.jerseys);
    this.app.resizeView(this.view);
    this.app.warmView(this.view);
  }

  enter() {
    this.visible = true;
    this.app.overlay.setChannel('VÉLO+', this.color);
    if (!this.crowd && audioCtx()) this.crowd = new StadiumSound();
    if (this.crowd) { this.crowd.fadeIn(); this.crowd.setVolume(0.12); }
    this.buildView();
  }

  leave() {
    this.visible = false;
    if (this.crowd) this.crowd.fadeOut();
    this.ads.close(); voice.stop();
    for (const e of [this.tower, this.prof, this.cap]) e.classList.add('hidden');
    this.app.parkView(this);
    this.app.overlay.hideAll();
  }

  update(dt, now) {
    const s = this.slotAt(now);
    if (this.slot !== s.slot) this.prepare(now);
    const R = this.sim;
    const target = (now - s.go) / 1000;
    if (this.catching) {
      this.catching = !catchUp(R, target, budget(this.visible));
      R.pullEvents();
      if (this.catching) { if (this.visible) this.app.showCatchUp(this, R.wall / target); return; }
    }
    if (target > 0) R.syncTo(target, 300);
    const events = R.pullEvents();
    if (R.finished && !this.saved) {
      this.saved = true;
      const sum = R.summary();
      saveStage(this.stage.edition, this.stage.n, sum);
      this.result = sum;
    }
    if (R.finished && this.before && !this.after) this.after = this.mergeAfter();
    if (!this.visible) return;
    this.app.hideLoader();
    const O = this.app.overlay;
    O.wallClock(new Date(now));
    const since = (now - s.start) / 1000;
    let phase;
    if (target < 0) phase = since < 60 ? { name: 'ads', t: since, len: 60, seed: 1 } : { name: 'pre' };
    else if (R.finished) {
      const left = (s.end - now) / 1000;
      phase = left < 150 ? { name: 'ads', t: 150 - left, len: 150, seed: 7 } : { name: 'post', t: (now - s.go) / 1000 - R.t };
    } else phase = { name: 'live' };
    this.commentate(events, phase);
    if (phase.name === 'ads') {
      this.ads.update(phase.t, pickSpots(s.slot * 13 + phase.seed, phase.len), true);
      for (const e of [this.tower, this.prof, this.cap]) e.classList.add('hidden');
      O.hideAll(); this.app.canvasVisible(false);
      return;
    }
    this.ads.update(0, [], false);
    this.app.canvasVisible(true);
    if (!this.view) this.buildView();
    this.pickFocus(dt, phase);
    if (this.crowd) this.crowd.update(this.crowdLevel(), dt);
    O.setLive(phase.name === 'post' ? 'APRÈS-COURSE' : phase.name === 'pre' ? 'AVANT-COURSE' : 'EN DIRECT');
    O.scorebug(null);
    this.drawTower(phase);
    this.drawProfile(phase);
    this.drawCaption(phase);
    this.panels(phase);
    const st = this.stage;
    O.setTicker([
      `VÉLO+ · ${TOUR_NAME} · Étape ${st.num}/${STAGES} : ${st.name} (${st.totalKm} km)`,
      `${TYPE_LABEL[st.type]}${this.course.summits.length ? ' · ' + this.course.summits.map(c => `${c.name} (${CAT_LABEL[c.cat]})`).join(' · ') : ''}`,
      `Prochaine étape : ${this.stageOf(this.slot + 1).name} à ${fmtTime(s.end + PRE * 1000)}`,
    ]);
    this.view.render(dt, R, this.focus, { camMode: phase.name === 'post' ? 'aerial' : phase.name === 'pre' ? 'aerial' : undefined, target: Math.max(0, target) });
  }

  crowdLevel() {
    const R = this.sim, g = this.focus && this.focus.g;
    if (!g) return 0.2;
    const s = g.m[0].s, left = this.course.len - s;
    let lvl = 0.15;
    for (const sm of this.course.summits) if (s > sm.s - 2500 && s < sm.s + 50) lvl = Math.max(lvl, 0.45 + (1 - (sm.s - s) / 2500) * 0.3);
    if (left < 2500) lvl = Math.max(lvl, 0.4 + (1 - left / 2500) * 0.5);
    return R.finished ? 0.35 : lvl;
  }

  // groupe suivi par la réalisation : la tête de course, le peloton ou un groupe en chasse
  pickFocus(dt, phase) {
    const R = this.sim;
    const G = R.groups;
    if (!G.length) { this.focus = null; return; }
    const lead = G[0].m[0];
    const left = this.course.len - lead.s;
    this.focusT = (this.focusT || 0) - dt;
    const cur = this.focus && G.find(g => g.m.includes(this.focus.r));
    if (this.focusT <= 0 || !cur) {
      let g = G[0];
      if (left > 2500 && G.length > 1) {
        const r = Math.random();
        const big = R.main;
        const ch = G.slice(1).filter(x => x !== big && x.m.length >= 2 && x.idx < (big ? big.idx : 99));
        if (r < 0.32 && big && big !== G[0]) g = big;
        else if (r < 0.45 && ch.length) g = pick(ch);
      }
      this.focusT = g === G[0] ? 26 : 16;
      this.focus = { r: g.m[0], g, changed: true };
    } else {
      this.focus.g = cur;
      if (cur.m[0] !== this.focus.r && cur.m.length) this.focus.r = cur.m[0];
    }
    // dans le final, on revient toujours sur la tête de course
    if (left < 2500 && this.focus.g !== G[0] && !R.finished) this.focus = { r: G[0].m[0], g: G[0], changed: true };
  }

  drawTower(phase) {
    const R = this.sim;
    if (phase.name !== 'live') { this.tower.classList.add('hidden'); return; }
    const G = R.groups;
    const lead = G[0] ? G[0].m[0] : null;
    const left = lead ? Math.max(0, this.course.len - lead.s) : 0;
    const P = getPeloton();
    const yellow = this.before && this.before.jerseys.yellow;
    const rows = [];
    let shown = 0;
    for (const g of G) {
      if (shown >= 6) break;
      const gap = g === G[0] ? 0 : (G[0].m[0].s - g.m[0].s) / Math.max(5, g.v || 10);
      if (g !== G[0] && gap < 3 && g.m.length < 3 && !g.main) continue;
      const label = g === R.main ? 'Peloton' : g.idx < (R.main ? R.main.idx : 0) ? (g.m.length === 1 ? g.m[0].d.short : g.idx === 0 ? 'Tête' : 'Contre') : g.m.length === 1 ? g.m[0].d.short : 'Groupe';
      const hasY = yellow && g.m.some(r => r.d.id === yellow);
      const dots = g.m.slice(0, 6).map(r => `<i style="background:${r.d.colors[0]}"></i>`).join('');
      rows.push(`<div class="vl-g ${this.focus && this.focus.g === g ? 'f' : ''}"><span class="vl-n">${g.m.length}</span><span class="vl-l">${esc(label)}${hasY ? ' <b class="vl-y">●</b>' : ''}</span><span class="vl-d">${dots}</span><em>${g === G[0] ? '' : '+' + gapStr(gap)}</em></div>`);
      shown++;
    }
    const grade = lead ? R.C.pts[Math.min(R.C.N - 1, Math.floor(lead.s / 10))].g : 0;
    const spd = G[0] ? (G[0].v || lead.v) * 3.6 : 0;
    const html = `<div class="vl-km"><span>ÉTAPE ${this.stage.num}</span><b>${kmStr(left)} km</b></div>${rows.join('')}<div class="vl-ft"><span>${spd.toFixed(0)} km/h</span><span class="${grade > 6 ? 'hot' : ''}">${grade >= 0 ? '↗' : '↘'} ${Math.abs(grade).toFixed(1).replace('.', ',')} %</span></div>`;
    if (html !== this._tw && performance.now() - (this._twT || 0) > 400) { this.tower.innerHTML = html; this._tw = html; this._twT = performance.now(); }
    this.tower.classList.remove('hidden');
    void P;
  }

  // mini profil de l'étape avec la position des groupes
  profileSvg(w, h, marks) {
    const C = this.course, pts = C.pts;
    const span = Math.max(80, C.maxY - C.minY);
    const X = (s) => (s / C.len) * w, Y = (y) => h - 4 - ((y - C.minY) / span) * (h - 16);
    let d = `M0,${h}`;
    for (let i = 0; i < pts.length; i += 10) d += `L${X(pts[i].s).toFixed(1)},${Y(pts[i].y).toFixed(1)}`;
    d += `L${w},${Y(pts[pts.length - 1].y).toFixed(1)}L${w},${h}Z`;
    const sum = C.summits.map(c => `<g><line x1="${X(c.s)}" x2="${X(c.s)}" y1="${Y(c.top)}" y2="${Y(c.top) - 6}" stroke="#fff"/><text x="${X(c.s)}" y="${Y(c.top) - 8}" text-anchor="middle">${CAT_LABEL[c.cat]}</text></g>`).join('');
    const m = (marks || []).map(([s, col, big]) => `<circle cx="${X(s).toFixed(1)}" cy="${Y(pts[Math.min(pts.length - 1, Math.floor(s / 10))].y).toFixed(1)}" r="${big ? 4 : 3}" fill="${col}" stroke="#000" stroke-width="1"/>`).join('');
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><defs><linearGradient id="vlg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#ffc400"/><stop offset="1" stop-color="#7a5200"/></linearGradient></defs><path d="${d}" fill="url(#vlg)" opacity=".85"/>${sum}<line x1="${w - 1}" x2="${w - 1}" y1="0" y2="${h}" stroke="#fff" stroke-dasharray="2 2"/>${m}</svg>`;
  }

  drawProfile(phase) {
    if (phase.name !== 'live') { this.prof.classList.add('hidden'); return; }
    const R = this.sim;
    const marks = R.groups.slice(0, 5).map((g, i) => [Math.min(this.course.len, g.m[0].s), g === R.main ? '#fff' : i === 0 ? '#ffd400' : '#ff7043', g === R.main]);
    if (!this._pfT || performance.now() - this._pfT > 1000) {
      this._pfT = performance.now();
      this.prof.innerHTML = this.profileSvg(300, 60, marks);
    }
    this.prof.classList.remove('hidden');
  }

  // bandeau du nom des coureurs filmés
  drawCaption(phase) {
    if (phase.name !== 'live' || !this.focus || !this.focus.g) { this.cap.classList.add('hidden'); return; }
    const g = this.focus.g, R = this.sim;
    const n = g.m.length;
    let txt;
    if (n === 1) { const d = g.m[0].d; txt = `<i style="background:${d.colors[0]}"></i><b>${esc(d.name)}</b> <span>${esc(d.teamName)}</span>`; }
    else if (g === R.main) txt = `<b>PELOTON</b> <span>${n} coureurs</span>`;
    else if (n <= 8) txt = `<b>${g.m.map(r => esc(r.d.short)).join(' · ')}</b>`;
    else txt = `<b>${g.idx === 0 ? 'GROUPE DE TÊTE' : 'GROUPE'}</b> <span>${n} coureurs · ${g.m.slice(0, 4).map(r => esc(r.d.short)).join(', ')}…</span>`;
    if (txt !== this._cap) { this.cap.innerHTML = txt; this._cap = txt; }
    this.cap.classList.remove('hidden');
  }

  mergeAfter() {
    const ed = this.stage.edition, n = this.stage.n;
    const sums = [];
    for (let i = 0; i < n; i++) sums.push(cachedStage(ed, i));
    sums.push(this.result);
    return standings(sums);
  }

  jerseyRow(st) {
    const P = getPeloton();
    return Object.entries(JERSEY).map(([k, [c, label]]) => {
      const id = st && st.jerseys[k];
      if (!id) return '';
      const d = P.byId[id];
      return `<div class="vl-j"><i style="background:${c}${k === 'polka' ? ';background-image:radial-gradient(#d50000 30%,transparent 32%);background-size:.45em .45em' : ''}"></i><span>${label}</span><b>${esc(d.name)}</b><small>${esc(d.teamName)}</small></div>`;
    }).join('');
  }

  panels(phase) {
    const O = this.app.overlay, R = this.sim, st = this.stage, P = getPeloton();
    if (phase.name === 'pre') {
      const key = 'vpre' + (this.before ? 'b' : '');
      if (O.panelKey !== key) {
        O.panelKey = key;
        const climbs = this.course.summits.map(c => `<div class="vl-c"><b>${esc(CAT_LABEL[c.cat])}</b> ${esc(c.name)} <small>${(c.km || 0).toFixed(1).replace('.', ',')} km à ${(c.grade || 0).toFixed(1).replace('.', ',')} % · sommet à ${kmStr(this.course.len - c.s)} km de l'arrivée</small></div>`).join('');
        const top = this.before && this.before.n ? `<div class="vl-sub">Classement général</div>${this.before.gc.slice(0, 5).map((g, i) => `<div class="vl-row"><b>${i + 1}</b><i style="background:${P.byId[g.id].colors[0]}"></i>${esc(P.byId[g.id].name)}<em>${i ? '+' + gapStr(g.gap) : ''}</em></div>`).join('')}` : `<div class="vl-sub">${st.n === 0 ? 'Première étape : tout reste à écrire !' : 'Classement général en cours de calcul…'}</div>`;
        O.showPanel(`<div class="pn-title">${esc(TOUR_NAME)} · Étape ${st.num}</div><div class="vl-pre"><div class="vl-name">${esc(st.from)} › ${esc(st.to)}</div><div class="vl-meta">${esc(TYPE_LABEL[st.type])} · ${st.totalKm} km · direct des ${kmStr(this.course.len)} derniers km</div><div class="vl-big">${this.profileSvg(520, 110)}</div>${climbs}${this.before && this.before.n ? `<div class="vl-jr">${this.jerseyRow(this.before)}</div>` : ''}${top}</div>`, 'lineups');
        if (!this.introDone) {
          this.introDone = true;
          const say = (w, t) => voice.say(w, t, 1, { channel: 'cycling', ttl: 90000 });
          const brk = R.breakIds.map(id => P.byId[id].short);
          say('pbp', `Bonjour à tous et bienvenue sur Vélo plus pour la ${st.num}${st.num === 1 ? 're' : 'e'} étape du ${TOUR_NAME}, ${st.from} – ${st.to}, ${st.totalKm} kilomètres. ${st.type === 'montagne' ? 'Une grande étape de montagne au programme !' : st.type === 'accidente' ? 'Un parcours piégeux, idéal pour les puncheurs.' : 'Une étape promise aux sprinteurs.'}`);
          say('cons', `Devant, ${brk.length} hommes sont échappés : ${brk.join(', ')}. ${st.finish === 'sommet' ? 'Arrivée au sommet : les favoris vont devoir s\'expliquer.' : st.finish === 'sprint' ? 'Les équipes de sprinteurs contrôlent l\'écart.' : 'Il faudra rester très attentif dans le final.'}`);
          if (this.before && this.before.n) say('cons', `${P.byId[this.before.jerseys.yellow].name} portera le maillot jaune aujourd'hui.`);
        }
      }
    } else if (phase.name === 'post') {
      const res = this.result;
      if (!res) return;
      const view = Math.floor(phase.t / 22) % (this.after ? 3 : 1);
      const key = 'vpost' + view;
      if (O.panelKey !== key) {
        O.panelKey = key;
        let html;
        if (view === 0) {
          html = `<div class="pn-title">Étape ${st.num} · ${esc(st.to)} · Ordre d'arrivée</div><div class="vl-list">${res.order.slice(0, 10).map((id, i) => { const d = P.byId[id]; const t = res.times[id]; return `<div class="vl-row"><b>${i + 1}</b><i style="background:${d.colors[0]}"></i>${esc(d.name)}<small>${esc(d.teamName)}</small><em>${i === 0 ? hms(res.raceTime) : t > 0 ? '+' + gapStr(t) : 'm.t.'}</em></div>`; }).join('')}</div><div class="lu-bench">Moyenne du vainqueur : ${String(res.avg).replace('.', ',')} km/h</div>`;
        } else if (view === 1) {
          const A = this.after;
          html = `<div class="pn-title">Classement général après l'étape ${st.num}</div><div class="vl-list">${A.gc.slice(0, 10).map((g, i) => { const d = P.byId[g.id]; return `<div class="vl-row"><b>${i + 1}</b><i style="background:${d.colors[0]}"></i>${esc(d.name)}<small>${esc(d.teamName)}</small><em>${i ? '+' + gapStr(g.gap) : ''}</em></div>`; }).join('')}</div>`;
        } else {
          html = `<div class="pn-title">Les maillots distinctifs</div><div class="vl-jr big">${this.jerseyRow(this.after)}</div>`;
        }
        O.showPanel(html, 'lineups');
      }
    } else if (O.panelKey) O.hidePanel();
  }

  commentate(events, phase) {
    if (phase.name !== 'live' && phase.name !== 'post') return;
    const say = (w, t, p = 2, ttl = 8000) => voice.say(w, t, p, { channel: 'cycling', ttl });
    const P = getPeloton();
    const yellow = this.before && this.before.jerseys.yellow;
    const R = this.sim;
    for (const ev of events) {
      switch (ev.type) {
        case 'attack':
          if (ev.role === 'leader') say('pbp', pick([`Attaque de ${ev.full} ! Le favori passe à l'offensive !`, `${ev.name} attaque ! C'est le moment choisi par ${ev.full} !`, `Accélération de ${ev.name} !`]) + (ev.id === yellow ? ' Le maillot jaune lui-même !' : ''), 3);
          else if (ev.brk) { if (!voice.busy()) say('pbp', pick([`${ev.name} place une attaque dans l'échappée !`, `Ça bouge devant, ${ev.name} accélère !`]), 2); }
          else if (!voice.busy() || Math.random() < 0.3) say('pbp', pick([`${ev.name} tente sa chance !`, `Attaque de ${ev.name}, de l'équipe ${ev.team} !`]), 2);
          if (this.crowd && ev.role === 'leader') this.crowd.surge(0.6, 3);
          break;
        case 'respond': if (!voice.busy()) say('cons', pick([`${ev.name} réagit immédiatement et prend la roue de ${ev.of}.`, `${ev.name} ne laisse rien passer !`]), 1, 6000); break;
        case 'dropped':
          if (ev.role === 'leader') { say('pbp', `${ev.full} est en difficulté ! Il est lâché !`, 3); say('cons', pick(['Une vraie défaillance, c\'est un tournant de cette course.', 'Il paie ses efforts, il va perdre beaucoup de temps.', 'Il serre les dents mais les jambes ne répondent plus.']), 1, 12000); }
          else if (!voice.busy()) say('cons', `Le sprinteur ${ev.name} a été distancé, son équipe l'attend.`, 1);
          break;
        case 'solo': if (ev.gap > 12) say('pbp', `${ev.full} est seul en tête ! Il compte ${gapSay(ev.gap)} d'avance.`, 2, 10000); break;
        case 'caught': say('pbp', ev.first ? pick(['C\'est terminé pour l\'échappée, le peloton fait la jonction !', 'Regroupement général, les échappés sont repris !']) : 'Les attaquants sont repris.', 2, 9000); break;
        case 'puncture': say('pbp', `Crevaison pour ${ev.full} ! Il attend la voiture de ${ev.team}.`, 2, 9000); break;
        case 'crash': say('pbp', ev.n > 1 ? `Chute dans le peloton ! ${ev.names.slice(0, 3).join(', ')} sont au sol !` : `Chute de ${ev.names[0]} !`, 3, 9000); say('cons', 'On espère que ce n\'est pas grave… il se relève, il repart.', 1, 14000); break;
        case 'kom': say('pbp', `${ev.full} passe en tête au sommet du ${ev.climb}${ev.pts ? ` et empoche ${ev.pts} points` : ''}.`, 2, 10000); break;
        case 'km':
          if (ev.km === 10 || ev.km === 5) {
            const G = R.groups; const g0 = G[0];
            const gap = G[1] ? (g0.m[0].s - G[1].m[0].s) / Math.max(5, G[1].v || 10) : 0;
            say('pbp', `${ev.km} kilomètres de l'arrivée ! ${g0 === R.main ? 'Le peloton est groupé.' : `${g0.m.length === 1 ? g0.m[0].d.short + ' est seul' : 'Ils sont ' + g0.m.length} devant, avec ${gapSay(gap)} d'avance.`}`, 2, 10000);
          } else if (ev.km === 1) { say('pbp', 'Flamme rouge ! Dernier kilomètre !', 3, 8000); if (this.crowd) this.crowd.surge(0.9, 5); }
          break;
        case 'leadout': if (ev.team) say('cons', `Le train de ${ev.team} se met en place pour le sprint.`, 1, 8000); break;
        case 'sprint': say('pbp', pick([`Le sprint est lancé ! ${ev.full} démarre !`, `C'est parti pour le sprint, ${ev.name} lance de loin !`]), 3, 6000); break;
        case 'win': {
          const r = P.byId[ev.id];
          say('pbp', `${ev.name} ! ${ev.name} remporte la ${this.stage.num}${this.stage.num === 1 ? 're' : 'e'} étape à ${this.stage.to} !`, 3, 15000);
          say('cons', ev.brk ? 'Quelle récompense pour cet échappé, il a résisté au retour du peloton !' : r.role === 'sprinteur' ? 'Une démonstration de puissance au sprint !' : r.role === 'leader' ? 'Un succès de patron, il frappe un grand coup au classement général !' : 'Une victoire magnifique, construite avec intelligence.', 2, 20000);
          if (this.crowd) { this.crowd.surge(1.2, 6); this.crowd.applause(6, 1.1); }
          break;
        }
        case 'margin': if (ev.gap > 3) say('cons', `${ev.second} termine à ${gapSay(ev.gap)}.`, 1, 15000); break;
        default: break;
      }
    }
  }

  liveScore() {
    const R = this.sim;
    if (!R || !R.groups.length) return null;
    const P = getPeloton();
    const mk = (d) => ({ name: d.name, short: d.short.slice(0, 3).toUpperCase(), colors: d.colors });
    if (R.finished && R.results.length) {
      const w = R.results[0].d, s2 = (R.results[1] || R.results[0]).d;
      return { home: mk(w), away: mk(s2), score: ['1er', '2e'], minute: 'Arrivée', comp: `VÉLO+ Étape ${this.stage.num}` };
    }
    const G = R.groups, h = G[0].m[0].d;
    const left = Math.max(0, this.course.len - G[0].m[0].s);
    const sec = G[1] ? (G[0].m[0].s - G[1].m[0].s) / Math.max(5, G[1].v || 10) : 0;
    const other = G[1] ? G[1].m[0].d : h;
    void P;
    return { home: mk(h), away: mk(other), score: ['Tête', G[1] ? '+' + gapStr(sec) : '='], minute: `${kmStr(left)} km`, comp: `VÉLO+ Étape ${this.stage.num}` };
  }
}
