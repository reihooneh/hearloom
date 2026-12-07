import { describe, it, expect } from 'vitest';
import { TOOLS, toolById } from '../src/tools';
import { validate, CATEGORIES, Values, parseAudiogram, SAMPLE_AUDIOGRAMS } from '../src/core/schema';
import { bandLevels } from '../src/tools/octave';
import { notchFilter } from '../src/tools/tinnitus';
import { designChannels, staticGain, measureAttack } from '../src/tools/wdrc';
import { simulateLoss } from '../src/tools/simulate';
import { scene, pinkNoise, scaleToSpl, tone } from '../src/core/signals';
import { welch, meanSquare } from '../src/core/dsp';
import { splOf } from '../src/core/math';

const run = (id: string, raw: Record<string, unknown> = {}) => {
  const t = toolById(id)!;
  const { values, errors } = validate(t.params, raw);
  expect(errors).toEqual([]);
  return t.run(values);
};

describe('the suite', () => {
  it('has at least 12 tools in 3–6 categories, each with presets and references', () => {
    expect(TOOLS.length).toBeGreaterThanOrEqual(12);
    expect(CATEGORIES.length).toBeGreaterThanOrEqual(3);
    expect(CATEGORIES.length).toBeLessThanOrEqual(6);
    expect(new Set(TOOLS.map((t) => t.id)).size).toBe(TOOLS.length);
    for (const t of TOOLS) {
      expect(CATEGORIES.some((c) => c.id === t.category)).toBe(true);
      expect(t.presets.length).toBeGreaterThan(0);
      expect(t.references.length).toBeGreaterThan(0);
      expect(t.technique.length).toBeGreaterThan(40);
    }
  });
  for (const t of TOOLS) {
    it(`${t.id}: defaults and every preset run, results are complete and finite`, () => {
      for (const raw of [{}, ...t.presets.map((p) => p.values)]) {
        const { values } = validate(t.params, raw as Record<string, unknown>);
        const r = t.run(values);
        expect(r.headline.length).toBeGreaterThan(10);
        expect(r.stats.length).toBeGreaterThan(0);
        expect(r.steps.length).toBeGreaterThan(2);
        expect(r.method.length).toBeGreaterThan(20);
        expect(r.limits.length).toBeGreaterThan(0);
        for (const c of r.charts) for (const s of c.series) for (const [x, y] of s.points) {
          expect(Number.isFinite(x)).toBe(true);
          expect(Number.isFinite(y)).toBe(true);
        }
        for (const c of r.charts) for (const b of c.bars ?? []) expect(Number.isFinite(b.value)).toBe(true);
        for (const n of r.next ?? []) {
          const target = toolById(n.tool);
          expect(target).toBeDefined();
          const v = validate(target!.params, Object.fromEntries(Object.entries(n.values).filter(([, x]) => x !== undefined).map(([k, x]) => [k, String(x)])));
          expect(v.errors).toEqual([]);
        }
      }
    });
  }
  it('at least three workflows chain tools together', () => {
    const edges = new Set<string>();
    for (const t of TOOLS) for (const p of [{}, ...t.presets.map((q) => q.values)]) {
      const { values } = validate(t.params, p as Record<string, unknown>);
      for (const n of t.run(values).next ?? []) edges.add(`${t.id}->${n.tool}`);
    }
    for (const e of ['threshold->classify', 'classify->nalr', 'nalr->wdrc', 'wdrc->simulate', 'octave->protector', 'slm->dose']) expect(edges.has(e)).toBe(true);
  });
});

describe('measurement tools against known answers', () => {
  it('the sound level meter reads a 94 dB calibrator as 94.0 dBZ and A-weighting is 0 at 1 kHz', () => {
    const z = run('slm', { scene: 'tone1k', w: 'Z', tw: 'S', sec: '2' }).data as { leq: number };
    expect(z.leq).toBeCloseTo(94, 1);
    const a = run('slm', { scene: 'tone1k', w: 'A', tw: 'S', sec: '2' }).data as { leq: number };
    expect(a.leq).toBeCloseTo(94, 1);
  });
  it('the filter bank puts a 1 kHz tone in the 1 kHz band and agrees with the FFT', () => {
    const fs = 32000;
    const b = bandLevels(tone(1000, 2, fs, 80), fs, 1);
    const k = b.find((x) => x.nominal === 1000)!;
    expect(k.level).toBeCloseTo(80, 0);
    expect(b.find((x) => x.nominal === 250)!.level).toBeLessThan(45);
    const pink = bandLevels(scaleToSpl(pinkNoise(fs * 4, fs, 1), 80), fs, 1);
    for (const x of pink.filter((q) => q.nominal >= 125)) expect(Math.abs(x.level - x.fftLevel)).toBeLessThan(1.5);
  });
  it('octave bands add back up to the overall level', () => {
    const fs = 32000;
    const x = scene('pink', 4, fs);
    const b = bandLevels(x, fs, 3);
    const sum = 10 * Math.log10(b.reduce((s, q) => s + 10 ** (q.level / 10), 0));
    expect(Math.abs(sum - splOf(Math.sqrt(meanSquare(x))))).toBeLessThan(1);
  });
  it('dose tool: 88 dBA for 4 h is 100%', () => {
    const r = run('dose', { log: 'Saw, 88, 4h' });
    expect(r.stats[0].value).toBe('100');
  });
  it('listening budget: 80 dBA for 40 h is 100%', () => {
    expect(run('listen', { log: 'Office radio, 80, 8h, 5' }).stats[0].value).toBe('100');
  });
});

