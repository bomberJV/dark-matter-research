// The Δχ² map worked out live (hub #538).
//
// The same number the spectrum panel reports as "Δχ²" (engine.js predict(): one event at 248 keV,
// empty sideband, cross-section profiled out), for every point of the (mass, splitting) plane,
// for the halo and detector the sliders say. The explorer used to draw map.json, 40 × 90 values
// worked out once in Python for the common halo.
//
// Why it is fast enough to be live. Only the shape of the spectrum enters Δχ², so every factor
// that is the same for all energies and isotopes drops out (density, cross-section, unit
// conversions, 1/(2 m)). What is left per energy and isotope is
//     weight(isotope) × Helm form factor(E) × eta(vmin),
// and vmin is the only thing that depends on (m, δ). Three tables are therefore made once:
//   - per halo: eta(v), already averaged over the year (the engine averages eta over the same
//     time samples before using it);
//   - per detector: three vectors that turn the rate into the three sums Δχ² needs (selected
//     events N_roi, sideband events N_sb, and the smeared density at the event p_event, which
//     takes just the two kernel rows around 248 keV instead of the whole 1200 × 1200 kernel);
//   - per isotope: weight × form factor and 1/sqrt(2 m_A E).
// A map point is then about 10,000 multiply-adds and table look-ups.
//
// Same energy grid (1200 points to 1200 keV), same isotopes, same Helm form factor, same detector
// model as engine.js predict(). The coupling is the isoscalar one, as in map.json (the map is
// the same for the other couplings to within the numbers printed by test_map.mjs).

import {
  XENON, DEFAULT_DET, DEFAULT_HALO, efficiency, sigmaE, normCdf, kinematicallyAllowed,
  etaConsts, etaFast, helmFF2, couplingWeight, vEarthSamples, grid, C_KMS, AMU_GEV, SQRT_2PI,
} from './engine.js';

const ROI = [4, 285];
const XENON_MEAN = 131.29 * AMU_GEV;     // the mass kinematicallyAllowed() uses                    // the efficiency is zero outside (engine.js efficiency())

