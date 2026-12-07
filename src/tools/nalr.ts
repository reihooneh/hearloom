import { Tool, parseAudiogram } from '../core/schema';
import { nalR, pogo, pta4, at, NALR_K } from '../core/hearing';
import { audiogramChart, audiogramParam, earParam, fmt, pickEar, presetAudiograms } from './common';

export const nalr: Tool = {
  id: 'nalr',
  title: 'Hearing-aid gain prescription',
  category: 'fit',
  icon: '⊕',
  problem: 'How much amplification should a hearing aid give at each pitch for this audiogram?',
  technique: 'NAL-R prescription (equalises loudness across speech bands) compared with the half-gain rule and POGO, with the aided thresholds it implies.',
  keywords: ['hearing aid', 'NAL-R', 'prescription', 'gain', 'fitting', 'POGO', 'half gain', 'insertion gain'],
  params: [audiogramParam(), earParam('R')],
  presets: presetAudiograms(['presby', 'noise', 'cookie', 'severe']),
  references: [
    'Byrne, D. & Dillon, H. (1986). The National Acoustic Laboratories’ (NAL) new procedure for selecting the gain and frequency response of a hearing aid. Ear Hear 7:257–265.',
    'McCandless, G. A. & Lyregaard, P. E. (1983). Prescription of gain/output (POGO) for hearing aids. Hearing Instruments 34:16–21.',
    'Dillon, H. (2012). Hearing Aids (2nd ed.), ch. 10. Boomerang Press.',
  ],
  run(v) {
    const a = parseAudiogram(v.aud as string);
    const { ear, name } = pickEar(a, v.ear as string, pta4);
    const n = nalR(ear.ac);
    const p = pogo(ear.ac);
    const X = 0.05 * (at(ear.ac, 500) + at(ear.ac, 1000) + at(ear.ac, 2000));
    const aided = new Map(n.map((x) => [x.f, Math.max(-10, Math.round(x.hl - x.gain))]));
    const g1k = n.find((x) => x.f === 1000)!.gain;
    const severe = n.some((x) => x.f === 2000 && x.hl > 95);
    const lab = (f: number) => (f >= 1000 ? `${f / 1000}k` : `${f}`);
    const fs = n.map((x) => x.f);
    return {
      headline: `NAL-R asks for ${fmt(Math.min(...n.map((x) => x.gain)), 0)}–${fmt(Math.max(...n.map((x) => x.gain)), 0)} dB of gain for the ${name} ear, ${fmt(g1k, 0)} dB at 1 kHz — less in the bass than the half-gain rule, so the aid does not boom.`,
      stats: [
        { label: 'Gain at 1 kHz', value: fmt(g1k, 1), unit: 'dB' },
        { label: 'Gain at 4 kHz', value: fmt(n.find((x) => x.f === 4000)!.gain, 1), unit: 'dB' },
        { label: 'Slope 250→2k', value: fmt(n.find((x) => x.f === 2000)!.gain - n.find((x) => x.f === 250)!.gain, 1), unit: 'dB' },
        { label: 'X term', value: fmt(X, 1), unit: 'dB', note: '0.05·(H500+H1k+H2k)' },
      ],
      charts: [
        { title: 'Insertion gain targets', type: 'line', xLog: true, xLabel: 'Frequency (Hz)', yLabel: 'Gain (dB)', xTicks: fs, xTickLabels: fs.map(lab),
          series: [
            { name: 'NAL-R', points: n.map((x) => [x.f, x.gain]), color: 0, marker: 'dot' },
            { name: 'POGO', points: p.map((x) => [x.f, x.gain]), color: 1, dashed: true },
            { name: 'Half-gain rule', points: n.map((x) => [x.f, x.hl / 2]), color: 4, dashed: true },
          ] },
        audiogramChart({ right: name === 'left' ? { ac: new Map(), bc: new Map() } : ear, left: name === 'left' ? ear : { ac: new Map(), bc: new Map() } }, 'Unaided (O/X) and aided (A) thresholds',
          [{ name: 'Aided (A)', points: [...aided.entries()].map(([f, d]) => [f, d]), color: 2, marker: 'dot', dashed: true }]),
      ],
      tables: [{ title: 'Prescription', columns: ['Hz', 'Threshold (dB HL)', 'k', 'NAL-R gain', 'POGO', 'Half gain', 'Aided threshold'],
        rows: n.map((x, i) => [x.f, fmt(x.hl, 0), NALR_K[x.f], fmt(x.gain), fmt(p[i].gain), fmt(x.hl / 2), fmt(aided.get(x.f) as number, 0)]) }],
      steps: [
        `X = 0.05 × (${fmt(at(ear.ac, 500), 0)} + ${fmt(at(ear.ac, 1000), 0)} + ${fmt(at(ear.ac, 2000), 0)}) = ${fmt(X, 2)} dB.`,
        'Insertion gain IG_f = X + 0.31·H_f + k_f, with k = −17 (250), −8 (500), +1 (1k), −1 (2k), −2 (3k–6k); negative gains set to 0.',
        ...n.filter((x) => [250, 1000, 4000].includes(x.f)).map((x) => `${x.f} Hz: ${fmt(X, 2)} + 0.31×${fmt(x.hl, 0)} + ${NALR_K[x.f]} = ${fmt(x.gain, 1)} dB.`),
        'POGO: H/2, minus 10 dB at 250 Hz and 5 dB at 500 Hz.',
        'Aided threshold ≈ unaided − gain (for soft sounds, before compression).',
      ],
      method: 'NAL-R aims to make every speech band equally loud at a comfortable level rather than to restore normal thresholds; it gives roughly a third of the loss as gain (the 0.31 slope) with a low-frequency cut, because extra bass mainly adds upward masking.',
      formula: 'IG_f = 0.05·(H₅₀₀ + H₁ₖ + H₂ₖ) + 0.31·H_f + k_f',
      limits: [
        severe ? 'Thresholds above 95 dB at 2 kHz need the NAL-RP extension (more gain); NAL-R under-prescribes here.' : 'Linear prescription for conversational speech; modern aids use non-linear NAL-NL2 (proprietary) for soft and loud sounds.',
        'Targets are real-ear insertion gains; an aid must be verified on the ear with probe-microphone measurements.',
      ],
      next: [
        { tool: 'wdrc', label: 'Design the compressor that delivers this gain', values: { aud: v.aud, ear: v.ear === 'L' ? 'L' : 'R' } },
        { tool: 'simulate', label: 'Listen unaided vs. aided', values: { aud: v.aud, aid: 'nalr' } },
        { tool: 'sii', label: 'Speech audibility with this aid', values: { aud: v.aud, aided: true } },
      ],
      data: { gains: n },
    };
  },
};
