// Psychophysics: the psychometric function, maximum-likelihood fitting with
// bootstrap intervals, the modified Hughson-Westlake threshold procedure as a
// pure state machine (driven by a simulated or a real listener) and an
// adaptive frequency-bracketing search for tinnitus pitch matching.

import { nelderMead, rng, clamp, quantile } from './math';

/** Logistic psychometric function with guess rate γ and lapse rate λ. */
export function psi(x: number, alpha: number, beta: number, gamma = 0, lambda = 0.02): number {
  return gamma + (1 - gamma - lambda) / (1 + Math.exp(-(x - alpha) / beta));
}

export interface Trials { x: number; n: number; k: number }

export function negLogLik(data: Trials[], alpha: number, beta: number, gamma: number, lambda: number): number {
  let s = 0;
  for (const d of data) {
    const p = clamp(psi(d.x, alpha, beta, gamma, lambda), 1e-9, 1 - 1e-9);
    s -= d.k * Math.log(p) + (d.n - d.k) * Math.log(1 - p);
  }
  return s;
}

export interface Fit { alpha: number; beta: number; nll: number; deviance: number }
/** Maximum-likelihood fit of threshold α and spread β (β kept positive by fitting log β). */
export function fitPsychometric(data: Trials[], gamma: number, lambda: number): Fit {
  const xs = data.map((d) => d.x);
  const lo = Math.min(...xs), hi = Math.max(...xs);
  const span = Math.max(hi - lo, 1);
  // coarse grid start so the simplex can't stall in a flat corner
  let best = { a: (lo + hi) / 2, lb: Math.log(span / 6), v: Infinity };
  for (let i = 0; i <= 20; i++) for (let j = 0; j <= 12; j++) {
    const a = lo + (span * i) / 20;
    const lb = Math.log(span / 60) + (Math.log(60) * j) / 12;
    const v = negLogLik(data, a, Math.exp(lb), gamma, lambda);
    if (v < best.v) best = { a, lb, v };
  }
  const r = nelderMead((p) => negLogLik(data, p[0], Math.exp(clamp(p[1], -8, 8)), gamma, lambda), [best.a, best.lb], [span / 10, 0.3], 800);
  const alpha = r.x[0], beta = Math.exp(clamp(r.x[1], -8, 8));
  // deviance against the saturated model
  let sat = 0;
  for (const d of data) {
    const p = clamp(d.k / d.n, 1e-9, 1 - 1e-9);
    sat -= d.k * Math.log(p) + (d.n - d.k) * Math.log(1 - p);
  }
  return { alpha, beta, nll: r.fx, deviance: 2 * (r.fx - sat) };
}

/** Parametric bootstrap: refit to data simulated from the fitted curve. */
export function bootstrap(data: Trials[], fit: Fit, gamma: number, lambda: number, reps: number, seed: number): { alpha: [number, number]; beta: [number, number]; alphas: number[] } {
  const u = rng(seed);
  const alphas: number[] = [], betas: number[] = [];
  for (let r = 0; r < reps; r++) {
    const sim = data.map((d) => {
      const p = psi(d.x, fit.alpha, fit.beta, gamma, lambda);
      let k = 0;
      for (let i = 0; i < d.n; i++) if (u() < p) k++;
      return { x: d.x, n: d.n, k };
    });
    const f = fitPsychometric(sim, gamma, lambda);
    alphas.push(f.alpha); betas.push(f.beta);
  }
  return { alpha: [quantile(alphas, 0.025), quantile(alphas, 0.975)], beta: [quantile(betas, 0.025), quantile(betas, 0.975)], alphas };
}

