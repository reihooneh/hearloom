import { Tool, parseAudiogram, EarData } from '../core/schema';
import { nalR, at, estimatedUcl, pta4 } from '../core/hearing';
import { butterBandpass, filterCascade } from '../core/dsp';
import { formantSpeech, tone, forPlayback } from '../core/signals';
import { interpLogF, clamp, splOf, fromDbAmp } from '../core/math';
import { peakAbs } from '../core/math';
import { audiogramParam, earParam, fmt, pickEar, presetAudiograms } from './common';

export const CH_F = [250, 500, 1000, 2000, 4000, 8000];
export const WDRC_FS = 24000;

export interface Channel { f: number; g65: number; cr: number; ct: number; glin: number; mpo: number }

/** Per-channel compressor settings: NAL-R gain at 65 dB, ratio from the residual dynamic range. */
export function designChannels(ear: EarData, ct: number, mpo: number): Channel[] {
  const n = nalR(ear.ac);
  return CH_F.map((f) => {
    const g65 = interpLogF(n.map((x) => x.f), n.map((x) => x.gain), f);
    const t = at(ear.ac, f);
    const cr = clamp((100 - 20) / Math.max(10, estimatedUcl(t) - t), 1, 3.5);
    const glin = g65 + (65 - ct) * (1 - 1 / cr);
    return { f, g65, cr, ct, glin, mpo };
  });
}
export function staticGain(c: Channel, inLevel: number): number {
  let g = inLevel <= c.ct ? c.glin : c.glin - (inLevel - c.ct) * (1 - 1 / c.cr);
  if (inLevel + g > c.mpo) g = c.mpo - inLevel;
  return g;
}

/** Multichannel WDRC: octave filter bank, attack/release power detector per channel, static curve. */
export function runWdrc(x: Float64Array, fs: number, ch: Channel[], attackMs: number, releaseMs: number, trackBand = 3, traceHz = 200): { y: Float64Array; trace: { t: number; inL: number; gain: number }[] } {
  const y = new Float64Array(x.length);
  const aA = Math.exp(-1 / ((attackMs / 1000) * fs));
  const aR = Math.exp(-1 / ((releaseMs / 1000) * fs));
  const trace: { t: number; inL: number; gain: number }[] = [];
  ch.forEach((c, bi) => {
    const lo = c.f / Math.SQRT2, hi = Math.min(c.f * Math.SQRT2, fs / 2.1);
    const band = filterCascade(butterBandpass(3, lo, hi, fs), x);
    let e = 4e-10;
    const step = Math.max(1, Math.round(fs / traceHz));
    for (let i = 0; i < band.length; i++) {
      const p2 = band[i] * band[i];
      e = p2 > e ? aA * e + (1 - aA) * p2 : aR * e + (1 - aR) * p2;
      const L = splOf(Math.sqrt(Math.max(e, 4e-12)));
      const g = staticGain(c, L);
      y[i] += band[i] * fromDbAmp(g);
      if (bi === trackBand && i % step === 0) trace.push({ t: i / fs, inL: L, gain: g });
    }
  });
  return { y, trace };
}

/** ANSI S3.22-style attack time: from a 55→90 dB step, time until gain settles within 3 dB of steady state. */
export function measureAttack(c: Channel, attackMs: number, releaseMs: number): { attack: number; overshoot: number } {
  const fs = WDRC_FS;
  const a = tone(c.f, 0.4, fs, 55, 1), b = tone(c.f, 0.4, fs, 90, 1);
  const x = new Float64Array(a.length + b.length);
  x.set(a); x.set(b, a.length);
  const { trace } = runWdrc(x, fs, [c], attackMs, releaseMs, 0, 4000);
  const after = trace.filter((p) => p.t >= 0.4);
  const steady = after[after.length - 1].gain;
  const settle = after.find((p) => Math.abs(p.gain - steady) <= 3);
  const overshoot = Math.max(...after.map((p) => p.gain)) - steady;
  return { attack: settle ? (settle.t - 0.4) * 1000 : NaN, overshoot };
}

