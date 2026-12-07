import { Tool, Values, Ctx, NumberParam } from '../core/schema';
import { applyZeroPhase, weightDb, timeWeighted, meanSquare, Weighting } from '../core/dsp';
import { scene, SCENES, SceneId } from '../core/signals';
import { splOf, fromDbAmp, quantile, pascalOf, dbAmp } from '../core/math';
import { fmt } from './common';

export const SCENE_OPTIONS = (Object.keys(SCENES) as SceneId[]).map((k) => ({ value: k, label: SCENES[k].label }));
export const calParam: NumberParam = { key: 'cal', label: 'Calibration: a full-scale sine reads', kind: 'number', min: 60, max: 140, step: 0.1, def: 110, unit: 'dB SPL', help: 'Only used for an uploaded WAV. Measure a 94 dB calibrator once to find it.' };
export const secondsParam: NumberParam = { key: 'sec', label: 'Length of synthetic scene', kind: 'number', min: 1, max: 20, step: 1, def: 6, unit: 's' };

export const SLM_FS = 32000;

/** The recording as pascals at its own sample rate: an upload (scaled by calibration) or a synthetic scene. */
export function getSound(v: Values, ctx?: Ctx): { fs: number; x: Float64Array; source: string } {
  if (ctx?.upload) {
    const k = pascalOf(v.cal as number) * Math.SQRT2;
    return { fs: ctx.upload.fs, x: ctx.upload.samples.map((s) => s * k), source: `uploaded “${ctx.upload.name}”` };
  }
  const id = v.scene as SceneId;
  return { fs: SLM_FS, x: scene(id, v.sec as number, SLM_FS, 7), source: SCENES[id].label.toLowerCase() };
}

