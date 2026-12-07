import { describe, it, expect } from 'vitest';
import { parseAudiogram, SAMPLE_AUDIOGRAMS } from '../src/core/schema';
import { readEar, asymmetry, whoGrade, iso7029, iso7029Rank, iso7029Fractile, sii, speechSpectrum, nalR, pogo } from '../src/core/hearing';
import { dose, allowedHours, lex8h, parseActivities, paSqHours, WEEKLY_ALLOWANCE, protectedLevel, PROTECTORS, parseDuration } from '../src/core/exposure';
import { fitPsychometric, psi, hwSimulate, hwStart, hwStep, pitchSimulate, pitchEstimate, parseTrials } from '../src/core/psycho';
import { rng } from '../src/core/math';
import { noiseSpectrum } from '../src/tools/sii';

const ear = (k: string, side: 'right' | 'left' = 'right') => parseAudiogram(SAMPLE_AUDIOGRAMS[k].text)[side];

describe('audiogram reading', () => {
  it('WHO 2021 grade boundaries', () => {
    expect(whoGrade(19.9).name).toBe('No hearing loss');
    expect(whoGrade(20).name).toBe('Mild');
    expect(whoGrade(34.9).name).toBe('Mild');
    expect(whoGrade(35).name).toBe('Moderate');
    expect(whoGrade(64).name).toBe('Moderately severe');
    expect(whoGrade(80).name).toBe('Profound');
    expect(whoGrade(95).name).toBe('Complete or total');
  });
  it('types conductive loss from the air–bone gap', () => {
    const r = readEar(ear('conductive'));
    expect(r.type).toBe('Conductive');
    expect(r.abg).toBeGreaterThan(20);
  });
  it('finds the noise notch (Coles 2000)', () => {
    const r = readEar(ear('noise'));
    expect(r.notch.present).toBe(true);
    expect(r.notch.freq).toBe(4000);
    expect(readEar(ear('presby')).notch.present).toBe(false);
  });
  it('recognises shapes', () => {
    expect(readEar(ear('presby')).config).toMatch(/sloping/i);
    expect(readEar(ear('cookie')).config).toMatch(/cookie/i);
    expect(readEar(ear('severe')).config).toBe('Flat');
    expect(readEar(ear('normal')).config).toBe('Within normal limits');
  });
  it('flags asymmetry but not symmetric ears', () => {
    expect(asymmetry(ear('asym'), ear('asym', 'left')).flag).toBe(true);
    expect(asymmetry(ear('presby'), ear('presby', 'left')).flag).toBe(false);
  });
});

describe('ISO 7029', () => {
  it('no shift at 18, quadratic growth after', () => {
    expect(iso7029(4000, 18, 'male').median).toBe(0);
    expect(iso7029(4000, 60, 'male').median).toBeCloseTo(0.016 * 42 * 42, 6);
    expect(iso7029(4000, 60, 'female').median).toBeCloseTo(0.009 * 42 * 42, 6);
  });
  it('the median threshold ranks at 50%, and fractiles invert ranks', () => {
    const m = iso7029(2000, 50, 'female').median;
    expect(iso7029Rank(2000, 50, 'female', m)).toBeCloseTo(0.5, 6);
    const t90 = iso7029Fractile(2000, 50, 'female', 0.9);
    expect(iso7029Rank(2000, 50, 'female', t90)).toBeCloseTo(0.9, 3);
  });
});

