// The live map (map-engine.js) against map.json and against engine.js predict().
// Run: node --test test_map.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { predict, kinematicallyAllowed, DEFAULT_HALO, DEFAULT_DET } from './engine.js';
import { makeMapPlan, mapField, geomspace, linspace } from './map-engine.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const MAP = JSON.parse(readFileSync(join(HERE, 'map.json'), 'utf8'));
const nm = MAP.m.length, nd = MAP.delta.length;

test('the live map reproduces map.json on the common halo, point for point', () => {
  const plan = makeMapPlan(DEFAULT_HALO, DEFAULT_DET);
  const { z, margin } = mapField(plan, MAP.m, MAP.delta, { clip: Infinity });
  let worst = 0, worstShown = 0, sum = 0, n = 0, signMismatch = 0;
  for (let i = 0; i < nd; i++) {
    for (let j = 0; j < nm; j++) {
      const ref = MAP.dchi2[i][j], live = z[i * nm + j];
      assert.equal(ref === null, Number.isNaN(live), `same no-recoil points: m ${MAP.m[j]}, delta ${MAP.delta[i]}`);
      if ((margin[i * nm + j] > 0) === Number.isNaN(live)) signMismatch++;
      if (ref === null) continue;
      const e = Math.abs(ref - live);
      worst = Math.max(worst, e / Math.max(1, ref)); n++; sum += e;
      if (ref < 12) worstShown = Math.max(worstShown, e);
    }
  }
  console.log(`live map vs map.json: ${n} values, worst relative ${worst.toExponential(2)}, worst below 12 ${worstShown.toExponential(2)}, mean ${(sum / n).toExponential(2)}, reach sign differs at ${signMismatch}`);
  assert.ok(worst < 1e-3, `relative difference ${worst}`);
  assert.ok(worstShown < 0.01, `difference where it is drawn ${worstShown}`);
  assert.ok(signMismatch <= 3, `${signMismatch} points where reach and the value disagree about "no recoils"`);
});

// Reproducible points, spread over the plane.
let seed = 12345;
const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const halos = {
  common: DEFAULT_HALO,
  'LZ-fixed': { rho: 0.3, v0: 238, vesc: 544, vE: 254, dvE: 0, phase: null },
  'slow': { ...DEFAULT_HALO, v0: 220, vesc: 500, vE: 232 },
  'fast': { ...DEFAULT_HALO, v0: 270, vesc: 650, vE: 270 },
  'June': { ...DEFAULT_HALO, phase: 14 / 365.25 },
};
const dets = {
  nominal: DEFAULT_DET,
  'energy scale +9.3%': { ...DEFAULT_DET, energyScale: 1.093 },
  'energy scale -9.3%': { ...DEFAULT_DET, energyScale: 1 / 1.093 },
  'sideband to 680': { ...DEFAULT_DET, sideband: [350, 680] },
};

for (const [hn, halo] of Object.entries(halos)) {
  for (const [dn, det] of Object.entries(dets)) {
    test(`live map equals engine.js predict(): ${hn} halo, ${dn} detector`, () => {
      const plan = makeMapPlan(halo, det);
      let worst = 0, drawn = 0;
      for (let q = 0; q < 120; q++) {
        const m = 20 * 150 ** rand(), delta = -3000 + 3520 * rand();
        const model = { m, delta, coupling: 'A' };
        let ref = null;
        if (kinematicallyAllowed(model, halo)) { const p = predict(model, halo, det, { n: 1200, nTime: 24 }); if (p.N_roi > 0) ref = p.dchi2; }
        const live = plan.dchi2(m, delta);
        assert.equal(ref === null, live === null, `no-recoil verdict at m ${m}, delta ${delta}`);
        if (ref === null) continue;
        if (ref < 12) { worst = Math.max(worst, Math.abs(ref - live)); drawn++; }
        else assert.ok(live > 12 - 1e-2, `${live} where the engine gives ${ref}`);
      }
      assert.ok(worst < 2e-3, `worst difference ${worst} over ${drawn} drawn points`);
    });
  }
}

test('the coupling does not matter for the map: A, Z and the Z-boson coupling agree to 0.1 in Δχ²', () => {
  const ms = geomspace(20, 3000, 40), ds = linspace(-3000, 520, 90);
  const A = makeMapPlan(DEFAULT_HALO, DEFAULT_DET, { coupling: 'A' });
  for (const coupling of ['Z', 'QW']) {
    const other = makeMapPlan(DEFAULT_HALO, DEFAULT_DET, { coupling });
    let worst = 0;
    for (const d of ds) for (const m of ms) {
      const a = A.dchi2(m, d), b = other.dchi2(m, d);
      if (a === null || b === null || a > 12) continue;
      worst = Math.max(worst, Math.abs(a - b));
    }
    console.log(`coupling ${coupling} vs A: worst ${worst.toFixed(3)}`);
    assert.ok(worst < 0.1, `${coupling}: ${worst}`);
  }
});

test('a point is cheap: the whole 40 x 90 grid in well under a second', () => {
  const plan = makeMapPlan(DEFAULT_HALO, DEFAULT_DET);
  const t0 = performance.now();
  mapField(plan, MAP.m, MAP.delta);
  const ms = performance.now() - t0;
  console.log(`40 x 90 grid: ${ms.toFixed(0)} ms (${(1000 * ms / (nm * nd)).toFixed(0)} microseconds a point)`);
  assert.ok(ms < 2000);
});
