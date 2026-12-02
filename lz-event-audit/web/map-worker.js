// Works out the Δχ² map off the page's thread (hub #538). Messages in: {id, halo, det, phases}, where
// each phase is {nm, nd, m0, m1, d0, d1}. Messages out: one per finished phase, {id, phase, nm, nd, z, margin}.
// A newer request makes the one in progress stop at its next slice.
import { makeMapPlan, mapField, geomspace, linspace } from './map-engine.js';

let latest = 0;
const channel = new MessageChannel();
const tick = () => new Promise((resolve) => { channel.port1.onmessage = () => resolve(); channel.port2.postMessage(0); });

self.onmessage = async (e) => {
  const { id, halo, det, phases } = e.data;
  latest = id;
  await tick();
  if (latest !== id) return;
  const plan = makeMapPlan(halo, det);
  for (let p = 0; p < phases.length; p++) {
    const { nm, nd, m0, m1, d0, d1 } = phases[p];
    const ms = geomspace(m0, m1, nm), ds = linspace(d0, d1, nd);
    const z = new Float32Array(nm * nd), margin = new Float32Array(nm * nd);
    for (let r = 0; r < nd; r += 6) {
      const rows = [r, Math.min(nd, r + 6)], part = mapField(plan, ms, ds, { rows });
      z.set(part.z, r * nm); margin.set(part.margin, r * nm);
      await tick();
      if (latest !== id) return;
    }
    self.postMessage({ id, phase: p, nm, nd, z, margin }, [z.buffer, margin.buffer]);
  }
};
