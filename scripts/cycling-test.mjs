// Vérifie la chaîne VÉLO+ : durée du direct, déterminisme, vainqueurs plausibles
// selon le type d'étape, vitesses moyennes réalistes et classement général.
// Usage : node scripts/cycling-test.mjs [éditions]
import { getStage, getPeloton, STAGES } from '../src/cycling/data.js';
import { StageSim } from '../src/cycling/engine.js';
import { standings } from '../src/cycling/gc.js';

const ED = +process.argv[2] || 1;
const P = getPeloton();
let fail = 0;
const check = (ok, msg) => { console.log(`${ok ? '✓' : '✗'} ${msg}`); if (!ok) fail++; };
const byType = { plat: [], accidente: [], montagne: [] };
const sums = [];
let maxLive = 0, minLive = 1e9;
for (let e = 0; e < ED; e++) {
  for (let n = 0; n < STAGES; n++) {
    const st = getStage(e, n);
    const sim = new StageSim({ stage: st });
    sim.syncTo(1e9);
    const s = sim.summary();
    if (e === 0) sums.push(s);
    const w = sim.results[0];
    maxLive = Math.max(maxLive, sim.t); minLive = Math.min(minLive, sim.t);
    byType[st.type].push({ role: w.d.role, brk: w.brk, avg: (st.liveKm * 3600) / w.finT, end: sim.t });
  }
}
// direct : 4 min d'avant-course + course + 150 s de publicité doivent tenir dans l'heure
check(240 + maxLive + 150 <= 3600, `durée du direct : ${(minLive / 60).toFixed(1)} à ${(maxLive / 60).toFixed(1)} min (tient dans le créneau d'une heure)`);
const share = (arr, f) => arr.filter(f).length / Math.max(1, arr.length);
const flat = byType.plat, hill = byType.accidente, mount = byType.montagne;
check(share(flat, x => x.role === 'sprinteur' || x.role === 'poisson') >= 0.6, `plaine : ${(share(flat, x => x.role === 'sprinteur' || x.role === 'poisson') * 100).toFixed(0)} % de victoires au sprint`);
check(share(mount, x => x.brk || x.role === 'leader' || x.role === 'grimpeur' || x.role === 'puncheur') >= 0.9, `montagne : vainqueurs grimpeurs, leaders ou échappés`);
check(share(mount, x => x.role === 'sprinteur') === 0, `montagne : aucun sprinteur vainqueur`);
const avg = (arr) => arr.reduce((a, x) => a + x.avg, 0) / arr.length;
check(avg(flat) > 42 && avg(flat) < 54, `vitesse moyenne en plaine : ${avg(flat).toFixed(1)} km/h`);
check(avg(mount) > 24 && avg(mount) < 40, `vitesse moyenne en montagne : ${avg(mount).toFixed(1)} km/h`);
check(share([...flat, ...hill, ...mount], x => x.brk) > 0.15 && share([...flat, ...hill, ...mount], x => x.brk) < 0.65, `échappées victorieuses : ${(share([...flat, ...hill, ...mount], x => x.brk) * 100).toFixed(0)} %`);
// déterminisme : deux calculs, même résultat ; un calcul par morceaux = calcul d'un coup
const a = new StageSim({ stage: getStage(0, 7) }); a.syncTo(1e9);
const b = new StageSim({ stage: getStage(0, 7) }); for (let t = 0; !b.finished; t += 37) b.syncTo(t, 1e9);
check(JSON.stringify(a.summary()) === JSON.stringify(b.summary()), 'déterminisme (direct en morceaux = calcul complet)');
// classement général après une édition
const G = standings(sums);
const top = G.gc.slice(0, 5).map(g => `${P.byId[g.id].short} (${P.byId[g.id].role}) +${g.gap}s`);
console.log('  Général :', top.join(', '));
check(['leader', 'grimpeur'].includes(P.byId[G.gc[0].id].role), 'le maillot jaune final est un leader ou un grimpeur');
check(G.gc[9].gap > 60 && G.gc[9].gap < 3600, `écart du 10e au général : ${G.gc[9].gap} s`);
check(['sprinteur', 'poisson', 'puncheur'].includes(P.byId[G.jerseys.green].role), `maillot vert : ${P.byId[G.jerseys.green].short} (${P.byId[G.jerseys.green].role})`);
check(!!G.jerseys.polka && !!G.jerseys.white, 'maillots à pois et blanc attribués');
console.log(fail ? `\n${fail} vérification(s) en échec` : '\nToutes les vérifications sont passées.');
process.exit(fail ? 1 : 0);
