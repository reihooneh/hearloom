import { describe, it, expect } from 'vitest';
import { fft, aWeightDb, cWeightDb, butterBandpass, cascadeResponse, bandCentres, applyZeroPhase, meanSquare, stftProcess, welch } from '../src/core/dsp';
import { cabs, rng, normInv, normCdf, nelderMead, splOf, dbSum } from '../src/core/math';
import { tone, pinkNoise, parseWav, writeWav, scene } from '../src/core/signals';
import { validate, parseAudiogram, audiogramString, NumberParam, SelectParam, SAMPLE_AUDIOGRAMS } from '../src/core/schema';
import { travellingWave, placeMm, greenwood, greenwoodInverse, dampingForLoss } from '../src/core/cochlea';

describe('FFT', () => {
  it('matches a naive DFT', () => {
    const u = rng(1);
    const n = 64;
    const x = Array.from({ length: n }, () => u() - 0.5);
    const re = Float64Array.from(x), im = new Float64Array(n);
    fft(re, im);
    for (const k of [0, 1, 5, 17, 32, 63]) {
      let r = 0, i = 0;
      for (let t = 0; t < n; t++) { r += x[t] * Math.cos((2 * Math.PI * k * t) / n); i -= x[t] * Math.sin((2 * Math.PI * k * t) / n); }
      expect(re[k]).toBeCloseTo(r, 9);
      expect(im[k]).toBeCloseTo(i, 9);
    }
  });
  it('inverts', () => {
    const re = Float64Array.from({ length: 32 }, (_, i) => Math.sin(i)), im = new Float64Array(32);
    const orig = re.slice();
    fft(re, im); fft(re, im, true);
    orig.forEach((v, i) => expect(re[i]).toBeCloseTo(v, 12));
  });
  it('rejects non power-of-two lengths', () => {
    expect(() => fft(new Float64Array(12), new Float64Array(12))).toThrow();
  });
});

describe('IEC 61672 weightings', () => {
  // Table 3 of IEC 61672-1 (design goals, 0.1 dB)
  // at the exact base-10 frequencies 1000·10^(n/10)
  const table: [number, number, number][] = [[31.62, -39.4, -3.0], [63.1, -26.2, -0.8], [100, -19.1, -0.3], [1000, 0, 0], [3981, 1.0, -0.8], [7943, -1.1, -3.0], [10000, -2.5, -4.4], [15849, -6.6, -8.5]];
  for (const [f, a, c] of table) {
    it(`A and C at ${f} Hz`, () => {
      expect(aWeightDb(f)).toBeCloseTo(a, 0);
      expect(Math.abs(aWeightDb(f) - a)).toBeLessThan(0.1);
      expect(Math.abs(cWeightDb(f) - c)).toBeLessThan(0.1);
    });
  }
});

describe('Butterworth band-pass design', () => {
  it('is 0 dB at the centre and −3 dB at both edges (octave at 1 kHz)', () => {
    const s = butterBandpass(3, 707.1, 1414.2, 48000);
    expect(20 * Math.log10(cabs(cascadeResponse(s, 1000, 48000)))).toBeCloseTo(0, 2);
    expect(20 * Math.log10(cabs(cascadeResponse(s, 707.1, 48000)))).toBeCloseTo(-3.01, 1);
    expect(20 * Math.log10(cabs(cascadeResponse(s, 1414.2, 48000)))).toBeCloseTo(-3.01, 1);
  });
  it('rolls off at 18 dB/octave per side far from the band', () => {
    const s = butterBandpass(3, 707.1, 1414.2, 48000);
    expect(20 * Math.log10(cabs(cascadeResponse(s, 250, 48000)))).toBeLessThan(-30);
    expect(20 * Math.log10(cabs(cascadeResponse(s, 4000, 48000)))).toBeLessThan(-30);
  });
  it('stays exact near Nyquist thanks to pre-warping', () => {
    const s = butterBandpass(3, 5657, 11314, 24000);
    expect(20 * Math.log10(cabs(cascadeResponse(s, 5657, 24000)))).toBeCloseTo(-3.01, 1);
  });
  it('gives IEC base-10 centres', () => {
    const c = bandCentres(1, 63, 8000).map((b) => b.nominal);
    expect(c).toEqual([63, 125, 250, 500, 1000, 2000, 4000, 8000]);
    expect(bandCentres(3, 100, 200).map((b) => b.nominal)).toEqual([100, 125, 160, 200]);
  });
});

