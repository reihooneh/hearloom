import { Tool, InputError } from '../core/schema';
import { WEEKLY_ALLOWANCE, paSqHours, weeklyHoursAllowed, parseDuration } from '../core/exposure';
import { fmt, fmtHours } from './common';

interface Session { name: string; level: number; hours: number; perWeek: number }
function parseSessions(text: string): { s: Session[]; errors: string[] } {
  const s: Session[] = [];
  const errors: string[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  for (const [i, line] of lines.slice(0, 30).entries()) {
    const p = line.split(',').map((x) => x.trim());
    if (p.length !== 4) { errors.push(`Line ${i + 1}: write “name, dBA, duration, times per week”.`); continue; }
    const level = Number(p[1]);
    const hours = parseDuration(p[2]);
    const per = Number(p[3]);
    if (!Number.isFinite(level) || level < 40 || level > 120) { errors.push(`Line ${i + 1}: level must be 40–120 dBA.`); continue; }
    if (hours === null || hours <= 0 || hours > 24) { errors.push(`Line ${i + 1}: duration like 45m or 1.5h.`); continue; }
    if (!Number.isInteger(per) || per < 1 || per > 21) { errors.push(`Line ${i + 1}: times per week must be 1–21.`); continue; }
    s.push({ name: p[0].slice(0, 40) || `Session ${i + 1}`, level, hours, perWeek: per });
  }
  if (lines.length > 30) errors.push('Only the first 30 lines are used.');
  const weekly = s.reduce((t, x) => t + x.hours * x.perWeek, 0);
  if (weekly > 168) errors.push('Sessions add up to more than a week.');
  return { s, errors };
}

export const listen: Tool = {
  id: 'listen',
  title: 'Safe listening budget',
  category: 'protect',
  icon: '♫',
  problem: 'How long can I listen to headphones, gigs and the gym each week before I damage my ears?',
  technique: 'WHO-ITU H.870 weekly sound dose in pascal-squared hours, with the volume cut that brings the week back inside the allowance.',
  keywords: ['headphones', 'earbuds', 'music', 'WHO', 'H.870', 'weekly', 'concert', 'gym', 'volume'],
  params: [
    { key: 'log', label: 'Listening (name, dBA, duration, times per week)', kind: 'text', rows: 5, maxLen: 2000, def: 'Earbuds on the train, 85, 1h, 10\nGym class, 92, 45m, 3\nFriday gig, 100, 2.5h, 1' },
    { key: 'mode', label: 'Allowance', kind: 'select', def: 'adult', options: [{ value: 'adult', label: 'Adult: 1.6 Pa²·h (80 dBA for 40 h)' }, { value: 'sensitive', label: 'Sensitive / child: 0.51 Pa²·h (75 dBA for 40 h)' }] },
  ],
  presets: [
    { name: 'Commuter + gym + gig', values: { log: 'Earbuds on the train, 85, 1h, 10\nGym class, 92, 45m, 3\nFriday gig, 100, 2.5h, 1' } },
    { name: 'Gamer with headset', values: { log: 'Headset gaming, 88, 3h, 6\nYouTube, 75, 1h, 7' } },
    { name: 'Child with tablet', values: { log: 'Cartoons on headphones, 82, 1.5h, 7', mode: 'sensitive' } },
  ],
  references: [
    'ITU-T H.870 (2022) Guidelines for safe listening devices/systems.',
    'WHO (2019) Safe listening devices and systems: a WHO-ITU standard.',
  ],
  run(v) {
    const { s, errors } = parseSessions(v.log as string);
    if (!s.length) throw new InputError(errors[0] ?? 'Add at least one listening session.');
    const week = s.reduce((t, x) => t + x.hours * x.perWeek, 0);
    if (week > 168) throw new InputError(`The sessions add up to ${week.toFixed(0)} h; a week has 168.`);
    const allowance = WEEKLY_ALLOWANCE[v.mode as 'adult' | 'sensitive'];
    const parts = s.map((x) => ({ ...x, dose: paSqHours(x.level, x.hours * x.perWeek) }));
    const total = parts.reduce((t, p) => t + p.dose, 0);
    const pct = (100 * total) / allowance;
    const cut = pct > 100 ? 10 * Math.log10(pct / 100) : 0;
    const top = parts.reduce((m, p) => (p.dose > m.dose ? p : m), parts[0]);
    const curve: [number, number][] = [];
    for (let L = 70; L <= 110; L += 1) curve.push([L, Math.log10(weeklyHoursAllowed(L, allowance))]);
    return {
      headline: `${fmt(pct, 0)}% of the weekly allowance${pct > 100 ? `; turn everything down ${fmt(cut)} dB to fit` : ''}. ${top.name} is ${fmt((100 * top.dose) / total, 0)}% of it.`,
      stats: [
        { label: 'Weekly dose', value: fmt(pct, 0), unit: '%', tone: pct > 100 ? 'bad' : pct > 50 ? 'warn' : 'good' },
        { label: 'Sound dose', value: fmt(total, 2), unit: 'Pa²·h', note: `allowance ${allowance}` },
        { label: 'Volume cut to fit', value: fmt(cut), unit: 'dB' },
        { label: 'At 100 dBA, allowed', value: fmtHours(weeklyHoursAllowed(100, allowance)), note: 'per week' },
      ],
      charts: [
        { title: 'Weekly time allowed by level (log hours)', type: 'line', xLabel: 'Level (dBA)', yLabel: 'log10 hours per week', series: [
          { name: 'Allowance', points: curve, color: 0 },
          { name: 'Your sessions', points: parts.map((p) => [p.level, Math.log10(p.hours * p.perWeek)]), kind: 'dots', color: 3, marker: 'dot' },
        ] },
        { title: 'Share of the week’s dose', type: 'bar', xLabel: 'Session', yLabel: '% of allowance', series: [], bars: parts.map((p) => ({ label: p.name.slice(0, 14), value: (100 * p.dose) / allowance, color: p === top ? 3 : 0 })) },
      ],
      tables: [{ title: 'Sessions', columns: ['Session', 'dBA', 'Hours/week', 'Pa²·h', '% allowance', 'Max hours/week at this level'],
        rows: parts.map((p) => [p.name, fmt(p.level, 0), fmt(p.hours * p.perWeek, 2), fmt(p.dose, 3), fmt((100 * p.dose) / allowance, 1), fmtHours(weeklyHoursAllowed(p.level, allowance))]) }],
      steps: [
        'Pressure from level: p = 20 µPa · 10^(L/20); dose of one session = p² · hours.',
        ...parts.slice(0, 5).map((p) => `${p.name}: (${fmt(20e-6 * Math.pow(10, p.level / 20), 3)} Pa)² × ${fmt(p.hours * p.perWeek, 2)} h = ${fmt(p.dose, 3)} Pa²·h.`),
        `Total ${fmt(total, 3)} Pa²·h ÷ ${allowance} Pa²·h = ${fmt(pct, 0)}%.`,
        pct > 100 ? `Turning every source down by Δ = 10·log10(${fmt(pct / 100, 2)}) = ${fmt(cut)} dB brings the week to exactly 100%.` : 'Inside the allowance; no cut needed.',
      ],
      method: 'Dose in Pa²·h adds linearly across very different activities, which is why the standard uses it instead of averaging decibels. The adult allowance equals 80 dBA for 40 hours a week.',
      formula: 'E = Σ (p0·10^(L_i/20))² · t_i,  dose% = 100·E / 1.6 Pa²·h',
      limits: [...errors, 'Headphone levels are hard to know without a coupler measurement; many phones now estimate them in their health settings.', 'The allowance is a population limit, not a guarantee for an individual.'],
      next: [{ tool: 'agenorms', label: 'Compare a hearing test with others your age', values: {} }],
      data: { pct, total },
    };
  },
};