describe('Speech Intelligibility Index (ANSI S3.5 octave procedure)', () => {
  const T0 = [0, 0, 0, 0, 0, 0];
  it('normal hearing, normal speech, quiet: near 1', () => {
    expect(sii({ speech: speechSpectrum(62.35), noise: noiseSpectrum('quiet', 0), thresholdHL: T0 }).sii).toBeGreaterThan(0.95);
  });
  it('speech-shaped noise at 0 dB SNR gives about 0.5', () => {
    const r = sii({ speech: speechSpectrum(62.35), noise: noiseSpectrum('speech', 62.35), thresholdHL: T0 }).sii;
    expect(r).toBeGreaterThan(0.4);
    expect(r).toBeLessThan(0.55);
  });
  it('−15 dB SNR leaves almost nothing; +15 dB nearly all', () => {
    expect(sii({ speech: speechSpectrum(62), noise: noiseSpectrum('speech', 77), thresholdHL: T0 }).sii).toBeLessThan(0.05);
    expect(sii({ speech: speechSpectrum(62), noise: noiseSpectrum('speech', 47), thresholdHL: T0 }).sii).toBeGreaterThan(0.9);
  });
  it('importance weights sum to 1 and hearing loss lowers SII', () => {
    const r = sii({ speech: speechSpectrum(62), noise: noiseSpectrum('quiet', 0), thresholdHL: [20, 25, 30, 45, 60, 75] });
    expect(r.bands.reduce((s, b) => s + b.I, 0)).toBeCloseTo(1, 3);
    expect(r.sii).toBeLessThan(0.75);
  });
  it('is monotone in speech level for a quiet room', () => {
    let last = -1;
    for (let L = 30; L <= 80; L += 5) {
      const v = sii({ speech: speechSpectrum(L), noise: noiseSpectrum('quiet', 0), thresholdHL: [30, 30, 40, 50, 60, 60] }).sii;
      expect(v).toBeGreaterThanOrEqual(last - 1e-9);
      last = v;
    }
  });
});

describe('prescriptions', () => {
  it('NAL-R for a flat 60 dB loss (hand-computed)', () => {
    const e = parseAudiogram('R 250:60 500:60 1000:60 2000:60 3000:60 4000:60 6000:60').right.ac;
    const g = nalR(e);
    const at = (f: number) => g.find((x) => x.f === f)!.gain;
    expect(at(1000)).toBeCloseTo(9 + 18.6 + 1, 6);
    expect(at(250)).toBeCloseTo(9 + 18.6 - 17, 6);
    expect(at(4000)).toBeCloseTo(9 + 18.6 - 2, 6);
  });
  it('never prescribes negative gain, POGO is half gain', () => {
    const e = parseAudiogram(SAMPLE_AUDIOGRAMS.normal.text).right.ac;
    nalR(e).forEach((x) => expect(x.gain).toBeGreaterThanOrEqual(0));
    const p = pogo(parseAudiogram('R 250:60 500:60 1000:60 2000:60').right.ac);
    expect(p.find((x) => x.f === 1000)!.gain).toBe(30);
    expect(p.find((x) => x.f === 250)!.gain).toBe(20);
  });
});

describe('noise exposure', () => {
  it('NIOSH: 85 dBA for 8 h and 88 dBA for 4 h are both 100%', () => {
    expect(dose('niosh', [{ name: 'a', level: 85, hours: 8 }]).dose).toBeCloseTo(100, 6);
    expect(dose('niosh', [{ name: 'a', level: 88, hours: 4 }]).dose).toBeCloseTo(100, 6);
    expect(dose('niosh', [{ name: 'a', level: 88, hours: 4 }]).twa).toBeCloseTo(85, 6);
    expect(allowedHours('niosh', 100)).toBeCloseTo(0.25, 6);
  });
  it('OSHA: 95 dBA for 4 h is 100%, TWA 90', () => {
    const r = dose('osha', [{ name: 'a', level: 95, hours: 4 }]);
    expect(r.dose).toBeCloseTo(100, 6);
    expect(r.twa).toBeCloseTo(90, 6);
    expect(dose('osha', [{ name: 'quiet', level: 85, hours: 8 }]).dose).toBe(0);
  });
  it('LEX,8h of 85 dBA for 8 h is 85; 88 for 4 h is 85', () => {
    expect(lex8h([{ name: 'a', level: 85, hours: 8 }])).toBeCloseTo(85, 6);
    expect(lex8h([{ name: 'a', level: 88, hours: 4 }])).toBeCloseTo(85, 1);
  });
  it('WHO/ITU H.870: 80 dBA for 40 h is exactly the adult allowance', () => {
    expect(paSqHours(80, 40)).toBeCloseTo(WEEKLY_ALLOWANCE.adult, 6);
    expect(paSqHours(75, 40)).toBeCloseTo(WEEKLY_ALLOWANCE.sensitive, 2);
  });
  it('parses activity logs and rejects bad lines', () => {
    const r = parseActivities('Grinder, 98, 20m\nBad line\nToo loud, 200, 1h\nTruck, 80dBA, 1h30m');
    expect(r.acts.length).toBe(2);
    expect(r.acts[1].hours).toBeCloseTo(1.5, 6);
    expect(r.errors.length).toBe(2);
    expect(parseDuration('45m')).toBeCloseTo(0.75, 6);
    expect(parseDuration('2h')).toBe(2);
    expect(parseDuration('x')).toBeNull();
  });
  it('octave-band protector method: zero attenuation changes nothing; more α means less protection', () => {
    const bands = [80, 80, 80, 80, 80, 80, 80, 80];
    const none = { label: 'none', mean: new Array(8).fill(0), sd: new Array(8).fill(0), nrr: 0, snr: 0 };
    const r = protectedLevel(bands, none, 1);
    expect(r.laProtected).toBeCloseTo(r.la, 9);
    expect(protectedLevel(bands, PROTECTORS.foam, 2).laProtected).toBeGreaterThan(protectedLevel(bands, PROTECTORS.foam, 0).laProtected);
  });
});

