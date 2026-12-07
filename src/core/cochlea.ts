// The cochlea as a one-dimensional transmission line ("box model"): fluid
// mass in the two scalae coupled to a basilar membrane whose stiffness falls
// exponentially from base to apex. Solving it gives the travelling wave that
// peaks at the place tuned to each frequency (Greenwood's map).

import { Complex, cx, cadd, csub, cmul, cdiv, cabs, cscale } from './math';

export const COCHLEA_LENGTH_MM = 35;

/** Greenwood (1990) human place-frequency map. x = fraction of length from the apex. */
export const greenwood = (xFromApex: number): number => 165.4 * (Math.pow(10, 2.1 * xFromApex) - 0.88);
export const greenwoodInverse = (f: number): number => Math.log10(f / 165.4 + 0.88) / 2.1;
/** Distance from the base (mm) of the place tuned to f. */
export const placeMm = (f: number): number => COCHLEA_LENGTH_MM * (1 - greenwoodInverse(f));

/** Damping ratio of a healthy (actively amplified) partition. */
export const HEALTHY_DAMPING = 0.02;
/** Outer-hair-cell loss of `lossDb` modelled as extra damping (less amplification, broader tuning). */
export const dampingForLoss = (lossDb: number): number => Math.min(0.4, HEALTHY_DAMPING * Math.pow(10, Math.max(0, Math.min(lossDb, 65)) / 50));

export interface WaveOptions { n?: number; damping?: number; dampingAt?: (mmFromBase: number) => number }
export interface Wave { mm: Float64Array; amp: Float64Array; phase: Float64Array; peakMm: number; cfMm: number; peakVelocity: number }

/**
 * Solve P'' = q(x) P on [0, L] with P(0)=1 at the stapes and P(L)=0 at the
 * helicotrema, q = 2ρiω / (H Z), Z = R + iωM + K/(iω). Complex tridiagonal
 * system solved by the Thomas algorithm. Returns basilar-membrane velocity
 * magnitude (normalised to its peak) and phase in cycles.
 */
export function travellingWave(freq: number, opt: WaveOptions = {}): Wave {
  const n = opt.n ?? 600;
  const L = COCHLEA_LENGTH_MM / 1000;
  const dx = L / (n - 1);
  const rho = 1000, H = 0.001, M = 0.05;
  const w = 2 * Math.PI * freq;
  const zeta0 = opt.damping ?? HEALTHY_DAMPING;
  const Z: Complex[] = [];
  const q: Complex[] = [];
  for (let i = 0; i < n; i++) {
    const mm = (i * dx) * 1000;
    const fcf = greenwood(1 - mm / COCHLEA_LENGTH_MM);
    const K = M * (2 * Math.PI * fcf) ** 2;
    const zeta = opt.dampingAt ? opt.dampingAt(mm) : zeta0;
    const R = 2 * zeta * Math.sqrt(K * M);
    const z = cx(R, w * M - K / w);
    Z.push(z);
    q.push(cdiv(cx(0, 2 * rho * w), cscale(z, H)));
  }
  // interior unknowns i = 1..n-2: P[i-1] - (2 + q dx²) P[i] + P[i+1] = 0
  const m = n - 2;
  const a = cx(1), c = cx(1);
  const bArr: Complex[] = [], d: Complex[] = [];
  for (let i = 1; i <= m; i++) {
    bArr.push(cadd(cx(-2), cscale(q[i], -dx * dx)));
    d.push(i === 1 ? cx(-1) : cx(0)); // move P(0)=1 to the right-hand side
  }
  const cp: Complex[] = new Array(m), dp: Complex[] = new Array(m);
  cp[0] = cdiv(c, bArr[0]);
  dp[0] = cdiv(d[0], bArr[0]);
  for (let i = 1; i < m; i++) {
    const den = csub(bArr[i], cmul(a, cp[i - 1]));
    cp[i] = cdiv(c, den);
    dp[i] = cdiv(csub(d[i], cmul(a, dp[i - 1])), den);
  }
  const P: Complex[] = new Array(n);
  P[0] = cx(1); P[n - 1] = cx(0);
  P[m] = dp[m - 1];
  for (let i = m - 2; i >= 0; i--) P[i + 1] = csub(dp[i], cmul(cp[i], P[i + 2]));
  const mmArr = new Float64Array(n), amp = new Float64Array(n), phase = new Float64Array(n);
  let peak = 0, peakI = 0;
  let unwrap = 0, last = 0;
  for (let i = 0; i < n; i++) {
    const v = cdiv(P[i], Z[i]);
    mmArr[i] = i * dx * 1000;
    amp[i] = cabs(v);
    let ph = Math.atan2(v.im, v.re) / (2 * Math.PI);
    if (i > 0) { while (ph + unwrap - last > 0.5) unwrap -= 1; while (ph + unwrap - last < -0.5) unwrap += 1; }
    last = ph + unwrap;
    phase[i] = last;
    if (amp[i] > peak) { peak = amp[i]; peakI = i; }
  }
  for (let i = 0; i < n; i++) amp[i] /= peak || 1;
  return { mm: mmArr, amp, phase, peakMm: mmArr[peakI], cfMm: placeMm(freq), peakVelocity: peak };
}
