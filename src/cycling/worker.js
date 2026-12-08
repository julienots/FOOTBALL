// Worker : simule une étape complète en arrière-plan (classements généraux).
import { getStage } from './data.js';
import { StageSim } from './engine.js';

self.onmessage = (e) => {
  const { id, edition, n } = e.data;
  const sim = new StageSim({ stage: getStage(edition, n) });
  sim.syncTo(1e9);
  self.postMessage({ id, summary: sim.summary() });
};
