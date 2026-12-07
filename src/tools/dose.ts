import { Tool, InputError } from '../core/schema';
import { dose as computeDose, lex8h, parseActivities, CRITERIA, Criterion, allowedHours } from '../core/exposure';
import { fmt, fmtHours } from './common';

export const dose: Tool = {
  id: 'dose',
  title: 'Daily noise dose',
  category: 'measure',
  icon: '◔',
  problem: 'Is today’s mix of noisy jobs over the limit, and which one uses up the allowance?',
  technique: 'Equal-energy dose accounting under NIOSH (3 dB exchange) or OSHA (5 dB) criteria, time-weighted average and ISO 9612 LEX,8h.',
  keywords: ['dose', 'exposure', 'TWA', 'NIOSH', 'OSHA', 'workplace', 'occupational', 'LEX', '85 dB'],
  params: [
    { key: 'log', label: 'Activities (name, dBA, duration)', kind: 'text', rows: 6, maxLen: 2000, def: 'Leaf blower, 94, 45m\nLawnmower, 92, 1.5h\nTruck cab, 78, 2h\nWorkshop grinder, 98, 20m\nBreak room, 60, 1h', placeholder: 'Grinder, 98, 20m' },
    { key: 'crit', label: 'Criterion', kind: 'select', def: 'niosh', options: [{ value: 'niosh', label: CRITERIA.niosh.label }, { value: 'osha', label: CRITERIA.osha.label }] },
  ],
  presets: [
    { name: 'Groundskeeper’s day', values: { log: 'Leaf blower, 94, 45m\nLawnmower, 92, 1.5h\nTruck cab, 78, 2h\nWorkshop grinder, 98, 20m\nBreak room, 60, 1h' } },
    { name: 'Café barista', values: { log: 'Coffee grinder, 88, 30m\nMilk steaming, 84, 1.5h\nBusy service, 76, 5h' } },
    { name: 'Gig night', values: { log: 'Sound check, 95, 1h\nGig, 102, 2h\nBar after, 85, 1h' } },
  ],
  references: [
    'NIOSH (1998). Criteria for a Recommended Standard: Occupational Noise Exposure. DHHS (NIOSH) Pub. 98-126.',
    'OSHA 29 CFR 1910.95, Occupational noise exposure, Appendix A.',
    'ISO 9612:2009 Acoustics – Determination of occupational noise exposure – Engineering method.',
  ],
  run(v) {
    const { acts, errors } = parseActivities(v.log as string);
    if (!acts.length) throw new InputError(errors[0] ?? 'Add at least one activity.');
    const day = acts.reduce((t, a) => t + a.hours, 0);
    if (day > 24) throw new InputError(`The activities add up to ${day.toFixed(1)} h; a day has 24.`);
    const c = v.crit as Criterion;
    const r = computeDose(c, acts);
    const lex = lex8h(acts);
    const top = r.parts.reduce((m, p) => (p.dose > m.dose ? p : m), r.parts[0]);
    const k = CRITERIA[c];
    // cumulative dose through the day, activities in the order given
    let t = 0, d = 0;
    const pts: [number, number][] = [[0, 0]];
    acts.forEach((a, i) => { t += a.hours; d += r.parts[i].dose; pts.push([t, d]); });
    const remainingAt = (L: number) => Math.max(0, (1 - r.dose / 100) * allowedHours(c, L));
    return {
      headline: `${fmt(r.dose, 0)}% of the ${c.toUpperCase()} daily dose${r.dose > 100 ? ' — over the limit' : ''}; ${top.name} uses ${fmt((100 * top.dose) / Math.max(r.dose, 1e-9), 0)}% of it.`,
      stats: [
        { label: 'Dose', value: fmt(r.dose, 0), unit: '%', tone: r.dose > 100 ? 'bad' : r.dose > 50 ? 'warn' : 'good', note: '50% is the usual action level' },
        { label: 'TWA (8 h)', value: fmt(r.twa), unit: 'dBA' },
        { label: 'LEX,8h', value: fmt(lex), unit: 'dBA', note: 'ISO 9612, 3 dB rule' },
        { label: 'Still allowed at 90 dBA', value: fmtHours(remainingAt(90)) },
      ],
      charts: [
        { title: 'Dose building up through the day', type: 'line', xLabel: 'Hours', yLabel: 'Dose (%)', series: [{ name: 'Cumulative dose', points: pts, kind: 'line', color: 0 }, { name: '100% limit', points: [[0, 100], [Math.max(t, 1), 100]], dashed: true, color: 3 }] },
        { title: 'Share of the dose by activity', type: 'bar', xLabel: 'Activity', yLabel: 'Dose (%)', series: [], bars: r.parts.map((p) => ({ label: p.name.slice(0, 14), value: p.dose, color: p === top ? 3 : 0 })) },
      ],
      tables: [{ title: 'Activities', columns: ['Activity', 'dBA', 'Duration', 'Allowed', 'Dose'], rows: acts.map((a, i) => [a.name, fmt(a.level, 0), fmtHours(a.hours), fmtHours(r.parts[i].allowed), `${fmt(r.parts[i].dose, 1)}%`]) }],
      steps: [
        `Allowed time at level L: T = 8 h / 2^((L − ${k.level}) / ${k.exchange}).`,
        ...acts.slice(0, 6).map((a, i) => `${a.name}: ${fmtHours(a.hours)} at ${a.level} dBA, allowed ${fmtHours(r.parts[i].allowed)} → ${fmt(r.parts[i].dose, 1)}%.`),
        `Dose D = Σ C_i/T_i = ${fmt(r.dose, 1)}%.`,
        `TWA = ${k.level} + ${fmt(k.exchange / Math.log10(2), 2)}·log10(D/100) = ${fmt(r.twa)} dBA.`,
        `LEX,8h = 10·log10[(1/8)·Σ t_i·10^(L_i/10)] = ${fmt(lex)} dBA.`,
      ],
      method: `Each doubling of sound energy (3 dB) halves the safe time under NIOSH’s equal-energy rule; OSHA allows 5 dB per halving, which is less protective. ${c === 'osha' ? 'Levels below 90 dBA are not counted under the OSHA PEL.' : 'All levels at or above 80 dBA count.'}`,
      formula: 'D = 100·Σ C_i / T_i,   T_i = 8 / 2^((L_i − L_c)/q)',
      limits: [
        ...errors,
        'Levels are assumed steady for each activity; impulsive noise (hammering, gunfire) needs LCpeak as well.',
        'A dose under 100% is not a guarantee: NIOSH estimates about 8% excess risk of hearing loss over a working life at 85 dBA.',
      ],
      next: [{ tool: 'protector', label: 'Check whether a protector brings the loudest job under 85 dBA', values: {} }],
      data: r,
    };
  },
};
