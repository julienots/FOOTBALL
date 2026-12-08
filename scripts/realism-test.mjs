// Banc d'essai du réalisme : compare les statistiques moyennes des matchs simulés
// à celles du football professionnel (moyennes des grands championnats, par match).
import { getWorld } from '../src/data/world.js';
import { FootballMatch } from '../src/football/engine.js';
const w = getWorld();
const N = +process.argv[2] || 16;
const speed = +process.argv[3] || 1;
const REAL = {
  buts: [2.75, 2.3, 3.2], tirs: [25, 21, 29], cadres: [8.6, 7, 10.5], 'tirs cadrés %': [34, 29, 40],
  'passes réussies %': [82, 78, 86], passes: [880, 700, 1050], corners: [10, 8.5, 11.5], fautes: [22, 18, 26],
  jaunes: [4, 3, 5], rouges: [0.15, 0, 0.35], 'hors-jeu': [3.8, 2.5, 5], touches: [42, 32, 52], arrêts: [5.8, 4.5, 7.5],
  'possession max %': [58, 52, 64], '0-0 %': [7, 3, 11],
};
const sum = {}; const add = (k, v) => (sum[k] = (sum[k] || 0) + v);
let poss = 0, nil = 0; const t0 = Date.now();
for (let i = 0; i < N; i++) {
  const h = w.clubs[i % 16], a = w.clubs[(i * 7 + 3) % 16 === i % 16 ? (i + 1) % 16 : (i * 7 + 3) % 16];
  const m = new FootballMatch({ home: h, away: a, seed: 'real' + i, speed, knockout: false, h2Offset: 64 * 60 / speed, record: false, keepEvents: true });
  m.syncTo(1e9);
  const s = m.stats, ev = {};
  for (const e of m.events) ev[e.type] = (ev[e.type] || 0) + 1;
  add('buts', m.score[0] + m.score[1]); if (m.score[0] + m.score[1] === 0) nil++;
  add('tirs', s[0].shots + s[1].shots); add('cadres', s[0].onTarget + s[1].onTarget);
  add('passes', s[0].passes + s[1].passes); add('_pok', s[0].passOk + s[1].passOk);
  add('corners', s[0].corners + s[1].corners); add('fautes', s[0].fouls + s[1].fouls);
  add('jaunes', s[0].yellow + s[1].yellow); add('rouges', s[0].red + s[1].red);
  add('hors-jeu', s[0].offsides + s[1].offsides); add('touches', ev.throw || 0); add('arrêts', s[0].saves + s[1].saves);
  poss += Math.max(s[0].poss, s[1].poss) / (s[0].poss + s[1].poss);
  if (process.env.V) console.log(`${h.short} ${m.score[0]}-${m.score[1]} ${a.short}`);
}
const got = {};
for (const k of Object.keys(REAL)) got[k] = (sum[k] || 0) / N;
got['tirs cadrés %'] = 100 * sum.cadres / sum.tirs;
got['passes réussies %'] = 100 * sum._pok / sum.passes;
got['possession max %'] = 100 * poss / N;
got['0-0 %'] = 100 * nil / N;
let ok = 0;
for (const [k, [ref, lo, hi]] of Object.entries(REAL)) {
  const v = got[k], good = v >= lo && v <= hi; ok += good;
  console.log(`${good ? '✅' : '❌'} ${k.padEnd(20)} ${v.toFixed(1).padStart(7)}   réel ${ref} (${lo}–${hi})`);
}
console.log(`${ok}/${Object.keys(REAL).length} dans la fourchette réelle · ${N} matchs · ${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exitCode = ok === Object.keys(REAL).length ? 0 : 1;