export const slm: Tool = {
  id: 'slm',
  title: 'Sound level meter',
  category: 'measure',
  icon: '◉',
  problem: 'How loud is it really? Turn a recording into the numbers a Class 1 meter would show.',
  technique: 'IEC 61672 A/C/Z weighting applied exactly in the frequency domain, exponential Fast/Slow time weighting, percentile levels.',
  keywords: ['decibel', 'dBA', 'LAeq', 'meter', 'loudness', 'noise', 'microphone', 'wav', 'peak'],
  acceptsWav: true,
  params: [
    { key: 'scene', label: 'Sound', kind: 'select', def: 'cafe', options: SCENE_OPTIONS },
    secondsParam,
    { key: 'w', label: 'Frequency weighting', kind: 'select', def: 'A', options: [{ value: 'A', label: 'A (hearing risk)' }, { value: 'C', label: 'C (peaks, bass)' }, { value: 'Z', label: 'Z (flat)' }] },
    { key: 'tw', label: 'Time weighting', kind: 'select', def: 'F', options: [{ value: 'F', label: 'Fast (125 ms)' }, { value: 'S', label: 'Slow (1 s)' }] },
    calParam,
  ],
  presets: [
    { name: 'Busy cafe', values: { scene: 'cafe', w: 'A', tw: 'F' } },
    { name: 'Lawnmower', values: { scene: 'mower', w: 'A', tw: 'S' } },
    { name: 'Concert bass (C-weighted)', values: { scene: 'concert', w: 'C', tw: 'F' } },
    { name: 'Calibrator check (94 dB)', values: { scene: 'tone1k', w: 'Z', tw: 'S', sec: 2 } },
  ],
  references: [
    'IEC 61672-1:2013 Electroacoustics – Sound level meters – Part 1: Specifications.',
    'ISO 1996-1:2016 Acoustics – Description, measurement and assessment of environmental noise.',
  ],
  run(v, ctx) {
    const { fs, x, source } = getSound(v, ctx);
    const w = v.w as Weighting;
    const tau = v.tw === 'S' ? 1 : 0.125;
    const weighted = w === 'Z' ? x : applyZeroPhase(x, fs, (f) => (f < 10 ? 0 : fromDbAmp(weightDb(w, f))));
    const leq = splOf(Math.sqrt(meanSquare(weighted)));
    const hop = Math.round(fs * 0.05);
    const tws = timeWeighted(weighted, fs, tau, hop);
    const skip = Math.ceil((tau * 3) / 0.05); // let the detector settle
    const lv = Array.from(tws.slice(Math.min(skip, tws.length - 1))).map((ms) => splOf(Math.sqrt(ms)));
    const lmax = Math.max(...lv), lmin = Math.min(...lv);
    const l10 = quantile(lv, 0.9), l90 = quantile(lv, 0.1);
    const cw = applyZeroPhase(x, fs, (f) => (f < 10 ? 0 : fromDbAmp(weightDb('C', f))));
    let pk = 0;
    for (const s of cw) pk = Math.max(pk, Math.abs(s));
    const lcpeak = dbAmp(pk / 20e-6);
    const name = `L${w}${v.tw}`;
    const tone = leq >= 85 ? 'bad' : leq >= 70 ? 'warn' : 'good';
    return {
      headline: `${fmt(leq)} dB L${w}eq over ${fmt(x.length / fs, 1)} s of ${source}.`,
      stats: [
        { label: `L${w}eq`, value: fmt(leq), unit: 'dB', tone, note: 'energy average' },
        { label: `${name}max`, value: fmt(lmax), unit: 'dB' },
        { label: `${name}min`, value: fmt(lmin), unit: 'dB' },
        { label: 'L10 / L90', value: `${fmt(l10, 0)} / ${fmt(l90, 0)}`, unit: 'dB', note: 'loud events / background' },
        { label: 'LCpeak', value: fmt(lcpeak), unit: 'dB', tone: lcpeak >= 135 ? 'bad' : 'good', note: '135 dB is a common action limit' },
      ],
      charts: [{
        title: `${name} time history`,
        type: 'line',
        xLabel: 'Time (s)',
        yLabel: 'Level (dB)',
        series: [
          { name: name, points: lv.map((l, i) => [(i + skip) * 0.05, l]), color: 0 },
          { name: `L${w}eq`, points: [[skip * 0.05, leq], [(lv.length + skip) * 0.05, leq]], dashed: true, color: 2 },
        ],
      }],
      tables: [{ title: 'Readings', columns: ['Quantity', 'dB', 'Meaning'], rows: [
        [`L${w}eq`, fmt(leq), 'Steady level with the same energy'],
        [`${name}max`, fmt(lmax), 'Loudest moment through the detector'],
        ['L10', fmt(l10), 'Exceeded 10% of the time'],
        ['L90', fmt(l90), 'Exceeded 90% of the time (background)'],
        ['LCpeak', fmt(lcpeak), 'Highest instantaneous C-weighted pressure'],
      ] }],
      steps: [
        `Sound: ${source}, ${x.length.toLocaleString('en')} samples at ${fs / 1000} kHz, in pascals.`,
        `Weighting ${w}: one zero-padded FFT of the whole signal, each bin multiplied by the IEC 61672 ${w}-weighting gain, inverse FFT (zero phase, so peaks are not smeared).`,
        `Leq = 10·log10(mean(p²)/p0²) with p0 = 20 µPa → ${fmt(leq)} dB.`,
        `Time weighting: y[n] = a·y[n−1] + (1−a)·p²[n], a = exp(−1/(τ·fs)), τ = ${tau} s; sampled every 50 ms; first ${fmt(skip * 0.05, 2)} s dropped while the detector settles.`,
        `Percentiles from the ${lv.length} detector readings: L10 = ${fmt(l10)}, L90 = ${fmt(l90)} dB.`,
      ],
      method: 'Exact analytic weighting curves instead of an approximating IIR filter: a meter must stay within tolerance up to 16 kHz, and the bilinear transform warps the A-curve near Nyquist. Leq is the energy mean; the max/min use the exponential detector a real meter uses.',
      formula: 'R_A(f) = 12194²·f⁴ / [(f²+20.6²)·√((f²+107.7²)(f²+737.9²))·(f²+12194²)],  A(f) = 20·log10 R_A(f) + 2.00 dB',
      limits: [
        'An uploaded recording is only as accurate as its calibration; phone microphones roll off below 100 Hz and clip above about 110 dB.',
        'Synthetic scenes are generated at a known level, so they test the maths, not a microphone.',
        'Leq uses the whole clip; a short clip of a varying sound may not represent a work shift.',
      ],
      next: [
        { tool: 'octave', label: 'Split this sound into octave bands', values: { scene: v.scene, sec: v.sec, cal: v.cal } },
        { tool: 'dose', label: `Add ${fmt(leq, 0)} dB for 2 h to a day’s noise dose`, values: { log: `${source.slice(0, 30).replace(/[,\n]/g, ' ')}, ${fmt(leq, 0)}, 2h\nCommute, 75, 1h\nOffice, 60, 6h` } },
      ],
      data: { leq, lmax, lcpeak },
    };
  },
};
