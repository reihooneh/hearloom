import { Tool, parseAudiogram } from '../core/schema';
import { sii as computeSii, SII_F, speechSpectrum, SII_SPEECH_NORMAL, SII_OVERALL_NORMAL, at, pta4, nalR } from '../core/hearing';
import { interpLogF } from '../core/math';
import { audiogramParam, earParam, fmt, pickEar, presetAudiograms } from './common';

export function noiseSpectrum(kind: string, level: number): number[] {
  if (kind === 'quiet') return SII_F.map(() => -50);
  if (kind === 'speech') return SII_SPEECH_NORMAL.map((v) => v + level - SII_OVERALL_NORMAL);
  // pink: equal energy per octave; band level = L − 10·log10(6), spectrum level = band − 10·log10(0.7071·f)
  return SII_F.map((f) => level - 10 * Math.log10(6) - 10 * Math.log10(0.7071 * f));
}

export const sii: Tool = {
  id: 'sii',
  title: 'Speech audibility (SII)',
  category: 'understand',
  icon: '❝',
  problem: 'With this hearing, in this noise, how much of a conversation is actually audible, and would a hearing aid help?',
  technique: 'ANSI S3.5-1997 Speech Intelligibility Index, octave-band procedure: self-speech masking, upward spread of masking, internal noise from the audiogram, level distortion and band-importance weighting.',
  keywords: ['SII', 'speech intelligibility index', 'audibility', 'articulation index', 'noise', 'SNR', 'conversation', 'ANSI S3.5'],
  params: [
    audiogramParam(),
    earParam('better'),
    { key: 'speech', label: 'Speech level', kind: 'number', min: 30, max: 90, step: 1, def: 62, unit: 'dB SPL', help: 'Normal conversation at 1 m is about 62 dB; raised 68; loud 75.' },
    { key: 'noise', label: 'Background', kind: 'select', def: 'speech', options: [{ value: 'quiet', label: 'Quiet room' }, { value: 'speech', label: 'Babble (speech-shaped noise)' }, { value: 'pink', label: 'Broadband (pink) noise' }] },
    { key: 'nl', label: 'Background level', kind: 'number', min: 20, max: 100, step: 1, def: 60, unit: 'dB SPL' },
    { key: 'aided', label: 'Apply NAL-R hearing-aid gain', kind: 'toggle', def: false },
  ],
  presets: [
    { name: 'Sloping loss at a quiet dinner', values: { noise: 'quiet', speech: 62 } },
    { name: 'Same, busy restaurant', values: { noise: 'speech', nl: 66, speech: 66 } },
    { name: 'Same restaurant, with hearing aids', values: { noise: 'speech', nl: 66, speech: 66, aided: true } },
    ...presetAudiograms(['normal']).map((p) => ({ ...p, values: { ...p.values, noise: 'speech', nl: 62 } })),
  ],
  references: [
    'ANSI/ASA S3.5-1997 (R2017) Methods for Calculation of the Speech Intelligibility Index.',
    'Hornsby, B. W. Y. (2004). The Speech Intelligibility Index: what is it and what’s it good for? Hearing Journal 57(10):10–17.',
    'Byrne, D. & Dillon, H. (1986). The NAL new procedure for selecting the gain and frequency response of a hearing aid. Ear Hear 7:257–265.',
  ],
  run(v) {
    const a = parseAudiogram(v.aud as string);
    const { ear, name } = pickEar(a, v.ear as string, pta4);
    const T = SII_F.map((f) => at(ear.ac, f));
    const sp = speechSpectrum(v.speech as number);
    const nz = noiseSpectrum(v.noise as string, v.nl as number);
    const gains = v.aided ? (() => { const g = nalR(ear.ac); return SII_F.map((f) => interpLogF(g.map((x) => x.f), g.map((x) => x.gain), f)); })() : SII_F.map(() => 0);
    const r = computeSii({ speech: sp.map((s, i) => s + gains[i]), noise: nz.map((n, i) => (n > -50 ? n + gains[i] : n)), thresholdHL: T });
    const normal = computeSii({ speech: sp, noise: nz, thresholdHL: SII_F.map(() => 0) });
    const unaided = v.aided ? computeSii({ speech: sp, noise: nz, thresholdHL: T }) : r;
    const verdict = r.sii >= 0.75 ? { w: 'good: most speech cues audible', t: 'good' as const } : r.sii >= 0.45 ? { w: 'fair: effortful, context needed', t: 'warn' as const } : { w: 'poor: many speech sounds missing', t: 'bad' as const };
    const lab = (f: number) => (f >= 1000 ? `${f / 1000}k` : `${f}`);
    return {
      headline: `SII ${fmt(r.sii, 2)} for the ${name} ear (${verdict.w}); a normal ear in the same place scores ${fmt(normal.sii, 2)}.`,
      stats: [
        { label: 'SII', value: fmt(r.sii, 2), tone: verdict.t, note: verdict.w },
        { label: 'Normal hearing, same scene', value: fmt(normal.sii, 2) },
        ...(v.aided ? [{ label: 'Without the aid', value: fmt(unaided.sii, 2), note: `aid adds ${fmt(r.sii - unaided.sii, 2)}` }] : []),
        { label: 'Signal-to-noise', value: v.noise === 'quiet' ? 'quiet' : fmt((v.speech as number) - (v.nl as number), 0), unit: v.noise === 'quiet' ? '' : 'dB' },
      ],
      charts: [
        { title: 'Audible share of each band, weighted by its importance', type: 'bar', xLabel: 'Octave band (Hz)', yLabel: 'Contribution to SII (×100)', series: [],
          bars: r.bands.map((b) => ({ label: lab(b.f), value: 100 * b.contribution, color: b.A > 0.66 ? 1 : b.A > 0.33 ? 2 : 3 })) },
        { title: 'Speech vs. what masks it (spectrum levels)', type: 'line', xLog: true, xLabel: 'Frequency (Hz)', yLabel: 'dB SPL per Hz', xTicks: SII_F, xTickLabels: SII_F.map(lab),
          series: [
            { name: 'Speech', points: r.bands.map((b) => [b.f, b.E]), color: 0, marker: 'dot' },
            { name: 'Disturbance (noise or threshold)', points: r.bands.map((b) => [b.f, b.D]), color: 3, marker: 'dot' },
          ] },
      ],
      tables: [{ title: 'Band by band', columns: ['Hz', 'Speech E′', 'Noise N′', 'Disturbance D', 'Audibility K', 'Level dist. L', 'Importance I', 'I·A'],
        rows: r.bands.map((b) => [b.f, fmt(b.E), fmt(b.N), fmt(b.D), fmt(b.K, 2), fmt(b.L, 2), fmt(b.I, 4), fmt(b.contribution, 3)]) }],
      steps: [
        `Speech spectrum: the standard normal-effort spectrum shifted to ${v.speech} dB SPL overall${v.aided ? ', plus NAL-R insertion gain per band' : ''}.`,
        'Self-speech masking V = E′ − 24; masker B = max(N′, V).',
        'Upward spread: C = −80 + 0.6·(B + 10·log10 F − 6.353); Z_i = 10·log10[10^(N′_i/10) + Σ_{k<i} 10^((B_k + 3.32·C_k·log10(0.89·F_i/F_k))/10)].',
        'Internal noise from the audiogram: X = X′ + T (dB HL); disturbance D = max(Z, X).',
        'Audibility K = clamp((E′ − D + 15)/30, 0, 1); level distortion L = min(1, 1 − (E′ − U − 10)/160).',
        `SII = Σ I·L·K = ${fmt(r.sii, 3)}.`,
      ],
      method: 'Speech occupies a 30 dB range in each band; the SII counts how much of that range is above both the noise and the listener’s threshold, weighting bands by how much they matter for understanding (2 kHz matters most).',
      formula: 'SII = Σ_i I_i · L_i · clamp((E′_i − D_i + 15)/30, 0, 1)',
      limits: ['SII predicts audibility, not understanding: two people with the same SII can understand very differently, especially with cochlear distortion.', 'The octave procedure is the coarsest of the four in the standard.'],
      next: [
        ...(v.aided ? [] : [{ tool: 'sii', label: 'Recalculate with NAL-R hearing-aid gain', values: { ...v, aided: true } }]),
        { tool: 'nalr', label: 'See the gain prescription', values: { aud: v.aud } },
      ],
      data: { sii: r.sii },
    };
  },
};
