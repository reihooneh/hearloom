import { Tool } from '../core/schema';
import { pitchSimulate, pitchEstimate } from '../core/psycho';
import { stftProcess, welch } from '../core/dsp';
import { pinkNoise, scaleToSpl, forPlayback, formantSpeech } from '../core/signals';
import { fromDbAmp, db } from '../core/math';
import { peakAbs } from '../core/math';
import { fmt, seedParam } from './common';

/** Remove a band `widthOct` wide (in octaves) centred on f0, with raised-cosine shoulders. */
export function notchFilter(x: Float64Array, fs: number, f0: number, widthOct: number, depthDb: number): Float64Array {
  const frame = 2048;
  const half = widthOct / 2;
  const shoulder = 0.1;
  const floor = fromDbAmp(-depthDb);
  const gains = new Float64Array(frame / 2 + 1);
  for (let k = 0; k <= frame / 2; k++) {
    const f = (k * fs) / frame;
    if (f <= 0) { gains[k] = 1; continue; }
    const d = Math.abs(Math.log2(f / f0));
    if (d <= half) gains[k] = floor;
    else if (d < half + shoulder) {
      const t = (d - half) / shoulder;
      gains[k] = floor + (1 - floor) * (0.5 - 0.5 * Math.cos(Math.PI * t));
    } else gains[k] = 1;
  }
  return stftProcess(x, frame, (re, im) => {
    for (let k = 0; k <= frame / 2; k++) { re[k] *= gains[k]; im[k] *= gains[k]; }
  });
}

const FS = 32000;

