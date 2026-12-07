import { Tool, InputError } from '../core/schema';
import { parseTrials, fitPsychometric, bootstrap, psi } from '../core/psycho';
import { fmt, seedParam } from './common';

export const psychometric: Tool = {
  id: 'psychometric',
  title: 'Psychometric curve fitter',
  category: 'test',
  icon: '∫',
  problem: 'From raw yes/no or forced-choice trials, where exactly is the threshold, and how sure can we be?',
  technique: 'Maximum-likelihood logistic fit with guess and lapse rates (Nelder–Mead on a grid start), deviance goodness-of-fit and a parametric bootstrap for 95% intervals.',
  keywords: ['psychometric function', 'maximum likelihood', 'bootstrap', 'logistic', '2AFC', 'threshold', 'confidence interval'],
  params: [
    { key: 'data', label: 'Trials (level dB, trials, “yes” or correct)', kind: 'text', rows: 7, maxLen: 2000, def: '10, 20, 1\n14, 20, 3\n18, 20, 8\n22, 20, 14\n26, 20, 18\n30, 20, 20' },
    { key: 'task', label: 'Task', kind: 'select', def: 'yesno', options: [{ value: 'yesno', label: 'Yes/no (guess rate 2%)' }, { value: '2afc', label: 'Two-alternative forced choice (guess 50%)' }, { value: '4afc', label: 'Four-alternative (guess 25%)' }] },
    { key: 'lapse', label: 'Lapse rate', kind: 'number', min: 0, max: 0.1, step: 0.005, def: 0.02, help: 'Missing an obvious stimulus through inattention.' },
    { key: 'reps', label: 'Bootstrap replicates', kind: 'number', min: 20, max: 400, step: 10, def: 150 },
    seedParam,
  ],
  presets: [
    { name: 'Yes/no tone detection', values: { data: '10, 20, 1\n14, 20, 3\n18, 20, 8\n22, 20, 14\n26, 20, 18\n30, 20, 20', task: 'yesno' } },
    { name: '2AFC gap detection', values: { data: '2, 30, 16\n4, 30, 17\n6, 30, 21\n8, 30, 25\n10, 30, 28\n12, 30, 30', task: '2afc' } },
    { name: 'Too few trials (wide interval)', values: { data: '10, 4, 0\n20, 4, 2\n30, 4, 4', task: 'yesno' } },
  ],
  references: [
    'Wichmann, F. A. & Hill, N. J. (2001). The psychometric function: I. Fitting, sampling, and goodness of fit. Perception & Psychophysics 63:1293–1313.',
    'Nelder, J. A. & Mead, R. (1965). A simplex method for function minimization. Computer Journal 7:308–313.',
  ],
  run(v) {
    const { data, errors } = parseTrials(v.data as string);
    if (data.length < 3) throw new InputError(errors[errors.length - 1] ?? 'Need at least three levels.');
    const gamma = v.task === '2afc' ? 0.5 : v.task === '4afc' ? 0.25 : 0.02;
    const lambda = v.lapse as number;
    const fit = fitPsychometric(data, gamma, lambda);
    const bs = bootstrap(data, fit, gamma, lambda, v.reps as number, v.seed as number);
    const xs = data.map((d) => d.x);
    const lo = Math.min(...xs) - 4, hi = Math.max(...xs) + 4;
    const curve: [number, number][] = [];
    for (let i = 0; i <= 80; i++) { const x = lo + ((hi - lo) * i) / 80; curve.push([x, psi(x, fit.alpha, fit.beta, gamma, lambda)]); }
    const mid = gamma + (1 - gamma - lambda) / 2;
    const width = 2 * fit.beta * Math.log(3); // 25%→75% of the rising part
    const ciW = bs.alpha[1] - bs.alpha[0];
    const df = Math.max(1, data.length - 2);
    return {
      headline: `Threshold ${fmt(fit.alpha)} dB (95% CI ${fmt(bs.alpha[0])} to ${fmt(bs.alpha[1])}), where performance reaches ${fmt(100 * mid, 0)}%.`,
      stats: [
        { label: 'Threshold α', value: fmt(fit.alpha), unit: 'dB' },
        { label: '95% interval', value: `${fmt(bs.alpha[0])} … ${fmt(bs.alpha[1])}`, unit: 'dB', tone: ciW < 4 ? 'good' : ciW < 10 ? 'warn' : 'bad' },
        { label: 'Spread β', value: fmt(fit.beta, 2), unit: 'dB', note: `25→75% over ${fmt(width)} dB` },
        { label: 'Deviance', value: fmt(fit.deviance, 2), note: `df ${df}; ≫ ${df} means poor fit`, tone: fit.deviance > 3 * df + 4 ? 'warn' : 'good' },
      ],
      charts: [{ title: 'Data and fitted psychometric function', type: 'line', xLabel: 'Level (dB)', yLabel: 'Proportion “yes” / correct', yDomain: [0, 1],
        series: [
          { name: 'Fitted ψ(x)', points: curve, color: 0 },
          { name: 'Observed', points: data.map((d) => [d.x, d.k / d.n]), kind: 'dots', color: 3, marker: 'dot' },
          { name: '95% CI of α', points: [[bs.alpha[0], mid], [bs.alpha[1], mid]], color: 2 },
        ] }],
      tables: [{ title: 'Data', columns: ['Level', 'Trials', 'Yes', 'Observed', 'Fitted'], rows: data.map((d) => [d.x, d.n, d.k, fmt(d.k / d.n, 2), fmt(psi(d.x, fit.alpha, fit.beta, gamma, lambda), 2)]) }],
      steps: [
        `Model: ψ(x) = γ + (1 − γ − λ)/(1 + exp(−(x − α)/β)), γ = ${gamma} (guessing), λ = ${lambda} (lapses).`,
        'Log-likelihood: Σ k·ln ψ(x) + (n − k)·ln(1 − ψ(x)). β is fitted as log β so it stays positive.',
        `Start from the best of a 21 × 13 grid, then Nelder–Mead → α = ${fmt(fit.alpha, 2)}, β = ${fmt(fit.beta, 2)}, −ln L = ${fmt(fit.nll, 2)}.`,
        `Deviance against the saturated model: ${fmt(fit.deviance, 2)} on ${df} degrees of freedom.`,
        `Parametric bootstrap: simulate ${v.reps} new data sets from the fit, refit each, take the 2.5% and 97.5% quantiles of α.`,
      ],
      method: 'Fixing the guess rate to the task (2% for yes/no, 50% for 2AFC) and allowing a small lapse rate prevents one missed trial at a loud level from dragging the slope, a known bias in naive fits (Wichmann & Hill 2001).',
      formula: 'ψ(x; α, β, γ, λ) = γ + (1 − γ − λ) · 1/(1 + e^{−(x−α)/β})',
      limits: [...errors, 'The bootstrap interval assumes the model shape is right; a high deviance means the interval is optimistic.'],
      next: [{ tool: 'threshold', label: 'See how a clinical staircase estimates the same thing', values: { slope: Math.min(8, Math.max(0.5, Math.round(fit.beta * 2) / 2)) } }],
      data: { fit, ci: bs.alpha },
    };
  },
};
