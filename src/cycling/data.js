// Cyclisme : 18 équipes, 126 coureurs inventés, et un grand tour fictif de 21 étapes.
// Chaque étape est diffusée sur les derniers kilomètres, en temps réel.
import { RNG, clamp } from '../core/rng.js';
import { NATIONS, NATION_CODES } from '../data/names.js';

export const TOUR_NAME = 'Grand Tour d\'Azuria';
export const STAGES = 21;
export const PER_TEAM = 7;

// [nom, couleur principale, couleur secondaire]
const TEAMS = [
  ['Horizon Énergie', '#ffcc00', '#1b1b1b'], ['Velox Pro Cycling', '#e53935', '#ffffff'], ['Banque Alpine', '#1565c0', '#ffffff'],
  ['Nordwind', '#00897b', '#e0f2f1'], ['Solvane Mobilité', '#ff6f00', '#0d1b2a'], ['Cimes & Co', '#6a1b9a', '#f3e5f5'],
  ['Aquila Racing', '#263238', '#cddc39'], ['Lumen Assurances', '#00b0ff', '#002f6c'], ['Terra Verde', '#2e7d32', '#fff176'],
  ['Kronos Watches', '#b71c1c', '#212121'], ['Pégase Cycles', '#f5f5f5', '#d81b60'], ['Atlas Télécom', '#3949ab', '#ff7043'],
  ['Mistral Pro', '#80deea', '#01579b'], ['Granit Bâtiment', '#757575', '#ffeb3b'], ['Orca Marine', '#0d47a1', '#4fc3f7'],
  ['Fennec Sport', '#d7a86e', '#3e2723'], ['Volta Électrique', '#76ff03', '#1a1a1a'], ['Saphir Bank', '#1a237e', '#b0bec5'],
];

// Profils types (puissance seuil en W/kg, poids, sprint en W, réserve anaérobie en J)
const ROLES = {
  leader: { wkg: [6.0, 6.55], kg: [58, 66], sprint: [950, 1150], wp: [20000, 26000] },
  grimpeur: { wkg: [5.75, 6.25], kg: [56, 64], sprint: [880, 1080], wp: [17000, 23000] },
  puncheur: { wkg: [5.6, 6.05], kg: [62, 70], sprint: [1150, 1400], wp: [22000, 28000] },
  sprinteur: { wkg: [4.9, 5.35], kg: [70, 80], sprint: [1500, 1800], wp: [24000, 30000] },
  poisson: { wkg: [5.0, 5.4], kg: [68, 76], sprint: [1250, 1500], wp: [21000, 26000] }, // poisson-pilote du sprint
  rouleur: { wkg: [5.2, 5.6], kg: [72, 82], sprint: [1050, 1300], wp: [18000, 24000] },
  equipier: { wkg: [5.2, 5.7], kg: [62, 74], sprint: [950, 1250], wp: [16000, 22000] },
};
export const ROLE_LABEL = { leader: 'Leader', grimpeur: 'Grimpeur', puncheur: 'Puncheur', sprinteur: 'Sprinteur', poisson: 'Poisson-pilote', rouleur: 'Rouleur', equipier: 'Équipier' };

