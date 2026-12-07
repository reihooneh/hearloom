import { Tool, parseAudiogram, EarData } from '../core/schema';
import { travellingWave, placeMm, greenwood, COCHLEA_LENGTH_MM, dampingForLoss } from '../core/cochlea';
import { at, pta4 } from '../core/hearing';
import { dbAmp } from '../core/math';
import { audiogramParam, earParam, fmt, pickEar } from './common';
import { SAMPLE_AUDIOGRAMS } from '../core/schema';

/** Damping profile along the cochlea from an audiogram: each place gets the loss at its characteristic frequency. */
export const dampingFromEar = (ear: EarData) => (mm: number): number => {
  const f = Math.min(12000, Math.max(125, greenwood(1 - mm / COCHLEA_LENGTH_MM)));
  return dampingForLoss(at(ear.ac, f));
};

export const cochlea: Tool = {
  id: 'cochlea',
  title: 'Cochlea explorer',
  category: 'fit',
  icon: '@',
  problem: 'Where along the cochlea does each pitch land, and what does damage to the outer hair cells do to that travelling wave?',
  technique: 'One-dimensional transmission-line model of the cochlea (fluid mass + basilar-membrane impedance) solved as a complex tridiagonal system by the Thomas algorithm, mapped with Greenwood’s place–frequency function.',
  keywords: ['cochlea', 'basilar membrane', 'travelling wave', 'Greenwood', 'hair cells', 'tonotopy', '3D', 'inner ear', 'physiology'],
  params: [
    { key: 'freq', label: 'Tone frequency', kind: 'number', min: 100, max: 16000, step: 10, def: 2000, unit: 'Hz' },
    audiogramParam(SAMPLE_AUDIOGRAMS.noise.text),
    earParam('R'),
  ],
  presets: [
    { name: '4 kHz through a noise notch', values: { freq: 4000, aud: SAMPLE_AUDIOGRAMS.noise.text } },
    { name: 'Low 250 Hz near the apex', values: { freq: 250, aud: SAMPLE_AUDIOGRAMS.presby.text } },
    { name: '8 kHz with age-related loss', values: { freq: 8000, aud: SAMPLE_AUDIOGRAMS.presby.text } },
  ],
  references: [
    'Greenwood, D. D. (1990). A cochlear frequency-position function for several species—29 years later. J Acoust Soc Am 87:2592–2605.',
    'Zweig, G., Lipes, R. & Pierce, J. R. (1976). The cochlear compromise. J Acoust Soc Am 59:975–982.',
    'Neely, S. T. (1981). Finite difference solution of a two-dimensional mathematical model of the cochlea. J Acoust Soc Am 69:1386–1393.',
    'Ruggero, M. A. et al. (1997). Basilar-membrane responses to tones at the base of the chinchilla cochlea. J Acoust Soc Am 101:2151–2163.',
  ],
  run(v) {
    const f = v.freq as number;
    const a = parseAudiogram(v.aud as string);
    const { ear, name } = pickEar(a, v.ear as string, pta4);
    const healthy = travellingWave(f);
    const damaged = travellingWave(f, { dampingAt: dampingFromEar(ear) });
    const gainLoss = dbAmp(healthy.peakVelocity / damaged.peakVelocity);
    const shift = healthy.peakMm - damaged.peakMm;
    const lossHere = at(ear.ac, Math.min(8000, Math.max(250, f)));
    const step = 4;
    const pts = (w: typeof healthy, rel: number) => {
      const out: [number, number][] = [];
      for (let i = 0; i < w.mm.length; i += step) out.push([w.mm[i], w.amp[i] * rel]);
      return out;
    };
    const rel = damaged.peakVelocity / healthy.peakVelocity;
    const map: [number, number][] = [];
    for (let mm = 0; mm <= 35; mm += 0.5) map.push([mm, Math.log10(greenwood(1 - mm / 35))]);
    return {
      headline: `${fmt(f, 0)} Hz peaks ${fmt(healthy.peakMm, 1)} mm from the base (Greenwood place ${fmt(placeMm(f), 1)} mm); with this ${name} ear the peak is ${fmt(gainLoss, 0)} dB smaller and ${fmt(shift, 1)} mm towards the base.`,
      stats: [
        { label: 'Best place', value: fmt(placeMm(f), 1), unit: 'mm from base' },
        { label: 'Model peak (healthy)', value: fmt(healthy.peakMm, 1), unit: 'mm' },
        { label: 'Peak lost to damage', value: fmt(gainLoss, 1), unit: 'dB', tone: gainLoss > 20 ? 'bad' : gainLoss > 6 ? 'warn' : 'good', note: `threshold here ${fmt(lossHere, 0)} dB HL` },
        { label: 'Phase at the peak', value: fmt(healthy.phase[Math.round((healthy.peakMm / COCHLEA_LENGTH_MM) * (healthy.mm.length - 1))], 1), unit: 'cycles' },
      ],
      charts: [
        { title: 'Travelling-wave envelope along the basilar membrane', type: 'line', yDomain: [0, 1.05], xDomain: [0, 35], xLabel: 'Distance from the base (mm)', yLabel: 'Velocity (healthy peak = 1)', series: [
          { name: 'Healthy', points: pts(healthy, 1), color: 0 },
          { name: `With this ${name} ear`, points: pts(damaged, rel), color: 3 },
          { name: 'Greenwood place', points: [[placeMm(f), 0], [placeMm(f), 1]], dashed: true, color: 2 },
        ] },
        { title: 'Greenwood map: the frequency each place is tuned to', type: 'line', xLabel: 'Distance from the base (mm)', yLabel: 'log10 frequency (Hz)', series: [{ name: 'log10 f(x)', points: map, color: 1 }] },
      ],
      tables: [{ title: 'Places of audiometric frequencies', columns: ['Hz', 'mm from base', 'Threshold (dB HL)', 'Model damping ζ'],
        rows: [250, 500, 1000, 2000, 4000, 8000].map((q) => [q, fmt(placeMm(q), 1), fmt(at(ear.ac, q), 0), fmt(dampingForLoss(at(ear.ac, q)), 3)]) }],
      steps: [
        'Greenwood: f(x) = 165.4·(10^(2.1x) − 0.88), x = fraction of length from the apex (35 mm cochlea).',
        'Membrane impedance Z(x) = R(x) + iωM + K(x)/(iω), stiffness K = M·(2π·f(x))² so each place resonates at its own frequency.',
        'Fluid: P″(x) = 2ρiω/(H·Z(x))·P(x), with P = 1 at the stapes and 0 at the helicotrema (600 points).',
        'Discretised to a complex tridiagonal system and solved by the Thomas algorithm in O(n); membrane velocity V = P/Z.',
        `Hair-cell damage: the cochlear amplifier normally keeps damping at ζ = 0.02. Loss of T dB at a place raises ζ to 0.02·10^(T/35) (capped at 0.6), which lowers and broadens the peak and shifts it basally — as measured in damaged cochleae.`,
      ],
      method: 'The wave travels from the stiff base towards the floppy apex, slowing and growing until it reaches the place whose resonance matches the tone, then dies within a millimetre or two. That is the cochlea’s frequency analyser.',
      formula: 'd²P/dx² = (2ρ·iω / (H·Z(x)))·P,   Z = R + iωM + K/(iω)',
      limits: ['A passive 1D model with the amplifier represented as low damping; real cochlear mechanics are 3D and nonlinear.', 'Mapping hearing loss to damping is a teaching approximation, not a fit to data.'],
      next: [{ tool: 'classify', label: 'Read this audiogram', values: { aud: v.aud } }],
      data: { healthy: healthy.peakMm, gainLoss },
    };
  },
};
