// Asks for the live Δχ² map and hands each finished grid back (hub #538). The work happens in
// map-worker.js; where a worker cannot be made, the same work runs on the page in short slices.
import { makeMapPlan, mapField, geomspace, linspace } from './map-engine.js';

// Two grids, the coarse one at the nodes of map.json (so the first live picture matches it), then a fine one.
export const PHASES = [
  { nm: 40, nd: 90, m0: 20, m1: 3000, d0: -3000, d1: 520 },
  { nm: 120, nd: 300, m0: 20, m1: 3000, d0: -3000, d1: 520 },
];

export function createLiveMap(onGrid) {
  let id = 0, worker = null, timer = 0, last = null;
  try {
    worker = new Worker(new URL('./map-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => { if (e.data.id === id) onGrid(e.data); };
    worker.onerror = (e) => {
      console.warn('Map worker failed, working on the page instead.', e.message);
      worker = null;
      if (last) onPage(id, last.halo, last.det);
    };
  } catch (e) { worker = null; }

  function onPage(myId, halo, det) {
    const plan = makeMapPlan(halo, det);
    let p = 0, r = 0, z = null, margin = null, ms, ds;
    const step = () => {
      if (myId !== id) return;
      const t0 = performance.now();
      while (performance.now() - t0 < 8) {
        const { nm, nd, m0, m1, d0, d1 } = PHASES[p];
        if (r === 0) { ms = geomspace(m0, m1, nm); ds = linspace(d0, d1, nd); z = new Float32Array(nm * nd); margin = new Float32Array(nm * nd); }
        const part = mapField(plan, ms, ds, { rows: [r, Math.min(nd, r + 2)] });
        z.set(part.z, r * nm); margin.set(part.margin, r * nm);
        r += 2;
        if (r >= nd) { onGrid({ id: myId, phase: p, nm, nd, z, margin }); r = 0; p++; if (p >= PHASES.length) return; }
      }
      timer = setTimeout(step, 0);
    };
    timer = setTimeout(step, 0);
  }

  return {
    request(halo, det) {
      id++;
      clearTimeout(timer);
      last = { halo, det };
      if (worker) worker.postMessage({ id, halo, det, phases: PHASES });
      else onPage(id, halo, det);
    },
    get mode() { return worker ? 'worker' : 'page'; },
  };
}
