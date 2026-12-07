// Audiology algorithms: audiogram reading (WHO 2021 grades, type,
// configuration, noise notch, asymmetry), ISO 7029 age norms, the ANSI
// S3.5-1997 Speech Intelligibility Index and NAL-R / POGO prescriptions.

import { interpLogF, mean, normCdf, normInv, clamp, fromDb, db } from './math';
import { EarData, earArrays } from './schema';

export const at = (e: Map<number, number>, f: number): number => {
  const { f: fs, y } = earArrays(e);
  return interpLogF(fs, y, f);
};

/** Four-frequency pure-tone average (0.5, 1, 2, 4 kHz), as WHO 2021 uses. */
export const pta4 = (e: Map<number, number>): number => mean([500, 1000, 2000, 4000].map((f) => at(e, f)));

export interface Grade { name: string; range: string; min: number; tone: 'good' | 'warn' | 'bad' }
export const WHO_GRADES: Grade[] = [
  { name: 'No hearing loss', range: '< 20 dB', min: -Infinity, tone: 'good' },
  { name: 'Mild', range: '20 to < 35 dB', min: 20, tone: 'warn' },
  { name: 'Moderate', range: '35 to < 50 dB', min: 35, tone: 'warn' },
  { name: 'Moderately severe', range: '50 to < 65 dB', min: 50, tone: 'bad' },
  { name: 'Severe', range: '65 to < 80 dB', min: 65, tone: 'bad' },
  { name: 'Profound', range: '80 to < 95 dB', min: 80, tone: 'bad' },
  { name: 'Complete or total', range: '≥ 95 dB', min: 95, tone: 'bad' },
];
export function whoGrade(pta: number): Grade {
  let g = WHO_GRADES[0];
  for (const x of WHO_GRADES) if (pta >= x.min) g = x;
  return g;
}

export interface EarReading {
  pta: number;
  grade: Grade;
  type: string;
  typeWhy: string;
  config: string;
  configWhy: string;
  notch: { present: boolean; freq: number; depth: number; why: string };
  abg: number | null;
}

export function readEar(e: EarData): EarReading {
  const pta = pta4(e.ac);
  const grade = whoGrade(pta);
  // Type: from the air-bone gap where bone conduction exists.
  let type = 'Unknown (no bone conduction)';
  let typeWhy = 'Bone-conduction thresholds are needed to tell conductive from sensorineural loss.';
  let abg: number | null = null;
  const common = [500, 1000, 2000, 4000].filter((f) => e.bc.has(f) && e.ac.has(f));
  if (common.length >= 2) {
    abg = mean(common.map((f) => (e.ac.get(f) as number) - (e.bc.get(f) as number)));
    const bcPta = mean(common.map((f) => e.bc.get(f) as number));
    if (pta < 20 && abg < 15) { type = 'Normal'; typeWhy = 'Air and bone conduction are both within normal limits.'; }
    else if (abg >= 15 && bcPta <= 20) { type = 'Conductive'; typeWhy = `Mean air-bone gap ${abg.toFixed(0)} dB with normal bone conduction (${bcPta.toFixed(0)} dB): the inner ear works, sound is blocked on the way in.`; }
    else if (abg >= 15) { type = 'Mixed'; typeWhy = `Mean air-bone gap ${abg.toFixed(0)} dB on top of reduced bone conduction (${bcPta.toFixed(0)} dB).`; }
    else { type = 'Sensorineural'; typeWhy = `Air-bone gap only ${abg.toFixed(0)} dB, so the loss is in the inner ear or nerve.`; }
  } else if (pta < 20) { type = 'Normal'; typeWhy = 'Air-conduction thresholds are within normal limits.'; }

  // Configuration: shape across low, mid and high frequencies.
  const low = mean([250, 500].map((f) => at(e.ac, f)));
  const mid = mean([1000, 2000].map((f) => at(e.ac, f)));
  const high = mean([4000, 8000].map((f) => at(e.ac, f)));
  let maxStep = 0;
  const oct = [250, 500, 1000, 2000, 4000, 8000];
  for (let i = 1; i < oct.length; i++) maxStep = Math.max(maxStep, at(e.ac, oct[i]) - at(e.ac, oct[i - 1]));
  let config = 'Flat';
  let configWhy = `Low ${low.toFixed(0)}, mid ${mid.toFixed(0)}, high ${high.toFixed(0)} dB HL are within 15 dB of each other.`;
  if (pta < 20 && Math.max(low, mid, high) < 25) { config = 'Within normal limits'; configWhy = 'Every region is better than 25 dB HL.'; }
  else if (mid - Math.max(low, high) >= 12) { config = 'Cookie-bite (trough)'; configWhy = `Mid frequencies (${mid.toFixed(0)} dB) are worse than both lows (${low.toFixed(0)}) and highs (${high.toFixed(0)}).`; }
  else if (maxStep >= 25 && high - low >= 15) { config = 'Precipitously sloping'; configWhy = `Thresholds drop ${maxStep.toFixed(0)} dB within one octave.`; }
  else if (high - low >= 15) { config = 'Sloping'; configWhy = `Highs are ${(high - low).toFixed(0)} dB worse than lows.`; }
  else if (low - high >= 15) { config = 'Rising (reverse slope)'; configWhy = `Lows are ${(low - high).toFixed(0)} dB worse than highs.`; }

  // Noise notch (Coles, Lutman & Buffin 2000).
  const ref = Math.min(at(e.ac, 1000), at(e.ac, 2000));
  let best = { present: false, freq: 0, depth: 0, why: 'No dip at 3–6 kHz with recovery above it.' };
  for (const f of [3000, 4000, 6000]) {
    if (!e.ac.has(f)) continue;
    const h = e.ac.get(f) as number;
    const above = [6000, 8000].filter((g) => g > f && e.ac.has(g)).map((g) => e.ac.get(g) as number);
    if (!above.length) continue;
    const recovery = h - Math.min(...above);
    const depth = Math.min(h - ref, recovery);
    if (h - ref >= 10 && recovery >= 10 && depth > best.depth) {
      best = { present: true, freq: f, depth, why: `${f / 1000} kHz is ${(h - ref).toFixed(0)} dB worse than 1–2 kHz and ${recovery.toFixed(0)} dB worse than higher up: the classic notch of noise damage.` };
    }
  }
  return { pta, grade, type, typeWhy, config, configWhy, notch: best, abg };
}