let ROSTER = null;
export function getPeloton() {
  if (ROSTER) return ROSTER;
  const rng = new RNG('VELO-ROSTER-V1');
  const riders = [];
  const teams = TEAMS.map(([name, c1, c2], ti) => {
    const level = 1 - ti * 0.0028 + rng.normal(0, 0.008); // équipes plus ou moins fortes
    // composition : un leader, un sprinteur pour la moitié des équipes, des équipiers
    const sprintTeam = ti % 2 === 0 || ti === 5;
    const comp = sprintTeam
      ? ['leader', 'sprinteur', 'poisson', 'rouleur', 'grimpeur', 'equipier', 'equipier']
      : ['leader', 'grimpeur', 'puncheur', 'rouleur', 'rouleur', 'equipier', 'equipier'];
    const team = { id: 'T' + ti, name, short: name.split(' ')[0].slice(0, 3).toUpperCase(), colors: [c1, c2], riders: [] };
    comp.forEach((role, k) => {
      const R = ROLES[role];
      const nat = rng.pick(NATION_CODES), N = NATIONS[nat];
      const last = rng.pick(N.last);
      const star = k === 0 && ti < 5;
      const wkg = (rng.range(R.wkg[0], R.wkg[1]) + (star ? 0.12 : 0)) * level;
      const kg = Math.round(rng.range(R.kg[0], R.kg[1]));
      const sprint = Math.round(rng.range(R.sprint[0], R.sprint[1]) * (0.97 + level * 0.03) + (role === 'sprinteur' && ti < 6 ? 60 : 0));
      const r = {
        id: 'C' + riders.length, num: ti * 10 + k + 1, name: `${rng.pick(N.first)} ${last}`, short: last, nation: nat, team: team.id, teamName: name, colors: [c1, c2], role,
        wkg: +wkg.toFixed(2), kg, ftp: Math.round(wkg * kg), sprint, wp: Math.round(rng.range(R.wp[0], R.wp[1])),
        endurance: +clamp(rng.normal(0.85, 0.06) + (role === 'leader' ? 0.06 : 0), 0.65, 1).toFixed(2),
        descent: +clamp(rng.normal(0.8, 0.1), 0.5, 1).toFixed(2),
        age: rng.int(21, 36), star,
      };
      r.young = r.age <= 25;
      riders.push(r); team.riders.push(r);
    });
    return team;
  });
  ROSTER = { teams, riders, byId: Object.fromEntries(riders.map(r => [r.id, r])), teamById: Object.fromEntries(teams.map(t => [t.id, t])) };
  return ROSTER;
}

const TOWNS = ['Valcourt', 'Saint-Ormes', 'Brévannes', 'Montaubry', 'Lacrosnes', 'Pierrefeu-les-Bains', 'Castelvieux', 'Rocheblanche', 'Aubrac-sur-Lys', 'Mirandol', 'Sauveterre', 'Belcastel', 'Port-Azur', 'Fontclaire', 'Vernay', 'Labastide-d\'Oc', 'Chantemerle', 'Haute-Vigne', 'Ormessac', 'Clairvaux-Plage', 'Villefranche-d\'Azuria', 'Montségur-le-Haut', 'Saint-Aubin-des-Combes', 'Lesparre', 'Trémoulins', 'Valbonne-Royale', 'Escaroux', 'Marvejeac', 'Saint-Julien-des-Pins', 'Roquemaure'];
const CLIMBS = ['Col du Grand Arvel', 'Col de la Croix-Fer', 'Montée de Pierre-Haute', 'Col de l\'Aiguille Blanche', 'Plateau des Combes', 'Col du Loup', 'Montée de Bellevue', 'Col de Vallonbrun', 'Mont Ardoise', 'Col des Trois-Évêques', 'Côte de la Chapelle', 'Côte des Vignes', 'Mur de Saint-Ormes', 'Côte du Moulin', 'Côte de Rochefort', 'Côte de la Garenne'];

// Calendrier d'une édition : 21 étapes, types variés (plat, accidenté, montagne)
const PATTERN = ['plat', 'plat', 'accidente', 'plat', 'accidente', 'montagne', 'plat', 'accidente', 'montagne', 'plat', 'montagne', 'accidente', 'plat', 'montagne', 'accidente', 'plat', 'montagne', 'accidente', 'montagne', 'montagne', 'plat'];
export const TYPE_LABEL = { plat: 'Étape de plaine', accidente: 'Étape accidentée', montagne: 'Étape de montagne' };

// Vitesse de référence d'un peloton (pour calibrer la durée de la retransmission)
function refSpeed(grade) {
  if (grade < -2) return 15.5;
  if (grade < 1) return 12.6;
  // puissance de tête d'un groupe de favoris (~ 6 W/kg à 64 kg) sur la pente
  const P = grade > 3 ? 390 : 360, m = 72, g = 9.81, a = 0.5 * 1.2 * 0.32 * (grade > 4 ? 1 : 0.7), b = m * g * (0.004 + grade / 100);
  let v = 8;
  for (let i = 0; i < 12; i++) v -= (a * v * v * v + b * v - P) / (3 * a * v * v + b);
  return Math.max(4, v);
}