export const tinnitus: Tool = {
  id: 'tinnitus',
  title: 'Tinnitus pitch match & notched sound',
  category: 'test',
  icon: '≋',
  problem: 'What pitch is my ringing, and can I make a listening sound with that pitch carved out (tailor-made notched therapy)?',
  technique: 'Two-alternative bracketing on a log-frequency axis with an octave-confusion check, then a zero-phase STFT notch filter one octave wide, verified on the Welch spectrum.',
  keywords: ['tinnitus', 'ringing', 'pitch matching', 'notched music', 'TMNMT', 'notch filter', 'sound therapy'],
  params: [
    { key: 'truth', label: 'Simulated tinnitus pitch', kind: 'number', min: 250, max: 12000, step: 10, def: 6000, unit: 'Hz', help: 'For the simulated patient. Use the live panel to match your own.' },
    { key: 'conf', label: 'Patient uncertainty', kind: 'number', min: 0, max: 1.5, step: 0.05, def: 0.3, unit: 'octaves' },
    { key: 'width', label: 'Notch width', kind: 'number', min: 0.25, max: 1.5, step: 0.05, def: 1, unit: 'octaves' },
    { key: 'depth', label: 'Notch depth', kind: 'number', min: 6, max: 60, step: 1, def: 40, unit: 'dB' },
    { key: 'src', label: 'Therapy sound', kind: 'select', def: 'pink', options: [{ value: 'pink', label: 'Pink noise' }, { value: 'speech', label: 'Speech-like sound' }] },
    seedParam,
  ],
  presets: [
    { name: 'High ring at 6 kHz', values: { truth: 6000, conf: 0.3 } },
    { name: 'Low hum at 500 Hz', values: { truth: 500, conf: 0.2 } },
    { name: 'Uncertain patient', values: { truth: 4000, conf: 1.0 } },
  ],
  references: [
    'Okamoto, H. et al. (2010). Listening to tailor-made notched music reduces tinnitus loudness and tinnitus-related auditory cortex activity. PNAS 107:1207–1210.',
    'Henry, J. A. et al. (2004). Comparison of manual and computer-automated procedures for tinnitus pitch-matching. J Rehabil Res Dev 41:121–138.',
  ],
  run(v) {
    const truth = v.truth as number;
    const s = pitchSimulate(truth, v.conf as number, v.seed as number);
    const est = pitchEstimate(s);
    const errOct = Math.log2(est / truth);
    const octaveConfusion = Math.abs(Math.abs(errOct) - 1) < 0.25;
    const sec = 4;
    const raw = v.src === 'speech' ? formantSpeech(sec, FS, 65, 3) : scaleToSpl(pinkNoise(sec * FS, FS, 5), 65);
    const notched = notchFilter(raw, FS, est, v.width as number, v.depth as number);
    const a = welch(raw, FS, 4096), b = welch(notched, FS, 4096);
    const bandDb = (p: { f: Float64Array; p: Float64Array }, lo: number, hi: number) => {
      let e = 0;
      for (let k = 0; k < p.f.length; k++) if (p.f[k] >= lo && p.f[k] < hi) e += p.p[k];
      return db(e);
    };
    const inner = (v.width as number) / 4;
    const atten = bandDb(a, est * 2 ** -inner, est * 2 ** inner) - bandDb(b, est * 2 ** -inner, est * 2 ** inner);
    const outside = Math.abs(bandDb(a, 100, est * 2 ** -1.2) - bandDb(b, 100, est * 2 ** -1.2));
    const spec = (p: { f: Float64Array; p: Float64Array }) => {
      const pts: [number, number][] = [];
      for (let k = 2; k < p.f.length; k += 4) if (p.f[k] >= 100 && p.f[k] <= 15000) pts.push([p.f[k], db(p.p[k] / 4e-10)]);
      return pts;
    };
    const ref = peakAbs(raw);
    return {
      headline: `Matched ${fmt(est, 0)} Hz (true ${fmt(truth, 0)} Hz, ${fmt(Math.abs(errOct) * 12, 1)} semitones off) in ${s.history.length} choices; the notch removes ${fmt(atten, 0)} dB there.`,
      stats: [
        { label: 'Matched pitch', value: fmt(est, 0), unit: 'Hz' },
        { label: 'Error', value: fmt(errOct * 12, 1), unit: 'semitones', tone: Math.abs(errOct) < 1 / 6 ? 'good' : octaveConfusion ? 'bad' : 'warn' },
        { label: 'Choices needed', value: String(s.history.length) },
        { label: 'Notch depth achieved', value: fmt(atten, 0), unit: 'dB', note: `outside the notch: ${fmt(outside, 2)} dB change` },
      ],
      charts: [
        { title: 'Bracketing the pitch: the range left after each choice', type: 'line', xLabel: 'Choice', yLabel: 'log2 frequency (octaves above 250 Hz)',
          series: [
            { name: 'Upper edge', points: edges(s, 'hi'), kind: 'step', color: 0 },
            { name: 'Lower edge', points: edges(s, 'lo'), kind: 'step', color: 1 },
            { name: 'True pitch', points: [[0, Math.log2(truth / 250)], [s.history.length, Math.log2(truth / 250)]], dashed: true, color: 2 },
          ] },
        { title: 'Therapy sound spectrum, before and after the notch', type: 'line', xLog: true, xLabel: 'Frequency (Hz)', yLabel: 'Level per bin (dB SPL)',
          xTicks: [125, 250, 500, 1000, 2000, 4000, 8000], xTickLabels: ['125', '250', '500', '1k', '2k', '4k', '8k'],
          series: [{ name: 'Original', points: spec(a), color: 1 }, { name: 'Notched', points: spec(b), color: 0 }] },
      ],
      tables: [{ title: 'Choices', columns: ['#', 'Tone A (Hz)', 'Tone B (Hz)', 'Picked'], rows: s.history.map((h, i) => [i + 1, fmt(h.a, 0), fmt(h.b, 0), h.pick.toUpperCase()]) }],
      steps: [
        'Search range 250 Hz–12 kHz on a log axis (equal steps are equal musical intervals).',
        'Each round plays tones at the quarter and three-quarter points; the patient picks the one more like their tinnitus; the 60% of the range on that side is kept (overlap absorbs a wrong answer).',
        `Stop when the range is narrower than a semitone: ${s.history.length} choices → ${fmt(est, 0)} Hz.`,
        octaveConfusion ? 'Warning: the match is about an octave from the truth — the classic octave confusion. Clinically, the match and its octave are played side by side to settle it.' : 'Octave check: the match is not an octave away from the truth.',
        `Notch: STFT (2048-point √Hann frames, 50% overlap); bins within ±${fmt((v.width as number) / 2, 2)} octaves of ${fmt(est, 0)} Hz scaled by −${v.depth} dB, raised-cosine shoulders 0.1 octave wide; overlap-add.`,
      ],
      method: 'Notched sound therapy removes energy around the tinnitus pitch so the neurons tuned there are not driven while their neighbours are, which is thought to strengthen lateral inhibition. Evidence is mixed; it is offered here as a well-defined signal-processing task.',
      formula: 'G(f) = 10^(−D/20) for |log2(f/f_t)| ≤ w/2, raised-cosine to 1 over the next 0.1 octave',
      limits: ['Pitch matches in real patients vary by up to an octave from session to session.', 'Not a treatment recommendation; anyone with new or one-sided tinnitus should see a doctor.'],
      audio: [
        { label: 'Original sound', fs: FS, samples: forPlayback(raw, 0.7, ref) },
        { label: 'Notched sound', fs: FS, samples: forPlayback(notched, 0.7, ref) },
      ],
      next: [{ tool: 'cochlea', label: 'See where this pitch lives in the cochlea', values: { freq: Math.round(Math.min(16000, Math.max(100, est))) } }],
      data: { est },
    };
  },
};

function edges(s: { history: { a: number; b: number }[]; lo: number; hi: number }, edge: 'lo' | 'hi'): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= s.history.length; i++) out.push([i, Math.log2(bracketAt(s, i, edge) / 250)]);
  return out;
}

function bracketAt(s: { history: { a: number; b: number }[]; lo: number; hi: number }, i: number, edge: 'lo' | 'hi'): number {
  // reconstruct the bracket after i choices from the probes (probes sit at 1/4 and 3/4 of the range)
  if (i >= s.history.length) return edge === 'lo' ? s.lo : s.hi;
  const h = s.history[i];
  const la = Math.log2(h.a), lb = Math.log2(h.b);
  const w = 2 * (lb - la);
  const lo = la - w / 4;
  return Math.pow(2, edge === 'lo' ? lo : lo + w);
}
