import { Tool } from '../core/schema';
import { butterBandpass, filterCascade, meanSquare, bandCentres, bandEdges, welch, aWeightDb } from '../core/dsp';
import { splOf, dbSum, db } from '../core/math';
import { fmt } from './common';
import { SCENE_OPTIONS, calParam, secondsParam, getSound } from './slm';

export interface BandLevel { nominal: number; exact: number; level: number; fftLevel: number }

/** Band levels by an IEC 61260-style filter bank (3rd-order Butterworth per band). */
export function bandLevels(x: Float64Array, fs: number, fraction: 1 | 3): BandLevel[] {
  const fmax = Math.min(fraction === 1 ? 8000 : 10000, fs / 2.4);
  const centres = bandCentres(fraction, fraction === 1 ? 63 : 50, fmax);
  const { f, p } = welch(x, fs, 8192);
  return centres.map(({ nominal, exact }) => {
    const [lo, hi] = bandEdges(exact, fraction);
    const y = filterCascade(butterBandpass(3, lo, hi, fs), x);
    const settle = Math.min(Math.round(fs * 0.1), Math.floor(y.length / 4));
    const level = splOf(Math.sqrt(meanSquare(y, settle)));
    let e = 0;
    for (let k = 0; k < f.length; k++) if (f[k] >= lo && f[k] < hi) e += p[k];
    return { nominal, exact, level, fftLevel: db(e / 4e-10) };
  });
}

export const octave: Tool = {
  id: 'octave',
  title: 'Octave-band analyser',
  category: 'measure',
  icon: '▥',
  problem: 'Which pitches carry the noise? Needed to choose ear protection and to fix noise at its source.',
  technique: 'Bank of Butterworth band-pass filters designed from the analogue prototype by the pre-warped bilinear transform, cross-checked against a Welch FFT spectrum.',
  keywords: ['spectrum', 'octave', 'third octave', 'frequency', 'filter bank', 'band', 'IEC 61260'],
  acceptsWav: true,
  params: [
    { key: 'scene', label: 'Sound', kind: 'select', def: 'mower', options: SCENE_OPTIONS },
    secondsParam,
    { key: 'frac', label: 'Bandwidth', kind: 'select', def: '1', options: [{ value: '1', label: 'Octave (1/1)' }, { value: '3', label: 'Third-octave (1/3)' }] },
    calParam,
  ],
  presets: [
    { name: 'Lawnmower, octaves', values: { scene: 'mower', frac: '1' } },
    { name: 'Cafe, third-octaves', values: { scene: 'cafe', frac: '3' } },
    { name: 'Pink noise (should be flat per octave)', values: { scene: 'pink', frac: '1' } },
  ],
  references: [
    'IEC 61260-1:2014 Electroacoustics – Octave-band and fractional-octave-band filters.',
    'Oppenheim & Schafer, Discrete-Time Signal Processing (3rd ed.), §7.1 bilinear transformation.',
  ],
  run(v, ctx) {
    const { fs, x, source } = getSound(v, ctx);
    const frac = (v.frac === '3' ? 3 : 1) as 1 | 3;
    const bands = bandLevels(x, fs, frac);
    const total = splOf(Math.sqrt(meanSquare(x)));
    const sumBands = dbSum(bands.map((b) => b.level));
    const aw = dbSum(bands.map((b) => b.level + aWeightDb(b.exact)));
    const loudest = bands.reduce((m, b) => (b.level > m.level ? b : m), bands[0]);
    const maxDiff = Math.max(...bands.map((b) => Math.abs(b.level - b.fftLevel)));
    const label = (n: number) => (n >= 1000 ? `${n / 1000}k` : `${n}`);
    const octaveText = frac === 1
      ? [63, 125, 250, 500, 1000, 2000, 4000, 8000].map((f) => { const b = bands.find((q) => q.nominal === f); return `${f}:${fmt(b ? b.level : 0, 0)}`; }).join(' ')
      : '';
    return {
      headline: `Loudest band ${label(loudest.nominal)} Hz at ${fmt(loudest.level)} dB; the bands add up to ${fmt(sumBands)} dB (signal ${fmt(total)} dB).`,
      stats: [
        { label: 'Overall (Z)', value: fmt(total), unit: 'dB' },
        { label: 'A-weighted from bands', value: fmt(aw), unit: 'dBA' },
        { label: 'Loudest band', value: label(loudest.nominal), unit: 'Hz' },
        { label: 'Filter vs FFT', value: `±${fmt(maxDiff)}`, unit: 'dB', tone: maxDiff < 1.5 ? 'good' : 'warn', note: 'largest band disagreement' },
      ],
      charts: [{
        title: `${frac === 1 ? 'Octave' : 'Third-octave'} band levels`,
        type: 'bar',
        xLabel: 'Band centre (Hz)',
        yLabel: 'Band level (dB SPL)',
        series: [],
        bars: bands.map((b) => ({ label: label(b.nominal), value: b.level, color: b === loudest ? 2 : 0 })),
      }],
      tables: [{ title: 'Bands', columns: ['Centre (Hz)', 'Exact (Hz)', 'Filter bank (dB)', 'FFT (dB)', 'A-weighted (dBA)'],
        rows: bands.map((b) => [b.nominal, fmt(b.exact, 1), fmt(b.level), fmt(b.fftLevel), fmt(b.level + aWeightDb(b.exact))]) }],
      steps: [
        `Centre frequencies f_m = 1000·10^(0.3·x/${frac}) (base-10 system); edges f_m·10^(±0.15/${frac}).`,
        'For each band: 3rd-order analogue Butterworth low-pass poles → low-pass-to-band-pass transform s → (s² + ω0²)/(B·s) → bilinear transform with both edges pre-warped, giving three biquads with gain 1 at the centre.',
        `Filter ${source} through each band, drop the first 0.1 s of ringing, band level = 10·log10(mean(y²)/p0²).`,
        `Cross-check: a Welch power spectrum (8192-point Hann frames, 50% overlap) summed between the same edges. Largest disagreement ${fmt(maxDiff)} dB.`,
        `A-weighted total from bands: 10·log10 Σ 10^((L_b + A(f_b))/10) = ${fmt(aw)} dBA.`,
      ],
      method: 'Real band filters (as in a hardware analyser) rather than FFT bins, because filters have the band-edge roll-off that standards define and they work on streams. The FFT sum is kept as an independent check.',
      formula: 'H(s) = Π_k (B·s) / (s² − p_k·B·s + ω0²),  s = 2fs·(1 − z⁻¹)/(1 + z⁻¹)',
      limits: [
        'Bands below 63 Hz need longer recordings to settle; very short clips make low bands noisy.',
        'A-weighted level from octave bands is an approximation of the broadband value (usually within 0.5 dB).',
      ],
      next: frac === 1 ? [{ tool: 'protector', label: 'Check which ear protection fits this noise', values: { bands: octaveText } }] : [],
      data: { bands },
    };
  },
};
