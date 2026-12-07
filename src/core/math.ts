// Small numeric helpers shared by every tool: decibels, complex numbers,
// interpolation on a log-frequency axis, a seeded random number generator.

export const P_REF = 20e-6; // reference sound pressure, pascals

export const db = (powerRatio: number): number => 10 * Math.log10(Math.max(powerRatio, 1e-30));
export const dbAmp = (ampRatio: number): number => 20 * Math.log10(Math.max(Math.abs(ampRatio), 1e-15));
export const fromDb = (d: number): number => Math.pow(10, d / 10);
export const fromDbAmp = (d: number): number => Math.pow(10, d / 20);
/** Sound pressure level of an RMS pressure in pascals. */
export const splOf = (pRms: number): number => dbAmp(pRms / P_REF);
/** RMS pressure (Pa) for a sound pressure level in dB SPL. */
export const pascalOf = (spl: number): number => P_REF * fromDbAmp(spl);
/** Energetic (power) sum of levels in dB. */
export const dbSum = (levels: readonly number[]): number =>
  db(levels.reduce((s, l) => s + fromDb(l), 0));

export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
export const round = (x: number, dp = 1): number => {
  const f = Math.pow(10, dp);
  return Math.round(x * f) / f;
};

export interface Complex { re: number; im: number }
export const cx = (re: number, im = 0): Complex => ({ re, im });
export const cadd = (a: Complex, b: Complex): Complex => cx(a.re + b.re, a.im + b.im);
export const csub = (a: Complex, b: Complex): Complex => cx(a.re - b.re, a.im - b.im);
export const cmul = (a: Complex, b: Complex): Complex => cx(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
export const cdiv = (a: Complex, b: Complex): Complex => {
  const d = b.re * b.re + b.im * b.im;
  return cx((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d);
};
export const cabs = (a: Complex): number => Math.hypot(a.re, a.im);
export const cscale = (a: Complex, k: number): Complex => cx(a.re * k, a.im * k);
export const csqrt = (a: Complex): Complex => {
  const r = cabs(a);
  const re = Math.sqrt((r + a.re) / 2);
  const im = Math.sign(a.im || 1) * Math.sqrt(Math.max(0, (r - a.re) / 2));
  return cx(re, im);
};

/**
 * Linear interpolation of y against log2(frequency), holding the end values
 * flat outside the measured range (how audiologists read between points).
 */
export function interpLogF(fs: readonly number[], ys: readonly number[], f: number): number {
  if (fs.length === 0) return 0;
  if (f <= fs[0]) return ys[0];
  const n = fs.length;
  if (f >= fs[n - 1]) return ys[n - 1];
  for (let i = 1; i < n; i++) {
    if (f <= fs[i]) {
      const t = (Math.log2(f) - Math.log2(fs[i - 1])) / (Math.log2(fs[i]) - Math.log2(fs[i - 1]));
      return ys[i - 1] + t * (ys[i] - ys[i - 1]);
    }
  }
  return ys[n - 1];
}

/** Mulberry32: tiny, fast, seedable PRNG so every simulation is reproducible. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal deviate by Box-Muller from a uniform source. */
export function gauss(u: () => number): number {
  const a = Math.max(u(), 1e-12);
  const b = u();
  return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b);
}

/** Standard normal CDF (Abramowitz-Stegun 7.1.26 via erf, |error| < 1.5e-7). */
export function normCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t *
    Math.exp(-(z * z) / 2);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/** Inverse standard normal CDF (Acklam's rational approximation, rel. error < 1.2e-9). */
export function normInv(p: number): number {
  const pp = clamp(p, 1e-12, 1 - 1e-12);
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (pp < lo) {
    const q = Math.sqrt(-2 * Math.log(pp));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (pp > 1 - lo) return -normInv(1 - pp);
  const q = pp - 0.5;
  const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

export const mean = (xs: readonly number[]): number => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);
export const sd = (xs: readonly number[]): number => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
};
export const quantile = (xs: readonly number[], q: number): number => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const pos = clamp(q, 0, 1) * (s.length - 1);
  const i = Math.floor(pos);
  const f = pos - i;
  return i + 1 < s.length ? s[i] * (1 - f) + s[i + 1] * f : s[i];
};

/**
 * Nelder-Mead simplex minimiser. Deterministic, derivative-free; used for
 * maximum-likelihood fits where the parameter count is tiny.
 */
export function nelderMead(f: (x: number[]) => number, x0: number[], step: number[], maxIter = 600, tol = 1e-10): { x: number[]; fx: number; iters: number } {
  const n = x0.length;
  let simplex: number[][] = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const v = x0.slice();
    v[i] += step[i];
    simplex.push(v);
  }
  let vals = simplex.map(f);
  let iters = 0;
  for (; iters < maxIter; iters++) {
    const order = vals.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]).map((p) => p[1]);
    simplex = order.map((i) => simplex[i]);
    vals = order.map((i) => vals[i]);
    if (Math.abs(vals[n] - vals[0]) < tol * (1 + Math.abs(vals[0]))) break;
    const centroid = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) centroid[j] += simplex[i][j] / n;
    const at = (t: number) => centroid.map((c, j) => c + t * (simplex[n][j] - c));
    const xr = at(-1);
    const fr = f(xr);
    if (fr < vals[0]) {
      const xe = at(-2);
      const fe = f(xe);
      if (fe < fr) { simplex[n] = xe; vals[n] = fe; } else { simplex[n] = xr; vals[n] = fr; }
    } else if (fr < vals[n - 1]) {
      simplex[n] = xr; vals[n] = fr;
    } else {
      const xc = fr < vals[n] ? at(-0.5) : at(0.5);
      const fc = f(xc);
      if (fc < Math.min(fr, vals[n])) { simplex[n] = xc; vals[n] = fc; } else {
        for (let i = 1; i <= n; i++) {
          simplex[i] = simplex[i].map((v, j) => simplex[0][j] + 0.5 * (v - simplex[0][j]));
          vals[i] = f(simplex[i]);
        }
      }
    }
  }
  let best = 0;
  for (let i = 1; i <= n; i++) if (vals[i] < vals[best]) best = i;
  return { x: simplex[best], fx: vals[best], iters };
}

/** Largest absolute value (loop, so it is safe for arrays of millions of samples). */
export function peakAbs(x: ArrayLike<number>): number {
  let m = 0;
  for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > m) m = a; }
  return m;
}