export interface Asymmetry { flag: boolean; why: string; diffs: { f: number; d: number }[] }
/** Interaural asymmetry screens used to decide on referral for an MRI. */
export function asymmetry(r: EarData, l: EarData): Asymmetry {
  const fs = [250, 500, 1000, 2000, 3000, 4000, 8000].filter((f) => r.ac.has(f) && l.ac.has(f));
  const diffs = fs.map((f) => ({ f, d: (l.ac.get(f) as number) - (r.ac.get(f) as number) }));
  let run = 0, twoAdjacent = false;
  for (const x of diffs) { run = Math.abs(x.d) >= 15 ? run + 1 : 0; if (run >= 2) twoAdjacent = true; }
  const at3k = diffs.find((x) => x.f === 3000);
  const rule3000 = !!at3k && Math.abs(at3k.d) >= 15;
  const flag = twoAdjacent || rule3000;
  const why = flag
    ? [twoAdjacent ? '≥ 15 dB difference at two adjacent frequencies' : '', rule3000 ? '≥ 15 dB difference at 3 kHz (“rule 3000”)' : ''].filter(Boolean).join('; ')
    : 'Ears are within 15 dB of each other at adjacent frequencies.';
  return { flag, why, diffs };
}

// ------------------------------ ISO 7029 ------------------------------
// ISO 7029:2000 coefficients: median shift = alpha * (age - 18)^2, and
// upper/lower spreads su = bu + 0.445*median, sl = bl + 0.356*median.
const ISO_F = [125, 250, 500, 1000, 1500, 2000, 3000, 4000, 6000, 8000];
const ALPHA_M = [0.003, 0.003, 0.0035, 0.004, 0.0055, 0.007, 0.0115, 0.016, 0.018, 0.022];
const ALPHA_F = [0.003, 0.003, 0.0035, 0.004, 0.005, 0.006, 0.0075, 0.009, 0.012, 0.015];
const BU = [7.23, 6.67, 6.12, 6.12, 6.67, 6.67, 7.23, 7.78, 8.34, 9.45];
const BL = [5.78, 5.34, 4.89, 4.89, 5.34, 5.34, 5.78, 6.23, 6.67, 7.56];
export type Sex = 'male' | 'female';
export function iso7029(f: number, age: number, sex: Sex): { median: number; su: number; sl: number } {
  const alpha = interpLogF(ISO_F, sex === 'male' ? ALPHA_M : ALPHA_F, f);
  const median = age > 18 ? alpha * (age - 18) ** 2 : 0;
  return { median, su: interpLogF(ISO_F, BU, f) + 0.445 * median, sl: interpLogF(ISO_F, BL, f) + 0.356 * median };
}
/** Threshold exceeded by a fraction (1-q) of otologically normal people of this age. */
export function iso7029Fractile(f: number, age: number, sex: Sex, q: number): number {
  const { median, su, sl } = iso7029(f, age, sex);
  const z = normInv(q);
  return median + z * (z >= 0 ? su : sl);
}
/** Share of same-age, same-sex otologically normal people who hear better than this threshold. */
export function iso7029Rank(f: number, age: number, sex: Sex, threshold: number): number {
  const { median, su, sl } = iso7029(f, age, sex);
  const z = (threshold - median) / (threshold >= median ? su : sl);
  return normCdf(z);
}

