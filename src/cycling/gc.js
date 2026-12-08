// Classements du Grand Tour : résultats d'étapes calculés dans un Worker et mis en cache
// (mémoire + localStorage). Le résultat est identique à celui de l'étape diffusée en direct.
import { getPeloton, getStage } from './data.js';
import { StageSim } from './engine.js';

const VERSION = 'velo1';
const mem = new Map();
const pending = new Map();
let worker = null, seq = 0, busy = false;
const queue = [];
const store = () => { try { return window.localStorage; } catch (e) { return null; } };
const key = (ed, n) => `${VERSION}:${ed}:${n}`;

export function cachedStage(ed, n) {
  const k = key(ed, n);
  if (mem.has(k)) return mem.get(k);
  const s = store();
  if (s) { try { const v = s.getItem(k); if (v) { const r = JSON.parse(v); mem.set(k, r); return r; } } catch (e) { /* ignore */ } }
  return null;
}

export function saveStage(ed, n, summary) {
  if (!summary) return;
  const k = key(ed, n);
  mem.set(k, summary);
  const s = store();
  if (s) { try { s.setItem(k, JSON.stringify(summary)); } catch (e) { /* quota */ } }
}

function ensureWorker() {
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => { const p = pending.get(e.data.id); pending.delete(e.data.id); busy = false; if (p) p.resolve(e.data.summary); next(); };
    worker.onerror = (e) => { console.error('velo worker', e); worker = false; busy = false; next(); };
  } catch (e) { worker = false; }
  return worker;
}

function next() {
  if (busy || !queue.length) return;
  const job = queue.shift();
  busy = true;
  const w = ensureWorker();
  if (w) { pending.set(job.id, job); w.postMessage(job.msg); }
  else {
    // pas de Worker disponible : calcul direct (bref gel acceptable, résultat mis en cache)
    setTimeout(() => {
      const sim = new StageSim({ stage: getStage(job.msg.edition, job.msg.n) });
      sim.syncTo(1e9);
      busy = false; job.resolve(sim.summary()); next();
    }, 0);
  }
}

export function stageResult(ed, n) {
  const c = cachedStage(ed, n);
  if (c) return Promise.resolve(c);
  const k = 'p:' + key(ed, n);
  if (mem.has(k)) return mem.get(k);
  const prom = new Promise((resolve) => { const id = ++seq; queue.push({ id, resolve, msg: { id, edition: ed, n } }); next(); })
    .then((s) => { saveStage(ed, n, s); mem.delete(k); return s; });
  mem.set(k, prom);
  return prom;
}

// Classements après les étapes 0..upto-1 (+ l'étape en cours si fournie)
export function standings(summaries) {
  const P = getPeloton();
  const gc = {}, pts = {}, kom = {};
  for (const r of P.riders) { gc[r.id] = 0; pts[r.id] = 0; kom[r.id] = 0; }
  for (const s of summaries) {
    if (!s) continue;
    for (const id in s.times) gc[id] += s.times[id] - (s.bonus[id] || 0);
    for (const id in s.pts) pts[id] += s.pts[id];
    for (const id in s.kom) kom[id] += s.kom[id];
  }
  const ids = P.riders.map(r => r.id);
  const order = (m, asc) => [...ids].sort((a, b) => (asc ? m[a] - m[b] : m[b] - m[a]) || a.localeCompare(b));
  const gcO = order(gc, true);
  const lead = gc[gcO[0]];
  const ptsO = order(pts, false), komO = order(kom, false);
  const young = gcO.filter(id => P.byId[id].young);
  return {
    n: summaries.filter(Boolean).length,
    gc: gcO.map(id => ({ id, gap: gc[id] - lead })),
    pts: ptsO.map(id => ({ id, v: pts[id] })),
    kom: komO.map(id => ({ id, v: kom[id] })),
    young: young.map(id => ({ id, gap: gc[id] - lead })),
    jerseys: summaries.filter(Boolean).length ? { yellow: gcO[0], green: pts[ptsO[0]] > 0 ? ptsO[0] : null, polka: kom[komO[0]] > 0 ? komO[0] : null, white: young[0] } : {},
  };
}

// Classement général avant l'étape n de l'édition ed (async : étapes précédentes en Worker)
export async function standingsBefore(ed, n) {
  const sums = await Promise.all(Array.from({ length: n }, (_, i) => stageResult(ed, i)));
  return standings(sums);
}