export const wdrc: Tool = {
  id: 'wdrc',
  title: 'Compressor designer',
  category: 'fit',
  icon: '⧉',
  problem: 'Soft voices must become audible and loud ones must not hurt: what compression should each channel of a hearing aid use?',
  technique: 'Six-channel wide-dynamic-range compression: Butterworth octave filter bank, attack/release power detectors, static input–output curves fitted to the residual dynamic range, step-response attack measurement.',
  keywords: ['WDRC', 'compression', 'hearing aid', 'attack', 'release', 'knee', 'ratio', 'dynamic range', 'MPO', 'recruitment'],
  params: [
    audiogramParam(),
    earParam('R'),
    { key: 'ct', label: 'Compression knee', kind: 'number', min: 30, max: 70, step: 1, def: 45, unit: 'dB SPL' },
    { key: 'att', label: 'Attack time constant', kind: 'number', min: 1, max: 50, step: 1, def: 5, unit: 'ms' },
    { key: 'rel', label: 'Release time constant', kind: 'number', min: 20, max: 1000, step: 10, def: 100, unit: 'ms' },
    { key: 'mpo', label: 'Maximum output (MPO)', kind: 'number', min: 90, max: 130, step: 1, def: 110, unit: 'dB SPL' },
    { key: 'lvl', label: 'Test speech level', kind: 'number', min: 40, max: 85, step: 1, def: 55, unit: 'dB SPL' },
  ],
  presets: [
    { name: 'Fast “syllabic” compression', values: { att: 3, rel: 50 } },
    { name: 'Slow automatic volume control', values: { att: 20, rel: 800 } },
    ...presetAudiograms(['severe']),
  ],
  references: [
    'Dillon, H. (2012). Hearing Aids (2nd ed.), ch. 6 (compression) and ch. 10. Boomerang Press.',
    'ANSI S3.22-2014 Specification of Hearing Aid Characteristics (attack and release time measurement).',
    'Pascoe, D. P. (1988). Clinical measurements of the auditory dynamic range and their relation to formulas for hearing aid gain. In Jensen (ed.), Hearing Aid Fitting, 129–152.',
  ],
  run(v) {
    const a = parseAudiogram(v.aud as string);
    const { ear, name } = pickEar(a, v.ear as string, pta4);
    const ch = designChannels(ear, v.ct as number, v.mpo as number);
    const att = v.att as number, rel = v.rel as number;
    const sec = 3;
    const x = formantSpeech(sec, WDRC_FS, v.lvl as number, 21);
    const { y, trace } = runWdrc(x, WDRC_FS, ch, att, rel);
    const meas = measureAttack(ch[3], att, rel);
    const io: { name: string; points: [number, number][]; color: number }[] = [1, 3, 4].map((bi, k) => ({
      name: `${ch[bi].f >= 1000 ? ch[bi].f / 1000 + ' k' : ch[bi].f}Hz`,
      points: Array.from({ length: 61 }, (_, i) => { const L = 30 + i; return [L, L + staticGain(ch[bi], L)] as [number, number]; }),
      color: k,
    }));
    const ref = Math.max(peakAbs(y), peakAbs(x));
    const outL = splOf(Math.sqrt(y.reduce((s, q) => s + q * q, 0) / y.length));
    const inL = splOf(Math.sqrt(x.reduce((s, q) => s + q * q, 0) / x.length));
    return {
      headline: `Ratios ${ch.map((c) => fmt(c.cr, 1)).join(' / ')} across 250 Hz–8 kHz for the ${name} ear; ${v.lvl} dB speech comes out at ${fmt(outL, 0)} dB; measured attack ${fmt(meas.attack, 0)} ms.`,
      stats: [
        { label: 'Speech in → out', value: `${fmt(inL, 0)} → ${fmt(outL, 0)}`, unit: 'dB SPL' },
        { label: 'Max ratio', value: fmt(Math.max(...ch.map((c) => c.cr)), 1), unit: ':1', tone: Math.max(...ch.map((c) => c.cr)) > 3 ? 'warn' : 'good', note: 'above 3:1 starts to flatten speech' },
        { label: 'Attack (ANSI)', value: fmt(meas.attack, 0), unit: 'ms', note: `τ = ${att} ms` },
        { label: 'Overshoot', value: fmt(meas.overshoot, 1), unit: 'dB' },
      ],
      charts: [
        { title: 'Static input–output curves', type: 'line', xLabel: 'Input (dB SPL)', yLabel: 'Output (dB SPL)', series: [...io, { name: 'No gain', points: [[30, 30], [90, 90]], color: 4 }] },
        { title: '2 kHz channel: detected input level and gain over time', type: 'line', xLabel: 'Time (s)', yLabel: 'dB', series: [
          { name: 'Input level (dB SPL)', points: trace.map((p) => [p.t, p.inL]), color: 1 },
          { name: 'Gain (dB)', points: trace.map((p) => [p.t, p.gain]), color: 0 },
        ] },
      ],
      tables: [{ title: 'Channel settings', columns: ['Channel (Hz)', 'Threshold (dB HL)', 'NAL-R gain @65', 'Ratio', 'Gain below knee', 'MPO'],
        rows: ch.map((c) => [c.f, fmt(at(ear.ac, c.f), 0), fmt(c.g65), `${fmt(c.cr, 2)}:1`, fmt(c.glin), c.mpo]) }],
      steps: [
        'Split the sound into six octave channels with the same 3rd-order Butterworth filters as the octave analyser.',
        'Gain at 65 dB input = NAL-R target for the channel.',
        'Ratio CR = (normal range 20→100 dB) / (estimated discomfort − threshold), clamped to 1–3.5: the narrower the residual range, the more squeeze.',
        `Below the ${v.ct} dB knee the gain is fixed; above it, gain falls by (1 − 1/CR) dB per dB; output is capped at ${v.mpo} dB.`,
        `Detector: power follows rises with τ = ${att} ms and falls with τ = ${rel} ms; gain follows the detected level sample by sample.`,
        `Step test 55 → 90 dB at 2 kHz: gain settles within 3 dB after ${fmt(meas.attack, 0)} ms with ${fmt(meas.overshoot, 1)} dB of overshoot.`,
      ],
      method: 'A damaged cochlea loses its own compression (loudness recruitment): soft sounds vanish but loud sounds are as loud as ever. WDRC puts that compression back, channel by channel, so speech fits into what is left of the hearing range.',
      formula: 'G(L) = G_lin for L ≤ CT; G(L) = G_lin − (L − CT)(1 − 1/CR) above; out ≤ MPO',
      limits: ['Discomfort levels are estimated from thresholds (a rough population trend); measured loudness discomfort levels are better.', 'Channels are summed without phase correction, which colours the sound slightly at the crossovers.'],
      audio: [
        { label: `Speech at ${v.lvl} dB, no aid`, fs: WDRC_FS, samples: forPlayback(x, 0.8, ref) },
        { label: 'Through the compressor', fs: WDRC_FS, samples: forPlayback(y, 0.8, ref) },
      ],
      next: [{ tool: 'simulate', label: 'Hear this through the hearing loss', values: { aud: v.aud, aid: 'wdrc' } }],
      data: { channels: ch, attack: meas.attack },
    };
  },
};