export function parseTrials(text: string): { data: Trials[]; errors: string[] } {
  const data: Trials[] = [];
  const errors: string[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  for (const [i, line] of lines.slice(0, 60).entries()) {
    const p = line.split(/[\s,;]+/).map(Number);
    if (p.length !== 3 || p.some((v) => !Number.isFinite(v))) { errors.push(`Line ${i + 1}: write “level, trials, yes”.`); continue; }
    const [x, n, k] = p;
    if (x < -20 || x > 130) { errors.push(`Line ${i + 1}: level must be -20 to 130 dB.`); continue; }
    if (!Number.isInteger(n) || n < 1 || n > 500 || !Number.isInteger(k) || k < 0 || k > n) { errors.push(`Line ${i + 1}: trials 1–500, yes between 0 and trials.`); continue; }
    data.push({ x, n, k });
  }
  if (lines.length > 60) errors.push('Only the first 60 lines are used.');
  if (data.length < 3) errors.push('At least three levels are needed for a fit.');
  return { data, errors };
}

// ------------------- Modified Hughson-Westlake (ASHA 2005) -------------------
export interface HWState { level: number; trials: { level: number; heard: boolean; ascending: boolean }[]; done: boolean; threshold: number | null; reason: string }

export function hwStart(startLevel = 40): HWState {
  return { level: startLevel, trials: [], done: false, threshold: null, reason: 'Start at 40 dB HL.' };
}

/**
 * Feed one response. Rules: after "heard" go down 10 dB; after "not heard"
 * go up 5 dB. Threshold = lowest level with responses on at least 2 of the
 * first ascending presentations there (≥ 50% of at least 2 ascents).
 */
export function hwStep(s: HWState, heard: boolean, floor = -10, ceil = 120): HWState {
  if (s.done) return s;
  const prev = s.trials[s.trials.length - 1];
  const ascending = !!prev && !prev.heard; // reached this level by going up
  const trials = [...s.trials, { level: s.level, heard, ascending }];
  // check threshold criterion over ascending presentations
  const asc = trials.filter((t) => t.ascending);
  const levels = [...new Set(asc.map((t) => t.level))].sort((a, b) => a - b);
  for (const L of levels) {
    const at = asc.filter((t) => t.level === L);
    const yes = at.filter((t) => t.heard).length;
    if (yes >= 2 && yes / at.length >= 0.5) {
      return { level: s.level, trials, done: true, threshold: L, reason: `Heard on ${yes} of ${at.length} ascending presentations at ${L} dB HL.` };
    }
  }
  if (trials.length >= 40) return { level: s.level, trials, done: true, threshold: null, reason: 'Stopped after 40 presentations without a consistent threshold.' };
  let next = heard ? s.level - 10 : s.level + 5;
  if (next > ceil) {
    if (!heard && s.level >= ceil) return { level: s.level, trials, done: true, threshold: null, reason: `No response at the audiometer limit (${ceil} dB HL).` };
    next = ceil;
  }
  next = Math.max(floor, next);
  return { level: next, trials, done: false, threshold: null, reason: heard ? 'Heard: down 10 dB.' : 'Not heard: up 5 dB.' };
}

/** Run the procedure against a simulated listener with a known true threshold. */
export function hwSimulate(trueThr: number, slope: number, falseAlarm: number, seed: number): HWState {
  const u = rng(seed);
  let s = hwStart();
  while (!s.done) {
    const p = psi(s.level, trueThr, slope, falseAlarm, 0.01);
    s = hwStep(s, u() < p);
  }
  return s;
}

// ------------------------ Tinnitus pitch bracketing ------------------------
export interface PitchState { lo: number; hi: number; a: number; b: number; history: { a: number; b: number; pick: 'a' | 'b' }[]; done: boolean }
/**
 * Two-alternative bracketing on a log-frequency axis: play A and B, keep the
 * half nearer the one that sounds more like the tinnitus. Stops when the
 * bracket is narrower than a twelfth of an octave (a semitone).
 */
export function pitchStart(lo = 250, hi = 12000): PitchState {
  const [a, b] = pitchProbes(lo, hi);
  return { lo, hi, a, b, history: [], done: false };
}
export function pitchProbes(lo: number, hi: number): [number, number] {
  const l = Math.log2(lo), h = Math.log2(hi);
  return [Math.pow(2, l + (h - l) / 4), Math.pow(2, l + (3 * (h - l)) / 4)];
}
export function pitchStep(s: PitchState, pick: 'a' | 'b'): PitchState {
  if (s.done) return s;
  // keep 60% of the range around the picked side (overlap guards against one wrong answer)
  const l = Math.log2(s.lo), h = Math.log2(s.hi);
  const w = (h - l) * 0.6;
  let nlo: number, nhi: number;
  if (pick === 'a') { nlo = l; nhi = l + w; } else { nlo = h - w; nhi = h; }
  const lo = Math.pow(2, nlo), hi = Math.pow(2, nhi);
  const history = [...s.history, { a: s.a, b: s.b, pick }];
  const done = nhi - nlo < 1 / 12 || history.length >= 24;
  const [a, b] = pitchProbes(lo, hi);
  return { lo, hi, a, b, history, done };
}
export const pitchEstimate = (s: PitchState): number => Math.sqrt(s.lo * s.hi);
/** Simulated patient: picks the probe nearer (in octaves) to the true pitch, with some confusion. */
export function pitchSimulate(truth: number, errorOct: number, seed: number): PitchState {
  const u = rng(seed);
  let s = pitchStart();
  while (!s.done) {
    const da = Math.abs(Math.log2(s.a / truth)) + errorOct * (u() - 0.5);
    const db = Math.abs(Math.log2(s.b / truth)) + errorOct * (u() - 0.5);
    s = pitchStep(s, da <= db ? 'a' : 'b');
  }
  return s;
}