function profileFor(type, rng) {
  // Liste de segments { km, grade, climb? } ; le premier segment (plat) est ajusté en durée.
  const seg = [];
  const climbs = [];
  const addClimb = (km, grade, cat, name) => { climbs.push({ name, cat, startSeg: seg.length, km, grade }); for (let i = 0; i < Math.ceil(km); i++) seg.push({ km: Math.min(1, km - i), grade: clamp(grade + rng.normal(0, 1.1), 1.5, 13), climb: climbs.length - 1 }); };
  const rolling = (km, amp) => { for (let i = 0; i < Math.ceil(km / 2); i++) seg.push({ km: Math.min(2, km - i * 2), grade: rng.normal(0, amp) }); };
  const descent = (km, grade) => { for (let i = 0; i < Math.ceil(km); i++) seg.push({ km: Math.min(1, km - i), grade: -clamp(grade + rng.normal(0, 1), 2, 10) }); };
  seg.push({ km: 10, grade: 0.3, approach: true });
  if (type === 'plat') {
    rolling(14, 0.8);
    if (rng.chance(0.5)) addClimb(rng.range(1.2, 2.2), rng.range(3.5, 5), 4, rng.pick(CLIMBS.slice(10)));
    rolling(8, 0.6);
    seg.push({ km: 2, grade: 0.1 });
    return { seg, climbs, finish: 'sprint' };
  }
  if (type === 'accidente') {
    rolling(4, 1.2);
    addClimb(rng.range(2.5, 4.5), rng.range(5, 7), rng.chance(0.5) ? 3 : 2, rng.pick(CLIMBS.slice(10, 13)));
    descent(rng.range(3, 5), 4.5);
    rolling(4, 1.0);
    addClimb(rng.range(1.2, 2.4), rng.range(6.5, 9.5), 3, rng.pick(CLIMBS.slice(12)));
    descent(rng.range(2, 3), 4);
    const uphill = rng.chance(0.45);
    if (uphill) { rolling(2, 0.6); addClimb(rng.range(0.9, 1.6), rng.range(5.5, 8.5), 4, 'Montée finale'); }
    else rolling(5, 0.6);
    return { seg, climbs, finish: uphill ? 'puncheur' : 'sprint-reduit' };
  }
  // montagne : arrivée au sommet ou après une descente
  rolling(4, 1.5);
  const summit = rng.chance(0.65);
  if (!summit) { addClimb(rng.range(7, 10), rng.range(7, 8.5), 1, rng.pick(CLIMBS.slice(0, 10))); descent(rng.range(6, 9), 6); seg.push({ km: 1.5, grade: 0.4 }); }
  else addClimb(rng.range(9, 13), rng.range(6.8, 8.6), rng.chance(0.4) ? 0 : 1, rng.pick(CLIMBS.slice(0, 10)));
  return { seg, climbs, finish: summit ? 'sommet' : 'descente' };
}

const STAGE_CACHE = new Map();
// Étape n (0..20) de l'édition e
export function getStage(edition, n) {
  const key = edition + ':' + n;
  if (STAGE_CACHE.has(key)) return STAGE_CACHE.get(key);
  const rng = new RNG(`velo-stage-${edition}-${n}`);
  const type = PATTERN[n % PATTERN.length];
  const towns = new RNG(`velo-towns-${edition}`).shuffle([...TOWNS]);
  const from = towns[n % towns.length], to = towns[(n + 1) % towns.length];
  const P = profileFor(type, rng);
  // calibrage : la retransmission dure environ 43 minutes
  const TARGET = 43 * 60;
  let t = 0;
  for (const s of P.seg) if (!s.approach) t += (s.km * 1000) / refSpeed(s.grade);
  const approachKm = clamp(((TARGET - t) * refSpeed(0.3)) / 1000, 2, 30);
  P.seg[0].km = approachKm;
  const liveKm = P.seg.reduce((a, s) => a + s.km, 0);
  const totalKm = Math.round(liveKm + rng.range(120, 165));
  const stage = { edition, n, num: n + 1, type, from, to, name: `${from} › ${to}`, totalKm, liveKm, ...P, seed: `velo-${edition}-${n}`, wind: rng.normal(0, 2.2) };
  STAGE_CACHE.set(key, stage);
  return stage;
}

