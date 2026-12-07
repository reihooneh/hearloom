import { Tool, parseAudiogram, EarData } from '../core/schema';
import { at, hlToSpl, pta4 } from '../core/hearing';
import { stftProcess, welch } from '../core/dsp';
import { scene, forPlayback } from '../core/signals';
import { db, fromDbAmp, splOf, interpLogF } from '../core/math';
import { peakAbs } from '../core/math';
import { audiogramParam, earParam, fmt, pickEar, presetAudiograms } from './common';
import { designChannels, runWdrc, WDRC_FS } from './wdrc';
import { nalR } from '../core/hearing';

const BANDS = [250, 500, 1000, 2000, 4000, 8000];
const hz = (f: number) => (f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`);

/**
 * Hearing-loss simulation for a normal listener: per STFT frame and octave
 * band, map the band level so the impaired threshold lands on the normal
 * threshold while 100 dB SPL stays at 100 dB SPL (loudness recruitment),
 * optionally smearing the spectrum to mimic broadened auditory filters.
 */
export function simulateLoss(x: Float64Array, fs: number, ear: EarData, smear: boolean): { y: Float64Array; gains: number[][] } {
  const N = 1024;
  const binF = (k: number) => (k * fs) / N;
  const bandOf: number[] = [];
  for (let k = 0; k <= N / 2; k++) {
    const f = Math.max(binF(k), 1);
    let bi = Math.round(Math.log2(f / 250));
    bi = Math.max(0, Math.min(BANDS.length - 1, bi));
    bandOf.push(bi);
  }
  const Tspl = BANDS.map((f) => hlToSpl(f, at(ear.ac, f)));
  const Nspl = BANDS.map((f) => hlToSpl(f, 0));
  const loss = BANDS.map((f) => Math.max(0, at(ear.ac, f)));
  const gains: number[][] = [];
  const pw = new Float64Array(N / 2 + 1);
  const y = stftProcess(x, N, (re, im) => {
    const e = new Float64Array(BANDS.length);
    for (let k = 1; k <= N / 2; k++) e[bandOf[k]] += re[k] * re[k] + im[k] * im[k];
    const g = BANDS.map((_, b) => {
      const L = splOf(Math.sqrt((4 * e[b]) / (N * N)) + 1e-12);
      const T = Tspl[b], Nn = Nspl[b];
      const Lout = L >= 100 ? L : 100 - ((100 - L) * (100 - Nn)) / Math.max(1, 100 - T);
      return Math.max(-80, Math.min(0, Lout - L));
    });
    gains.push(g);
    if (smear) {
      // broaden: power spread over neighbouring bins, width grows with the local loss
      for (let k = 0; k <= N / 2; k++) pw[k] = re[k] * re[k] + im[k] * im[k];
      for (let k = 1; k < N / 2; k++) {
        const width = 1 + Math.round((loss[bandOf[k]] / 60) * 4 * (k / (N / 2)) * 8);
        let s = 0, c = 0;
        for (let j = Math.max(1, k - width); j <= Math.min(N / 2 - 1, k + width); j++) { s += pw[j]; c++; }
        const target = s / c;
        const cur = pw[k] || 1e-30;
        const r = Math.sqrt(target / cur);
        re[k] *= r; im[k] *= r;
      }
    }
    for (let k = 0; k <= N / 2; k++) {
      // smooth interpolation of band gains across log-frequency
      const gk = fromDbAmp(interpLogF(BANDS, g, Math.max(binF(k), 1)));
      re[k] *= gk; im[k] *= gk;
    }
  });
  return { y, gains };
}

export const simulate: Tool = {
  id: 'simulate',
  title: 'Hearing-loss simulator',
  category: 'fit',
  icon: '◐',
  problem: 'What does the world sound like with this hearing loss, with and without a hearing aid? Lets family, teachers and designers hear it.',
  technique: 'STFT processing (1024-point, √Hann, overlap-add): per-frame band levels mapped through a recruitment curve, optional spectral smearing, chained after the NAL-R or WDRC hearing aid.',
  keywords: ['simulation', 'listen', 'empathy', 'recruitment', 'smearing', 'aided', 'STFT', 'what does hearing loss sound like'],
  params: [
    audiogramParam(),
    earParam('better'),
    { key: 'scene', label: 'Sound', kind: 'select', def: 'cafe', options: [{ value: 'speech', label: 'Conversation (synthetic speech)' }, { value: 'cafe', label: 'Busy cafe' }, { value: 'concert', label: 'Concert' }] },
    { key: 'aid', label: 'Hearing aid', kind: 'select', def: 'none', options: [{ value: 'none', label: 'None' }, { value: 'nalr', label: 'Linear NAL-R' }, { value: 'wdrc', label: 'NAL-R + WDRC compression' }] },
    { key: 'smear', label: 'Simulate blurred pitch resolution (smearing)', kind: 'toggle', def: true },
  ],
  presets: [
    ...presetAudiograms(['presby', 'cookie', 'severe']),
    { name: 'Sloping loss, with compression aid', values: { aid: 'wdrc' } },
  ],
  references: [
    'Moore, B. C. J. & Glasberg, B. R. (1993). Simulation of the effects of loudness recruitment and threshold elevation on the intelligibility of speech in quiet and in a background of speech. J Acoust Soc Am 94:2050–2062.',
    'Baer, T. & Moore, B. C. J. (1993). Effects of spectral smearing on the intelligibility of sentences in noise. J Acoust Soc Am 94:1229–1241.',
  ],
  run(v) {
    const a = parseAudiogram(v.aud as string);
    const { ear, name } = pickEar(a, v.ear as string, pta4);
    const fs = WDRC_FS;
    const x = scene(v.scene as 'speech' | 'cafe' | 'concert', 4, fs, 11);
    let aided = x;
    if (v.aid === 'wdrc') aided = runWdrc(x, fs, designChannels(ear, 45, 110), 5, 100).y;
    else if (v.aid === 'nalr') {
      const g = nalR(ear.ac);
      aided = stftProcess(x, 1024, (re, im) => {
        for (let k = 0; k <= 512; k++) {
          const f = Math.max((k * fs) / 1024, 1);
          const gk = fromDbAmp(interpLogF(g.map((q) => q.f), g.map((q) => q.gain), f));
          re[k] *= gk; im[k] *= gk;
        }
      });
    }
    const { y, gains } = simulateLoss(aided, fs, ear, v.smear as boolean);
    const avgG = BANDS.map((_, b) => gains.reduce((s, g) => s + g[b], 0) / gains.length);
    const A = welch(x, fs, 2048), B = welch(y, fs, 2048);
    const spec = (p: { f: Float64Array; p: Float64Array }) => {
      const pts: [number, number][] = [];
      for (let k = 2; k < p.f.length; k += 3) if (p.f[k] >= 100 && p.f[k] <= 11000) pts.push([p.f[k], db(p.p[k] / 4e-10)]);
      return pts;
    };
    const lostDb = splOf(Math.sqrt(x.reduce((s, q) => s + q * q, 0) / x.length)) - splOf(Math.sqrt(y.reduce((s, q) => s + q * q, 0) / y.length));
    const ref = peakAbs(x);
    const lab = (f: number) => (f >= 1000 ? `${f / 1000}k` : `${f}`);
    const aidName = v.aid === 'none' ? 'no hearing aid' : v.aid === 'nalr' ? 'a linear NAL-R aid' : 'a compression aid';
    return {
      headline: `Through the ${name} ear with ${aidName}, the ${hz(BANDS[avgG.indexOf(Math.min(...avgG))])} band loses most (${fmt(-Math.min(...avgG), 0)} dB on average); overall ${fmt(lostDb, 0)} dB quieter.`,
      stats: [
        ...BANDS.filter((_, i) => i % 2 === 1).map((f) => ({ label: `${hz(f)} loss`, value: fmt(-avgG[BANDS.indexOf(f)], 0), unit: 'dB', tone: (-avgG[BANDS.indexOf(f)] > 30 ? 'bad' : -avgG[BANDS.indexOf(f)] > 12 ? 'warn' : 'good') as 'bad' | 'warn' | 'good' })),
        { label: 'Overall loss', value: fmt(lostDb, 0), unit: 'dB' },
      ],
      charts: [{ title: 'Long-term spectrum: what a normal ear gets vs. this ear', type: 'line', xLog: true, xLabel: 'Frequency (Hz)', yLabel: 'Level per bin (dB SPL)',
        xTicks: [125, 250, 500, 1000, 2000, 4000, 8000], xTickLabels: ['125', '250', '500', '1k', '2k', '4k', '8k'],
        series: [{ name: 'Original sound', points: spec(A), color: 1 }, { name: `Heard (${aidName})`, points: spec(B), color: 0 }] }],
      tables: [{ title: 'Average gain applied by the simulation (dB)', columns: BANDS.map(lab), rows: [avgG.map((g) => fmt(g, 1))] }],
      steps: [
        v.aid === 'none' ? 'No hearing aid: the sound goes straight to the simulated ear.' : `Hearing aid first: ${v.aid === 'nalr' ? 'NAL-R insertion gain applied as a zero-phase STFT filter' : 'the six-channel WDRC from the compressor designer'}.`,
        'STFT: 1024-sample frames (43 ms), √Hann windows, 50% overlap-add.',
        'Per frame and octave band: level L in dB SPL from the band power. Thresholds converted to SPL with earphone reference levels (ISO 389-1).',
        'Recruitment map: L_out = 100 − (100 − L)·(100 − N)/(100 − T): the impaired threshold T maps onto the normal threshold N, 100 dB stays at 100 dB. Soft sounds fade away, loud ones stay loud.',
        v.smear ? 'Smearing: each bin’s power replaced by a local average whose width grows with the loss and with frequency (broadened auditory filters blur pitch and formants).' : 'No smearing.',
      ],
      method: 'Simulating threshold elevation alone (a volume knob per band) makes loss sound too gentle. Adding loudness recruitment and spectral smearing reproduces why people with hearing loss say “I can hear you but I can’t understand you.”',
      formula: 'L_out = 100 − (100 − L)·(100 − N_f)/(100 − T_f),  for L < 100 dB SPL',
      limits: ['Plays through your own speakers at an unknown level: set a comfortable volume with the original first. It shows the effects, not exact levels.', 'Real impairments also affect timing (temporal fine structure), which is not simulated.'],
      audio: [
        { label: 'Original', fs, samples: forPlayback(x, 0.8, ref) },
        { label: `Through this hearing (${aidName})`, fs, samples: forPlayback(y, 0.8, ref) },
      ],
      next: v.aid === 'none' ? [{ tool: 'simulate', label: 'Now add a compression hearing aid', values: { ...v, aid: 'wdrc' } }] : [{ tool: 'sii', label: 'Score speech audibility with the aid', values: { aud: v.aud, aided: true } }],
      data: { avgG },
    };
  },
};