describe('signals and levels', () => {
  it('a 94 dB tone measures 94.0 dB SPL', () => {
    expect(splOf(Math.sqrt(meanSquare(tone(1000, 1, 48000, 94, 0))))).toBeCloseTo(94, 1);
  });
  it('pink noise has equal energy per octave (±1.5 dB)', () => {
    const fs = 32000;
    const x = pinkNoise(fs * 4, fs, 3);
    const { f, p } = welch(x, fs, 4096);
    const oct = [250, 500, 1000, 2000, 4000].map((c) => {
      let e = 0;
      for (let k = 0; k < f.length; k++) if (f[k] >= c / Math.SQRT2 && f[k] < c * Math.SQRT2) e += p[k];
      return 10 * Math.log10(e);
    });
    const mean = oct.reduce((s, v) => s + v, 0) / oct.length;
    oct.forEach((v) => expect(Math.abs(v - mean)).toBeLessThan(1.5));
  });
  it('Welch spectrum sums to the mean square', () => {
    const x = pinkNoise(32000, 32000, 9);
    const { p } = welch(x, 32000, 2048);
    expect(p.reduce((s, v) => s + v, 0) / meanSquare(x)).toBeCloseTo(1, 1);
  });
  it('STFT overlap-add is transparent', () => {
    const x = pinkNoise(5000, 16000, 2);
    const y = stftProcess(x, 512, () => {});
    for (let i = 300; i < 4700; i += 97) expect(y[i]).toBeCloseTo(x[i], 9);
  });
  it('zero-phase filtering with unity gain is identity', () => {
    const x = tone(440, 0.1, 16000, 60);
    const y = applyZeroPhase(x, 16000, () => 1);
    expect(y[123]).toBeCloseTo(x[123], 12);
  });
  it('scenes have their nominal level', () => {
    for (const id of ['speech', 'cafe', 'mower', 'pink', 'concert'] as const) {
      expect(splOf(Math.sqrt(meanSquare(scene(id, 1, 16000))))).toBeCloseTo({ speech: 62, cafe: 72, mower: 92, pink: 80, concert: 100 }[id], 1);
    }
  });
  it('dB sums', () => { expect(dbSum([80, 80])).toBeCloseTo(83.01, 2); });
});

describe('WAV parser', () => {
  it('round-trips 16-bit audio', () => {
    const x = Float64Array.from({ length: 8000 }, (_, i) => 0.5 * Math.sin(i / 10));
    const w = writeWav(x, 16000);
    const d = parseWav(w.buffer as ArrayBuffer);
    expect(d.fs).toBe(16000);
    expect(d.samples.length).toBe(8000);
    expect(d.samples[100]).toBeCloseTo(x[100], 4);
  });
  it('rejects garbage, huge headers and bad rates', () => {
    expect(() => parseWav(new ArrayBuffer(10))).toThrow();
    const junk = new Uint8Array(100).fill(65);
    expect(() => parseWav(junk.buffer)).toThrow(/RIFF/);
    const w = writeWav(new Float64Array(4000), 16000);
    new DataView(w.buffer).setUint32(24, 3, true); // 3 Hz sample rate
    expect(() => parseWav(w.buffer as ArrayBuffer)).toThrow(/Sample rate/);
    const w2 = writeWav(new Float64Array(4000), 16000);
    new DataView(w2.buffer).setUint32(40, 0xffffffff, true); // data length lies
    expect(parseWav(w2.buffer as ArrayBuffer).samples.length).toBe(4000);
  });
});