describe('psychophysics', () => {
  it('recovers α and β from a large simulated data set (and matches a brute-force grid)', () => {
    const u = rng(4);
    const data = [];
    for (let x = 0; x <= 40; x += 4) {
      let k = 0;
      for (let i = 0; i < 400; i++) if (u() < psi(x, 20, 3, 0.02, 0.02)) k++;
      data.push({ x, n: 400, k });
    }
    const f = fitPsychometric(data, 0.02, 0.02);
    expect(Math.abs(f.alpha - 20)).toBeLessThan(0.5);
    expect(Math.abs(f.beta - 3)).toBeLessThan(0.5);
    // brute-force grid
    let best = { a: 0, b: 0, v: Infinity };
    for (let a = 15; a <= 25; a += 0.05) for (let b = 1; b <= 5; b += 0.05) {
      let s = 0;
      for (const d of data) { const p = psi(d.x, a, b, 0.02, 0.02); s -= d.k * Math.log(p) + (d.n - d.k) * Math.log(1 - p); }
      if (s < best.v) best = { a, b, v: s };
    }
    expect(f.nll).toBeLessThanOrEqual(best.v + 1e-6);
    expect(Math.abs(f.alpha - best.a)).toBeLessThan(0.1);
  });
  it('trial parser validates', () => {
    expect(parseTrials('10,20,5\n12,20,25\nabc').errors.length).toBeGreaterThan(1);
  });
  it('Hughson–Westlake with a perfect listener lands on the 5 dB step at or just above threshold', () => {
    for (const t of [-5, 0, 23, 40, 67, 90]) {
      const s = hwSimulate(t, 0.01, 0, 3);
      expect(s.threshold).not.toBeNull();
      expect(s.threshold! - t).toBeGreaterThanOrEqual(0);
      expect(s.threshold! - t).toBeLessThan(5);
    }
  });
  it('Hughson–Westlake follows down-10 / up-5 and stops at the audiometer limit', () => {
    let s = hwStart();
    s = hwStep(s, true); expect(s.level).toBe(30);
    s = hwStep(s, false); expect(s.level).toBe(35);
    let deaf = hwStart();
    for (let i = 0; i < 50 && !deaf.done; i++) deaf = hwStep(deaf, false);
    expect(deaf.done).toBe(true);
    expect(deaf.threshold).toBeNull();
  });
  it('pitch bracketing converges within a semitone for a consistent patient', () => {
    for (const f of [300, 1000, 4000, 9000]) {
      const s = pitchSimulate(f, 0, 1);
      expect(Math.abs(12 * Math.log2(pitchEstimate(s) / f))).toBeLessThan(1);
      expect(s.history.length).toBeLessThanOrEqual(12);
    }
  });
});
