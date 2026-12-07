import { Tool, parseAudiogram, Series } from '../core/schema';
import { iso7029Fractile, iso7029Rank, Sex, at } from '../core/hearing';
import { audiogramChart, audiogramParam, fmt, presetAudiograms, earParam, pickEar } from './common';

const FS = [250, 500, 1000, 2000, 3000, 4000, 6000, 8000];

export const agenorms: Tool = {
  id: 'agenorms',
  title: 'Hearing age check',
  category: 'understand',
  icon: '⌛',
  problem: 'Is my hearing normal for my age, and what “hearing age” does it match?',
  technique: 'ISO 7029 statistical model of age-related thresholds (quadratic median, split-normal spread) inverted to a percentile per frequency and solved by bisection for an equivalent hearing age.',
  keywords: ['age', 'presbycusis', 'ISO 7029', 'percentile', 'hearing age', 'normal for age', 'norms'],
  params: [
    audiogramParam(),
    earParam('R'),
    { key: 'age', label: 'Age', kind: 'number', min: 18, max: 90, step: 1, def: 55, unit: 'years' },
    { key: 'sex', label: 'Sex (for the norms)', kind: 'select', def: 'female', options: [{ value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }] },
  ],
  presets: [
    { name: 'Sloping loss, 70-year-old man', values: { aud: 'R 250:20 500:25 1000:30 2000:45 3000:55 4000:60 8000:75', age: 70, sex: 'male' } },
    { name: 'Noise notch, 35-year-old', values: { aud: 'R 250:10 500:10 1000:15 2000:20 3000:40 4000:55 6000:45 8000:25', age: 35, sex: 'male' } },
    ...presetAudiograms(['normal']).map((p) => ({ ...p, values: { ...p.values, age: 30 } })),
  ],
  references: [
    'ISO 7029:2000 Acoustics – Statistical distribution of hearing thresholds as a function of age (median and fractile model used here).',
    'ISO 7029:2017 (current edition; revised coefficients with the same purpose).',
  ],
  run(v) {
    const a = parseAudiogram(v.aud as string);
    const { ear, name } = pickEar(a, v.ear as string);
    const age = v.age as number, sex = v.sex as Sex;
    const present = FS.filter((f) => f <= 8000);
    const ranks = present.map((f) => ({ f, t: at(ear.ac, f), rank: iso7029Rank(f, age, sex, at(ear.ac, f)) }));
    // equivalent hearing age: age whose median best matches (least squares over frequencies)
    const misfit = (y: number) => present.reduce((s, f) => s + (iso7029Fractile(f, y, sex, 0.5) - at(ear.ac, f)) ** 2, 0);
    let lo = 18, hi = 120;
    for (let i = 0; i < 80; i++) {
      const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
      if (misfit(m1) < misfit(m2)) hi = m2; else lo = m1;
    }
    const hearingAge = (lo + hi) / 2;
    const worst = ranks.reduce((m, r) => (r.rank > m.rank ? r : m), ranks[0]);
    const outside = ranks.filter((r) => r.rank > 0.9);
    const band = (q: number): Series => ({ name: `${Math.round(q * 100)}th percentile`, points: present.map((f) => [f, iso7029Fractile(f, age, sex, q)]), dashed: true, color: q === 0.5 ? 2 : 4 });
    return {
      headline: `The ${name} ear hears like a typical ${fmt(hearingAge, 0)}-year-old ${sex === 'male' ? 'man' : 'woman'}; ${outside.length ? `${outside.map((r) => `${r.f / 1000} kHz`).join(', ')} ${outside.length > 1 ? 'are' : 'is'} worse than 90% of people aged ${age}.` : `every frequency is within the range for age ${age}.`}`,
      stats: [
        { label: 'Hearing age', value: fmt(hearingAge, 0), unit: 'years', tone: hearingAge > age + 10 ? 'warn' : 'good', note: `actual ${age}` },
        { label: 'Worst frequency', value: `${worst.f / 1000} kHz`, note: `worse than ${fmt(100 * worst.rank, 0)}% of peers`, tone: worst.rank > 0.9 ? 'bad' : worst.rank > 0.75 ? 'warn' : 'good' },
        { label: 'Frequencies beyond 90th pct', value: String(outside.length), tone: outside.length ? 'bad' : 'good' },
      ],
      charts: [audiogramChart({ right: name.startsWith('left') ? { ac: new Map(), bc: new Map() } : ear, left: name.startsWith('left') ? ear : { ac: new Map(), bc: new Map() } }, `${name[0].toUpperCase() + name.slice(1)} ear against ISO 7029 for age ${age}`, [band(0.1), band(0.5), band(0.9)])],
      tables: [{ title: 'Per frequency', columns: ['Hz', 'Your threshold', 'Median at age', '90th pct', 'Peers who hear better'],
        rows: ranks.map((r) => [r.f, fmt(r.t, 0), fmt(iso7029Fractile(r.f, age, sex, 0.5)), fmt(iso7029Fractile(r.f, age, sex, 0.9)), `${fmt(100 * r.rank, 0)}%`]) }],
      steps: [
        'ISO 7029 median threshold shift: ΔH_md = α_f · (age − 18)², α larger at high frequencies and for men.',
        'Spread differs above and below the median: s_u = b_u + 0.445·ΔH_md, s_l = b_l + 0.356·ΔH_md.',
        'Percentile of your threshold T: z = (T − ΔH_md)/s (upper or lower s), share hearing better = Φ(z).',
        `Hearing age: the age whose median curve is closest (least squares over ${present.length} frequencies), found by ternary search → ${fmt(hearingAge, 1)} years.`,
      ],
      method: 'Age-related loss rises with the square of years past 18 and fastest at high frequencies; ISO 7029 describes the whole distribution for otologically normal people (no noise exposure or ear disease), so a value outside the 90th percentile suggests another cause, often noise.',
      formula: 'H_Q = α·(Y − 18)² + z_Q·(b + c·α·(Y − 18)²)',
      limits: ['Coefficients from the 2000 edition; the 2017 revision differs slightly at high frequencies and older ages.', 'Norms describe screened people with no noise history, so many real populations sit worse than them.'],
      next: [{ tool: 'classify', label: 'Read the full audiogram', values: { aud: v.aud } }],
      data: { hearingAge },
    };
  },
};