describe('statistics helpers', () => {
  it('normal inverse and cdf agree', () => {
    for (const p of [0.01, 0.1, 0.5, 0.84, 0.99]) expect(normCdf(normInv(p))).toBeCloseTo(p, 5);
    expect(normInv(0.975)).toBeCloseTo(1.96, 2);
  });
  it('Nelder–Mead finds the Rosenbrock minimum', () => {
    const r = nelderMead((x) => (1 - x[0]) ** 2 + 100 * (x[1] - x[0] ** 2) ** 2, [-1.2, 1], [0.5, 0.5], 2000, 1e-14);
    expect(r.x[0]).toBeCloseTo(1, 2);
    expect(r.x[1]).toBeCloseTo(1, 2);
  });
});

describe('input validation', () => {
  const ps: (NumberParam | SelectParam)[] = [
    { key: 'n', label: 'N', kind: 'number', min: 0, max: 10, step: 1, def: 5 },
    { key: 's', label: 'S', kind: 'select', def: 'a', options: [{ value: 'a', label: 'A' }] },
  ];
  it('accepts valid values and drops unknown keys', () => {
    const r = validate(ps, { n: '3', s: 'a', evil: '<script>' });
    expect(r.values).toEqual({ n: 3, s: 'a' });
    expect(r.errors).toEqual([]);
  });
  it('rejects out-of-range, non-numeric and unknown options', () => {
    for (const bad of ['11', '-1', 'NaN', 'Infinity', '1e400', '0x10', '5; alert(1)', '9'.repeat(40)]) {
      const r = validate(ps, { n: bad });
      expect(r.values.n).toBe(5);
      expect(r.errors.length).toBe(1);
    }
    expect(validate(ps, { s: 'zzz' }).values.s).toBe('a');
  });
  it('parses audiograms and rejects malformed ones', () => {
    const a = parseAudiogram(SAMPLE_AUDIOGRAMS.conductive.text);
    expect(a.right.bc.get(500)).toBe(10);
    expect(parseAudiogram(audiogramString(a)).right.ac.get(1000)).toBe(35);
    for (const bad of ['', 'X 500:10', 'R 500:10', 'R 500:200 1000:1 2000:1', 'R 123:10 500:1 1000:1', 'R <img>', 'R 500:10 1000:10 2000:10; R 500:1 1000:1 2000:1', 'R ' + '500:10 '.repeat(200)]) {
      expect(() => parseAudiogram(bad)).toThrow();
    }
  });
});

describe('cochlea', () => {
  it('Greenwood map and inverse agree, and span 20 Hz–20 kHz', () => {
    expect(greenwood(0)).toBeCloseTo(19.8, 0);
    expect(greenwood(1)).toBeCloseTo(20677, -2);
    for (const f of [100, 1000, 10000]) expect(greenwood(greenwoodInverse(f))).toBeCloseTo(f, 6);
  });
  it('the healthy travelling wave peaks within 1.2 mm of the Greenwood place', () => {
    for (const f of [500, 1000, 2000, 4000, 8000]) {
      const w = travellingWave(f);
      expect(Math.abs(w.peakMm - placeMm(f))).toBeLessThan(1.2);
    }
  });
  it('accumulates phase (a travelling, not standing, wave)', () => {
    const w = travellingWave(2000);
    const i = Math.round((w.peakMm / 35) * (w.mm.length - 1));
    expect(w.phase[i]).toBeLessThan(-1.5);
  });
  it('damage lowers the peak and shifts it towards the base', () => {
    const h = travellingWave(4000), d = travellingWave(4000, { damping: dampingForLoss(50) });
    expect(d.peakVelocity).toBeLessThan(h.peakVelocity / 4);
    expect(d.peakMm).toBeLessThan(h.peakMm);
  });
  it('converges with grid refinement', () => {
    const a = travellingWave(1000, { n: 600 }), b = travellingWave(1000, { n: 1200 });
    expect(Math.abs(a.peakMm - b.peakMm)).toBeLessThan(0.15);
  });
});

import { csvCell } from '../src/ui/export';
describe('CSV export', () => {
  it('neutralises spreadsheet formulas but keeps negative numbers', () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell('+1+1')).toBe("'+1+1");
    expect(csvCell('-5')).toBe('-5');
    expect(csvCell('a,b')).toBe('"a,b"');
  });
});
