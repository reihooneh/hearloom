// Digital signal processing core: FFT, frequency weightings, IIR filter
// design (Butterworth band-pass by analogue prototype + bilinear transform),
// biquad cascades and the short-time Fourier transform used by the simulators.

import { Complex, cx, cadd, cmul, cdiv, csqrt, cscale, cabs, clamp } from './math';

export const nextPow2 = (n: number): number => {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
};

/** In-place iterative radix-2 FFT. `inverse` scales by 1/N. */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  if (n !== im.length || (n & (n - 1)) !== 0) throw new Error('FFT length must be a power of two');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2 * Math.PI) / len * (inverse ? 1 : -1);
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      const half = len >> 1;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/** Hann window of length n (periodic form, good for overlap-add at 50%). */
export function hann(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

/**
 * Apply a real, zero-phase frequency response `gain(f)` to a whole signal by
 * one big zero-padded FFT. Used for exact frequency weighting.
 */
export function applyZeroPhase(x: Float32Array | Float64Array, fs: number, gain: (f: number) => number): Float64Array {
  const n = nextPow2(x.length * 2);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re.set(x);
  fft(re, im);
  for (let k = 0; k <= n / 2; k++) {
    const g = gain((k * fs) / n);
    re[k] *= g; im[k] *= g;
    if (k > 0 && k < n / 2) { re[n - k] *= g; im[n - k] *= g; }
  }
  fft(re, im, true);
  return re.slice(0, x.length);
}

// ---------- IEC 61672-1 frequency weightings (exact analytic forms) ----------
const F1 = 20.598997, F2 = 107.65265, F3 = 737.86223, F4 = 12194.217;
export function aWeightDb(f: number): number {
  if (f <= 0) return -Infinity;
  const f2 = f * f;
  const ra = (F4 * F4 * f2 * f2) / ((f2 + F1 * F1) * Math.sqrt((f2 + F2 * F2) * (f2 + F3 * F3)) * (f2 + F4 * F4));
  return 20 * Math.log10(ra) + 2.0;
}
export function cWeightDb(f: number): number {
  if (f <= 0) return -Infinity;
  const f2 = f * f;
  const rc = (F4 * F4 * f2) / ((f2 + F1 * F1) * (f2 + F4 * F4));
  return 20 * Math.log10(rc) + 0.062;
}
export type Weighting = 'A' | 'C' | 'Z';
export function weightDb(w: Weighting, f: number): number {
  return w === 'A' ? aWeightDb(f) : w === 'C' ? cWeightDb(f) : 0;
}

// ---------------------------- Biquad filters ----------------------------
export interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number }

/** Run a cascade of biquads (transposed direct form II) over a signal. */
export function filterCascade(sections: readonly Biquad[], x: Float32Array | Float64Array): Float64Array {
  let y = Float64Array.from(x);
  for (const s of sections) {
    let z1 = 0, z2 = 0;
    const out = new Float64Array(y.length);
    for (let i = 0; i < y.length; i++) {
      const xi = y[i];
      const yi = s.b0 * xi + z1;
      z1 = s.b1 * xi - s.a1 * yi + z2;
      z2 = s.b2 * xi - s.a2 * yi;
      out[i] = yi;
    }
    y = out;
  }
  return y;
}

/** Complex frequency response of a biquad cascade at frequency f. */
export function cascadeResponse(sections: readonly Biquad[], f: number, fs: number): Complex {
  const w = (2 * Math.PI * f) / fs;
  const z1 = cx(Math.cos(-w), Math.sin(-w));
  const z2 = cmul(z1, z1);
  let h = cx(1);
  for (const s of sections) {
    const num = cadd(cadd(cx(s.b0), cscale(z1, s.b1)), cscale(z2, s.b2));
    const den = cadd(cadd(cx(1), cscale(z1, s.a1)), cscale(z2, s.a2));
    h = cmul(h, cdiv(num, den));
  }
  return h;
}

/**
 * Butterworth band-pass of prototype order `order` between f1 and f2 Hz:
 * analogue low-pass poles -> low-pass-to-band-pass transform -> bilinear
 * transform with pre-warped edges -> conjugate pairs grouped into biquads.
 * Gain is normalised to exactly 1 at the passband peak.
 */
export function butterBandpass(order: number, f1: number, f2: number, fs: number): Biquad[] {
  const warp = (f: number) => 2 * fs * Math.tan((Math.PI * f) / fs);
  const w1 = warp(f1), w2 = warp(f2);
  const w0 = Math.sqrt(w1 * w2);
  const bw = w2 - w1;
  const sections: Biquad[] = [];
  const realZ: number[] = [];
  for (let k = 0; k < order; k++) {
    const theta = (Math.PI * (2 * k + 1 + order)) / (2 * order);
    const p = cx(Math.cos(theta), Math.sin(theta)); // prototype pole, left half plane
    // s^2 - p*bw*s + w0^2 = 0 -> two band-pass poles
    const pb = cscale(p, bw);
    const disc = csqrt(cadd(cmul(pb, pb), cx(-4 * w0 * w0)));
    for (const sgn of [1, -1]) {
      const s = cscale(cadd(pb, cscale(disc, sgn)), 0.5);
      // bilinear: z = (2fs + s)/(2fs - s)
      const z = cdiv(cadd(cx(2 * fs), s), cadd(cx(2 * fs), cscale(s, -1)));
      if (Math.abs(z.im) < 1e-12) { realZ.push(z.re); continue; } // very wide bands give real poles
      if (z.im < 0) continue; // its conjugate is implied by the section
      // zeros at z=+1 and z=-1 (one band-pass zero at DC, one at Nyquist)
      sections.push({ b0: 1, b1: 0, b2: -1, a1: -2 * z.re, a2: z.re * z.re + z.im * z.im });
    }
  }
  realZ.sort((a, b) => a - b);
  for (let i = 0; i + 1 < realZ.length; i += 2) sections.push({ b0: 1, b1: 0, b2: -1, a1: -(realZ[i] + realZ[i + 1]), a2: realZ[i] * realZ[i + 1] });
  // normalise gain at the digital image of the analogue centre (the true peak)
  const fc = (fs / Math.PI) * Math.atan(w0 / (2 * fs));
  const g = cabs(cascadeResponse(sections, fc, fs));
  const per = Math.pow(1 / g, 1 / sections.length);
  return sections.map((s) => ({ ...s, b0: s.b0 * per, b1: s.b1 * per, b2: s.b2 * per }));
}