// ------------------------- Speech Intelligibility Index -------------------------
// ANSI S3.5-1997 (R2017), octave-band procedure, Tables 3 and 4 (octave version).
export const SII_F = [250, 500, 1000, 2000, 4000, 8000];
export const SII_IMPORTANCE = [0.0617, 0.1671, 0.2373, 0.2648, 0.2142, 0.0549];
/** Standard speech spectrum level, normal vocal effort (dB/Hz re 20 µPa), overall 62.35 dB SPL. */
export const SII_SPEECH_NORMAL = [34.75, 34.27, 25.01, 17.32, 9.33, 1.13];
export const SII_INTERNAL_NOISE = [-3.9, -9.7, -12.5, -17.7, -25.9, -7.1];
export const SII_OVERALL_NORMAL = 62.35;

export interface SiiInput { speech: number[]; noise: number[]; thresholdHL: number[] } // spectrum levels, dB HL
export interface SiiBand { f: number; E: number; N: number; D: number; K: number; L: number; A: number; I: number; contribution: number }
export function sii(inp: SiiInput): { sii: number; bands: SiiBand[] } {
  const n = SII_F.length;
  const E = inp.speech, N = inp.noise;
  // self-speech masking and the larger of noise or it
  const B = E.map((e, i) => Math.max(N[i], e - 24));
  // spread-of-masking slope (octave procedure, eq. 5 with octave constants)
  const C = B.map((b, i) => -80 + 0.6 * (b + 10 * Math.log10(SII_F[i]) - 6.353));
  const Z: number[] = [];
  for (let i = 0; i < n; i++) {
    let s = fromDb(N[i]);
    for (let k = 0; k < i; k++) s += fromDb(B[k] + 3.32 * C[k] * Math.log10((0.89 * SII_F[i]) / SII_F[k]));
    Z.push(db(s));
  }
  const bands: SiiBand[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const X = SII_INTERNAL_NOISE[i] + inp.thresholdHL[i];
    const D = Math.max(Z[i], X);
    const L = Math.min(1, 1 - (E[i] - SII_SPEECH_NORMAL[i] - 10) / 160);
    const K = clamp((E[i] - D + 15) / 30, 0, 1);
    const A = L * K;
    const contribution = SII_IMPORTANCE[i] * A;
    total += contribution;
    bands.push({ f: SII_F[i], E: E[i], N: N[i], D, K, L, A, I: SII_IMPORTANCE[i], contribution });
  }
  return { sii: total, bands };
}
/** Speech spectrum for a given overall speech level, by shifting the standard shape. */
export const speechSpectrum = (overall: number): number[] => SII_SPEECH_NORMAL.map((v) => v + overall - SII_OVERALL_NORMAL);

// ------------------------------ Prescriptions ------------------------------
export const NALR_K: Record<number, number> = { 250: -17, 500: -8, 750: -3, 1000: 1, 1500: 1, 2000: -1, 3000: -2, 4000: -2, 6000: -2 };
/** NAL-R real-ear insertion gain targets (Byrne & Dillon 1986). */
export function nalR(e: Map<number, number>): { f: number; gain: number; hl: number }[] {
  const X = 0.05 * (at(e, 500) + at(e, 1000) + at(e, 2000));
  return Object.keys(NALR_K).map(Number).map((f) => {
    const hl = at(e, f);
    return { f, hl, gain: Math.max(0, X + 0.31 * hl + NALR_K[f]) };
  });
}
/** POGO (McCandless & Lyregaard 1983): half gain, with low-frequency cuts. */
export function pogo(e: Map<number, number>): { f: number; gain: number }[] {
  return Object.keys(NALR_K).map(Number).map((f) => ({ f, gain: Math.max(0, at(e, f) / 2 + (f === 250 ? -10 : f === 500 ? -5 : 0)) }));
}

/**
 * Reference equivalent threshold SPLs for supra-aural earphones (TDH-39 style,
 * ISO 389-1 / ANSI S3.6 values), used to put dB HL on a dB SPL axis.
 */
export const RETSPL: Record<number, number> = { 125: 45, 250: 25.5, 500: 11.5, 750: 8, 1000: 7, 1500: 6.5, 2000: 9, 3000: 10, 4000: 9.5, 6000: 15.5, 8000: 13 };
export const hlToSpl = (f: number, hl: number): number => hl + interpLogF(Object.keys(RETSPL).map(Number), Object.values(RETSPL), f);

/** Estimated loudness discomfort level (Pascoe 1988 regression of UCL on threshold). */
export function estimatedUcl(hl: number): number {
  return hl <= 40 ? 100 : clamp(100 + 0.5 * (hl - 40), 100, 130);
}