export function makeMapPlan(halo = DEFAULT_HALO, det = DEFAULT_DET, opts = {}) {
  const n = opts.n ?? 1200, Emax = opts.Emax ?? 1200, nTime = opts.nTime ?? 24, nTab = opts.table ?? 4096;
  const coupling = opts.coupling ?? 'A';
  const E = grid(n, Emax), dE = E[1] - E[0], ks = det.energyScale;
  const [sa, sb] = det.sideband;

  // Detector vectors: N_roi = Σ r aR, N_sb = Σ r aS, p_event = Σ r aP (r = rate on the grid).
  let i1 = 0;
  while (i1 < n - 1 && E[i1] < det.eventE) i1++;                   // interp() of engine.js
  const i0 = Math.max(0, i1 - 1), t = i1 > i0 ? (det.eventE - E[i0]) / (E[i1] - E[i0]) : 0;
  const row = (i, j) => { const s = ks * sigmaE(E[j], det), u = (E[i] - ks * E[j]) / s; return Math.exp(-0.5 * u * u) / (s * SQRT_2PI); };
  const aR = new Float64Array(n), aS = new Float64Array(n), aP = new Float64Array(n);
  let top = 0;
  for (let j = 0; j < n; j++) {
    const eff = efficiency(E[j], det), s = ks * sigmaE(E[j], det);
    aR[j] = eff * dE;
    aS[j] = (normCdf((sb - ks * E[j]) / s) - normCdf((sa - ks * E[j]) / s)) * dE;
    aP[j] = eff * dE * ((1 - t) * row(i0, j) + t * row(i1, j));
    top = Math.max(top, aR[j], aS[j], aP[j]);
  }
  let jlo = 0, jhi = n - 1;
  const live = (j) => aR[j] > 1e-13 * top || aS[j] > 1e-13 * top || aP[j] > 1e-13 * top;
  while (jlo < n && !live(jlo)) jlo++;
  while (jhi > jlo && !live(jhi)) jhi--;
  const nj = jhi - jlo + 1;

  // Isotopes: weight × form factor, and C / sqrt(2 m_A E).
  const masses = XENON.map((iso) => iso[3] * AMU_GEV);
  let norm = 0;
  for (let k = 0; k < XENON.length; k++) norm += XENON[k][2] * masses[k];
  const nk = XENON.length;
  const F = new Float64Array(nk * nj), SQ = new Float64Array(nk * nj), Eg = new Float64Array(nj);
  const aRj = aR.subarray(jlo, jhi + 1), aSj = aS.subarray(jlo, jhi + 1), aPj = aP.subarray(jlo, jhi + 1);
  for (let jj = 0; jj < nj; jj++) Eg[jj] = E[jlo + jj] * 1e-6;
  for (let k = 0; k < nk; k++) {
    const [A, Z, frac] = XENON[k], w = frac * masses[k] / norm * couplingWeight(coupling, A, Z);
    for (let jj = 0; jj < nj; jj++) {
      F[k * nj + jj] = w * helmFF2(E[jlo + jj], A, masses[k]);
      SQ[k * nj + jj] = C_KMS / Math.sqrt(2 * masses[k] * Eg[jj]);
    }
  }

  // eta(v), year-averaged, on a regular grid up to the largest speed any sample allows.
  const consts = vEarthSamples(halo, nTime).map((vE) => etaConsts(halo.v0, halo.vesc, vE));
  const vCut = Math.max(...consts.map((c) => (c.z + c.y) * c.v0));
  const tab = new Float64Array(nTab + 2), dv = vCut / nTab;
  for (let i = 0; i <= nTab; i++) {
    let s = 0;
    for (let q = 0; q < consts.length; q++) s += etaFast(i * dv, consts[q]);
    tab[i] = s / consts.length;
  }

  const ref = 1 / (SQRT_2PI * sigmaE(det.eventE, det) * ks);
  const vMax = halo.vesc + halo.vE + (halo.dvE || 0);
  const rate = new Float64Array(nj);
  const roiLo = Math.max(ROI[0], E[jlo]), roiHi = Math.min(ROI[1], E[jhi]);

  // Δχ² at one point, or null where the engine would say "forbidden" (no recoils).
  function dchi2(m, delta) {
    if (!kinematicallyAllowed({ m, delta }, halo)) return null;
    const d = delta * 1e-6, inv = 1 / dv;
    rate.fill(0);
    for (let k = 0; k < nk; k++) {
      const a = (m + masses[k]) / m, base = k * nj;
      for (let jj = 0; jj < nj; jj++) {
        const v = Math.abs(a * Eg[jj] + d) * SQ[base + jj];
        if (v < vCut) {
          const x = v * inv, i = x | 0, e = tab[i] + (x - i) * (tab[i + 1] - tab[i]);
          rate[jj] += F[base + jj] * e;
        }
      }
    }
    let nRoi = 0, nSb = 0, pEv = 0;
    for (let jj = 0; jj < nj; jj++) { const r = rate[jj]; nRoi += r * aRj[jj]; nSb += r * aSj[jj]; pEv += r * aPj[jj]; }
    if (!(nRoi > 0)) return null;
    const sc = pEv / (nRoi + nSb);
    return sc > 0 ? 2 * Math.log(ref / sc) : Infinity;
  }

  // How far the point is from having no recoils in LZ's window: the largest speed the halo
  // allows minus the smallest speed any recoil energy in the window needs, in km/s. Positive
  // where there are recoils; a smooth number, so the edge of the map can be drawn smoothly.
  function reach(m, delta) {
    const d = delta * 1e-6;
    let least = Infinity;
    for (let k = 0; k < nk; k++) {
      const a = (m + masses[k]) / m;
      const eg = Math.min(roiHi, Math.max(roiLo, Math.abs(delta) / a)) * 1e-6;   // vmin is smallest at |δ| / a, kept in the window
      const v = Math.abs(a * eg + d) / Math.sqrt(2 * masses[k] * eg) * C_KMS;
      if (v < least) least = v;
    }
    // The engine also turns a point away when no particle in the halo can pay the splitting
    // (kinematicallyAllowed(), which takes one average xenon mass); count that as well.
    if (delta > 0) {
      const mu = m * XENON_MEAN / (m + XENON_MEAN), need = C_KMS * Math.sqrt(2 * delta / (mu * 1e6));
      least = Math.max(least, vCut - (vMax - need));
    }
    return vCut - least;
  }

  return { dchi2, reach, vCut, grid: { n, jlo, jhi }, halo, det };
}

// Δχ² on a grid, rows = delta, columns = m, as engine-free typed arrays. Values are clipped to
// `clip` (the colors stop there anyway); null points are NaN. `margin` is reach() at each point.
export function mapField(plan, ms, ds, { clip = 12, rows = [0, ds.length] } = {}) {
  const nm = ms.length, [r0, r1] = rows;
  const z = new Float32Array((r1 - r0) * nm), margin = new Float32Array((r1 - r0) * nm);
  for (let i = r0; i < r1; i++) {
    for (let j = 0; j < nm; j++) {
      const v = plan.dchi2(ms[j], ds[i]);
      z[(i - r0) * nm + j] = v === null ? NaN : Math.min(v, clip);
      margin[(i - r0) * nm + j] = plan.reach(ms[j], ds[i]);
    }
  }
  return { z, margin };
}

export const geomspace = (a, b, n) => Array.from({ length: n }, (_, i) => a * (b / a) ** (i / (n - 1)));
export const linspace = (a, b, n) => Array.from({ length: n }, (_, i) => a + (b - a) * i / (n - 1));