/** Nominal octave and one-third-octave centre frequencies (IEC 61260 base-10 system). */
export function bandCentres(fraction: 1 | 3, fmin: number, fmax: number): { nominal: number; exact: number }[] {
  const nominal3 = [25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000];
  const out: { nominal: number; exact: number }[] = [];
  const G = Math.pow(10, 0.3);
  for (let x = -16; x <= 13; x++) {
    if (fraction === 1 && x % 3 !== 0) continue;
    const exact = 1000 * Math.pow(G, x / 3);
    if (exact < fmin * 0.99 || exact > fmax * 1.01) continue;
    out.push({ nominal: nominal3[x + 16], exact });
  }
  return out;
}
export function bandEdges(exact: number, fraction: 1 | 3): [number, number] {
  const G = Math.pow(10, 0.3);
  const h = Math.pow(G, 1 / (2 * fraction));
  return [exact / h, exact * h];
}

/** Mean-square of a signal. */
export function meanSquare(x: ArrayLike<number>, from = 0, to = x.length): number {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return to > from ? s / (to - from) : 0;
}

/**
 * Exponential time weighting (IEC 61672 Fast = 0.125 s, Slow = 1 s) of a
 * squared signal, sampled every `hop` samples. Returns mean-square values.
 */
export function timeWeighted(x: ArrayLike<number>, fs: number, tau: number, hop: number): Float64Array {
  const a = Math.exp(-1 / (tau * fs));
  const out = new Float64Array(Math.floor(x.length / hop));
  let y = 0;
  for (let i = 0, k = 0; i < x.length; i++) {
    y = a * y + (1 - a) * x[i] * x[i];
    if ((i + 1) % hop === 0 && k < out.length) out[k++] = y;
  }
  return out;
}

/**
 * Short-time Fourier processing with 50% overlap-add of Hann-windowed frames
 * (sqrt-Hann analysis and synthesis so the frames sum back to the input).
 * `process` may modify the half spectrum (bins 0..N/2) in place.
 */
export function stftProcess(
  x: Float32Array | Float64Array,
  frame: number,
  process: (re: Float64Array, im: Float64Array, frameIndex: number) => void,
): Float64Array {
  const hop = frame / 2;
  const w = hann(frame).map(Math.sqrt);
  const out = new Float64Array(x.length + frame);
  const re = new Float64Array(frame);
  const im = new Float64Array(frame);
  let fi = 0;
  for (let start = -hop; start < x.length; start += hop, fi++) {
    for (let i = 0; i < frame; i++) {
      const j = start + i;
      re[i] = j >= 0 && j < x.length ? x[j] * w[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    process(re, im, fi);
    // restore Hermitian symmetry from the half spectrum
    for (let k = 1; k < frame / 2; k++) { re[frame - k] = re[k]; im[frame - k] = -im[k]; }
    im[0] = 0; im[frame / 2] = 0;
    fft(re, im, true);
    for (let i = 0; i < frame; i++) {
      const j = start + i;
      if (j >= 0 && j < out.length) out[j] += re[i] * w[i];
    }
  }
  return out.slice(0, x.length);
}

/** Welch power spectral density estimate (one-sided, power per bin). */
export function welch(x: Float32Array | Float64Array, fs: number, frame = 4096): { f: Float64Array; p: Float64Array } {
  const n = Math.min(frame, nextPow2(Math.max(64, Math.min(frame, x.length))));
  const w = hann(n);
  const wss = w.reduce((s, v) => s + v * v, 0);
  const p = new Float64Array(n / 2 + 1);
  let count = 0;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let start = 0; start + n <= Math.max(x.length, n); start += n / 2) {
    for (let i = 0; i < n; i++) { re[i] = (x[start + i] ?? 0) * w[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 0; k <= n / 2; k++) {
      const m = (re[k] * re[k] + im[k] * im[k]) / wss / n * (k === 0 || k === n / 2 ? 1 : 2);
      p[k] += m;
    }
    count++;
    if (x.length < n) break;
  }
  const f = new Float64Array(n / 2 + 1);
  for (let k = 0; k <= n / 2; k++) { f[k] = (k * fs) / n; p[k] /= count; }
  // p[k] now sums (over k) to the mean square of x
  return { f, p };
}

export const tinyGuard = (v: number) => clamp(v, -1e9, 1e9);