describe('hostile and oversized inputs', () => {
  it('rejects impossible days and weeks instead of computing nonsense', () => {
    const t = toolById('dose')!;
    expect(() => t.run(validate(t.params, { log: Array.from({ length: 30 }, () => 'x, 100, 1h').join('\n') }).values)).toThrow(/24/);
    const l = toolById('listen')!;
    expect(() => l.run(validate(l.params, { log: 'x, 90, 24h, 21' }).values)).toThrow(/168/);
  });
  it('treats markup in free text as plain data', () => {
    const r = run('dose', { log: '<img src=x onerror=alert(1)>, 90, 1h' });
    expect(r.tables[0].rows[0][0]).toBe('<img src=x onerror=alert(1)>');
  });
  it('validation ignores prototype keys', () => {
    const t = toolById('sii')!;
    const raw = JSON.parse('{"__proto__": {"polluted": 1}, "constructor": "x", "speech": "60"}');
    const { values } = validate(t.params, raw);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(values.speech).toBe(60);
  });
});

describe('hearing tools', () => {
  it('threshold finder: simulated tests are unbiased to within 3 dB on average', () => {
    const r = run('threshold', { runs: '60' });
    expect(Math.abs(Number(r.stats[0].value.replace('−', '-')))).toBeLessThan(3);
  });
  it('tinnitus notch removes ≥ 30 dB at the pitch and leaves the rest alone', () => {
    const fs = 32000;
    const x = scaleToSpl(pinkNoise(fs * 3, fs, 2), 70);
    const y = notchFilter(x, fs, 4000, 1, 40);
    const A = welch(x, fs, 4096), B = welch(y, fs, 4096);
    const band = (p: typeof A, lo: number, hi: number) => { let e = 0; for (let k = 0; k < p.f.length; k++) if (p.f[k] >= lo && p.f[k] < hi) e += p.p[k]; return e; };
    expect(10 * Math.log10(band(A, 3600, 4400) / band(B, 3600, 4400))).toBeGreaterThan(30);
    expect(Math.abs(10 * Math.log10(band(A, 200, 1500) / band(B, 200, 1500)))).toBeLessThan(0.3);
  });
  it('WDRC: gain at 65 dB input equals the NAL-R target; slower attack settles later', () => {
    const ear = parseAudiogram(SAMPLE_AUDIOGRAMS.presby.text).right;
    const ch = designChannels(ear, 45, 110);
    for (const c of ch) expect(staticGain(c, 65)).toBeCloseTo(c.g65, 6);
    for (const c of ch) expect(staticGain(c, 120) + 120).toBeLessThanOrEqual(110 + 1e-9);
    const fast = measureAttack(ch[3], 2, 100), slow = measureAttack(ch[3], 30, 100);
    expect(slow.attack).toBeGreaterThan(fast.attack);
  });
  it('the loss simulator leaves normal hearing almost untouched and removes a lot for severe loss', () => {
    const fs = 24000;
    const x = scene('speech', 2, fs);
    const n = simulateLoss(x, fs, parseAudiogram(SAMPLE_AUDIOGRAMS.normal.text).right, false);
    const s = simulateLoss(x, fs, parseAudiogram(SAMPLE_AUDIOGRAMS.severe.text).right, false);
    const lvl = (y: Float64Array) => splOf(Math.sqrt(meanSquare(y)));
    expect(lvl(x) - lvl(n.y)).toBeLessThan(5);
    expect(lvl(x) - lvl(s.y)).toBeGreaterThan(25);
  });
  it('SII tool: the aid raises audibility for a sloping loss', () => {
    const base: Values = { noise: 'quiet', speech: 55 };
    const un = run('sii', base).data as { sii: number };
    const ai = run('sii', { ...base, aided: 'true' }).data as { sii: number };
    expect(ai.sii).toBeGreaterThan(un.sii + 0.1);
  });
  it('cochlea tool: damage at the notch costs amplitude', () => {
    const r = run('cochlea', { freq: '4000' }).data as { gainLoss: number };
    expect(r.gainLoss).toBeGreaterThan(10);
  });
});
