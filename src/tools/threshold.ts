import { Tool, parseAudiogram, audiogramString, AudiogramData } from '../core/schema';
import { hwSimulate } from '../core/psycho';
import { mean, sd } from '../core/math';
import { at } from '../core/hearing';
import { audiogramChart, audiogramParam, fmt, presetAudiograms, seedParam } from './common';

const TEST_F = [250, 500, 1000, 2000, 4000, 8000];

export const threshold: Tool = {
  id: 'threshold',
  title: 'Threshold finder',
  category: 'test',
  icon: '▲',
  problem: 'How does a hearing test find your threshold, and how far can you trust the number it writes down?',
  technique: 'The modified Hughson-Westlake “down 10, up 5” procedure as a state machine, run against a simulated listener (logistic psychometric function) and repeated to measure bias and test–retest spread.',
  keywords: ['audiometry', 'hearing test', 'Hughson-Westlake', 'staircase', 'pure tone', 'threshold', 'reliability'],
  params: [
    audiogramParam(),
    { key: 'slope', label: 'Listener’s psychometric spread', kind: 'number', min: 0.5, max: 8, step: 0.5, def: 2, unit: 'dB', help: 'How gradually “heard” becomes reliable as level rises.' },
    { key: 'fa', label: 'False-alarm rate', kind: 'number', min: 0, max: 0.3, step: 0.01, def: 0.03, help: 'Chance of pressing the button with no tone heard.' },
    { key: 'runs', label: 'Repeat tests (for reliability)', kind: 'number', min: 1, max: 300, step: 1, def: 100 },
    seedParam,
  ],
  presets: [
    ...presetAudiograms(['presby', 'noise']),
    { name: 'Jumpy listener (many false alarms)', values: { fa: 0.2, slope: 3 } },
    { name: 'Careful listener', values: { fa: 0, slope: 1 } },
  ],
  references: [
    'Carhart, R. & Jerger, J. F. (1959). Preferred method for clinical determination of pure-tone thresholds. J Speech Hear Disord 24:330–345.',
    'ASHA (2005). Guidelines for Manual Pure-Tone Threshold Audiometry.',
    'Marshall, L. & Jesteadt, W. (1986). Comparison of pure-tone audibility thresholds obtained with audiological and two-interval forced-choice procedures. J Speech Hear Res 29:82–91.',
  ],
  run(v) {
    const truth = parseAudiogram(v.aud as string);
    const ear = truth.right.ac.size ? truth.right : truth.left;
    const slope = v.slope as number, fa = v.fa as number, runs = v.runs as number, seed = v.seed as number;
    const measured: AudiogramData = { right: { ac: new Map(), bc: new Map() }, left: { ac: new Map(), bc: new Map() } };
    const rows: (string | number)[][] = [];
    let trace = hwSimulate(at(ear.ac, 1000), slope, fa, seed);
    let totalTrials = 0;
    for (const [fi, f] of TEST_F.entries()) {
      const t = Math.round(at(ear.ac, f));
      const one = hwSimulate(t, slope, fa, seed + fi * 1000);
      if (f === 1000) trace = one;
      measured.right.ac.set(f, one.threshold ?? 120);
      const errs: number[] = [];
      let n = 0;
      for (let r = 0; r < runs; r++) {
        const s = hwSimulate(t, slope, fa, seed + fi * 1000 + r * 7919 + 1);
        if (s.threshold !== null) errs.push(s.threshold - t);
        n += s.trials.length;
      }
      totalTrials += n / runs;
      const within5 = errs.filter((e) => Math.abs(e) <= 5).length / Math.max(errs.length, 1);
      rows.push([f, t, one.threshold ?? 'NR', fmt(mean(errs), 1), fmt(sd(errs), 1), `${fmt(100 * within5, 0)}%`, fmt(n / runs, 1)]);
    }
    const biases = rows.map((r) => Number(String(r[3]).replace('−', '-')));
    const sds = rows.map((r) => Number(String(r[4])));
    const measuredText = audiogramString(measured);
    return {
      headline: `One simulated test lands within ±5 dB of the truth ${rows.map((r) => String(r[5])).join(', ')} of the time across 250 Hz–8 kHz; average bias ${fmt(mean(biases), 1)} dB.`,
      stats: [
        { label: 'Mean bias', value: fmt(mean(biases), 1), unit: 'dB', note: 'measured − true' },
        { label: 'Test–retest SD', value: fmt(mean(sds), 1), unit: 'dB' },
        { label: 'Tones per frequency', value: fmt(totalTrials / TEST_F.length, 1) },
        { label: 'Threshold at 1 kHz', value: trace.threshold === null ? 'NR' : fmt(trace.threshold, 0), unit: 'dB HL' },
      ],
      charts: [
        audiogramChart(measured, 'One simulated test (O) against the true thresholds (dashed)', [{ name: 'True thresholds', points: TEST_F.map((f) => [f, Math.round(at(ear.ac, f))]), dashed: true, color: 2 }]),
        { title: 'The staircase at 1 kHz', type: 'line', xLabel: 'Presentation', yLabel: 'Level (dB HL)', yInvert: true,
          series: [
            { name: 'Level presented', points: trace.trials.map((t, i) => [i + 1, t.level]), kind: 'step', color: 0 },
            { name: 'Heard', points: trace.trials.map((t, i) => [i + 1, t.level] as [number, number]).filter((_, i) => trace.trials[i].heard), kind: 'dots', color: 1, marker: 'dot' },
            { name: 'True threshold', points: [[1, at(ear.ac, 1000)], [Math.max(trace.trials.length, 2), at(ear.ac, 1000)]], dashed: true, color: 2 },
          ] },
      ],
      tables: [{ title: `Reliability over ${runs} repeat tests per frequency`, columns: ['Hz', 'True', 'This test', 'Bias', 'SD', '±5 dB', 'Tones'], rows }],
      steps: [
        'Start at 40 dB HL. If heard, go down 10 dB; if not, go up 5 dB.',
        'Every presentation reached by going up is an “ascending” one; threshold is the lowest level heard on at least 2 ascending presentations (≥ 50%).',
        `The simulated listener says “heard” with probability γ + (1−γ−λ)/(1+e^(−(L−T)/s)), γ = ${fa}, λ = 0.01, s = ${slope} dB.`,
        `At 1 kHz this run took ${trace.trials.length} tones: ${trace.reason}`,
        `Repeating ${runs}× per frequency with fresh random responses gives the bias and spread in the table.`,
      ],
      method: 'The procedure is written once as a pure function (state, response) → state. The same function drives the simulated listener here and the live test in your browser, so what you measure is what was analysed.',
      formula: 'L_next = L − 10 if heard, L + 5 if not;  T̂ = min{L : #heard_asc(L) ≥ 2 and ≥ 50%}',
      limits: [
        'The live test plays tones through your speakers or headphones without calibration: its numbers are relative, not dB HL. It is a demonstration, not a diagnosis.',
        'Real listeners also fatigue, learn and guess the rhythm; the simulation has none of that.',
      ],
      next: [
        { tool: 'classify', label: 'Read this measured audiogram', values: { aud: measuredText } },
        { tool: 'agenorms', label: 'Compare it with people your age', values: { aud: measuredText } },
      ],
      data: { measured: measuredText },
    };
  },
};