// Parcours détaillé (un point tous les 10 m) : abscisse, altitude, pente, tracé 2D
const COURSE_CACHE = new Map();
export const STEP = 10;
export function getCourse(stage) {
  const key = stage.seed;
  if (COURSE_CACHE.has(key)) return COURSE_CACHE.get(key);
  const rng = new RNG(stage.seed + '-route');
  const L = Math.round(stage.liveKm * 1000);
  const N = Math.floor(L / STEP) + 1;
  const pts = new Array(N);
  // pente par point, lissée
  const grades = new Float32Array(N);
  const climbAt = new Int16Array(N).fill(-1);
  let acc = 0, si = 0;
  for (let i = 0; i < N; i++) {
    const s = i * STEP;
    while (si < stage.seg.length - 1 && s > acc + stage.seg[si].km * 1000) { acc += stage.seg[si].km * 1000; si++; }
    grades[i] = stage.seg[si].grade;
    climbAt[i] = stage.seg[si].climb ?? -1;
  }
  const sm = new Float32Array(N);
  const W = 15;
  for (let i = 0; i < N; i++) { let a = 0, c = 0; for (let k = -W; k <= W; k++) { const j = i + k; if (j >= 0 && j < N) { a += grades[j]; c++; } } sm[i] = a / c; }
  // tracé : sinueux en montagne (lacets), plus rectiligne en plaine
  const twist = stage.type === 'montagne' ? 1 : stage.type === 'accidente' ? 0.55 : 0.28;
  let x = 0, z = 0, y = stage.type === 'montagne' ? 450 : stage.type === 'accidente' ? 220 : 60, h = rng.range(0, Math.PI * 2), turn = 0;
  for (let i = 0; i < N; i++) {
    const g = sm[i];
    if (i % 25 === 0) turn = rng.normal(0, 0.0042 * twist) + (Math.abs(g) > 5 && rng.chance(0.25) ? (rng.chance(0.5) ? 1 : -1) * 0.012 * twist : 0);
    if (i > N - 160) turn *= 0.9; // dernière ligne droite
    h += turn * STEP;
    pts[i] = { s: i * STEP, x, z, y, g, climb: climbAt[i], h };
    x += Math.cos(h) * STEP; z += Math.sin(h) * STEP; y += (g / 100) * STEP;
  }
  for (let i = 0; i < N; i++) {
    const a = pts[Math.max(0, i - 2)], b = pts[Math.min(N - 1, i + 2)];
    const tx = b.x - a.x, tz = b.z - a.z, tl = Math.hypot(tx, tz) || 1;
    pts[i].tx = tx / tl; pts[i].tz = tz / tl; pts[i].nx = -pts[i].tz; pts[i].nz = pts[i].tx;
  }
  for (let i = 0; i < N; i++) {
    const a = pts[Math.max(0, i - 3)], b = pts[Math.min(N - 1, i + 3)];
    let da = b.h - a.h; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    pts[i].k = da / (6 * STEP);
  }
  // sommets (points du meilleur grimpeur) et arrivée
  const summits = stage.climbs.map((c, ci) => { let last = -1; for (let i = 0; i < N; i++) if (pts[i].climb === ci) last = i; return { ...c, s: last * STEP, top: pts[Math.max(0, last)].y }; }).filter(c => c.s > 0);
  const course = { pts, len: (N - 1) * STEP, N, summits, minY: Math.min(...pts.map(p => p.y)), maxY: Math.max(...pts.map(p => p.y)) };
  COURSE_CACHE.set(key, course);
  return course;
}

export function sampleCourse(course, s) {
  const f = clamp(s, 0, course.len) / STEP;
  const i = Math.min(course.N - 2, Math.floor(f)), t = f - i;
  const a = course.pts[i], b = course.pts[i + 1];
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: a.y + (b.y - a.y) * t, g: a.g + (b.g - a.g) * t, tx: a.tx, tz: a.tz, nx: a.nx, nz: a.nz, k: a.k, climb: a.climb, i };
}

export const CAT_LABEL = ['HC', '1re cat.', '2e cat.', '3e cat.', '4e cat.'];
export const KOM_POINTS = [[20, 15, 12, 10, 8, 6, 4, 2], [10, 8, 6, 4, 2, 1], [5, 3, 2, 1], [2, 1], [1]];
export const FINISH_POINTS = { plat: [50, 30, 20, 18, 16, 14, 12, 10, 8, 7, 6, 5, 4, 3, 2], accidente: [30, 25, 22, 19, 17, 15, 13, 11, 9, 7, 6, 5, 4, 3, 2], montagne: [20, 17, 15, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1] };
export const BONUS = [10, 6, 4];
