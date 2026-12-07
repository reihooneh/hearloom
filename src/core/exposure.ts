// Noise exposure: occupational dose (NIOSH REL, OSHA PEL, ISO 9612 LEX,8h),
// recreational weekly sound dose (WHO/ITU-T H.870) and hearing protector
// attenuation by the ISO 4869-2 octave-band method.

import { db, fromDb, pascalOf } from './math';

export type Criterion = 'niosh' | 'osha';
export const CRITERIA: Record<Criterion, { label: string; level: number; exchange: number; threshold: number }> = {
  niosh: { label: 'NIOSH REL (85 dBA, 3 dB exchange)', level: 85, exchange: 3, threshold: 80 },
  osha: { label: 'OSHA PEL (90 dBA, 5 dB exchange)', level: 90, exchange: 5, threshold: 90 },
};

/** Hours allowed at level L (dBA) before 100% dose. */
export function allowedHours(c: Criterion, L: number): number {
  const k = CRITERIA[c];
  return 8 / Math.pow(2, (L - k.level) / k.exchange);
}

export interface Activity { name: string; level: number; hours: number }

export function dose(c: Criterion, acts: Activity[]): { dose: number; twa: number; parts: { name: string; dose: number; allowed: number }[] } {
  const k = CRITERIA[c];
  const parts = acts.map((a) => {
    const allowed = allowedHours(c, a.level);
    return { name: a.name, allowed, dose: a.level < k.threshold ? 0 : (100 * a.hours) / allowed };
  });
  const total = parts.reduce((s, p) => s + p.dose, 0);
  const twa = total > 0 ? k.level + (k.exchange / Math.log10(2)) * Math.log10(total / 100) : -Infinity;
  return { dose: total, twa, parts };
}

/** ISO 9612 daily noise exposure level normalised to 8 hours. */
export function lex8h(acts: Activity[]): number {
  const e = acts.reduce((s, a) => s + a.hours * fromDb(a.level), 0);
  return e > 0 ? db(e / 8) : -Infinity;
}

/** Parse "name, level, hours" lines. Bounded: ≤ 40 lines, 30–140 dBA, 0–24 h each, ≤ 24 h total. */
export function parseActivities(text: string): { acts: Activity[]; errors: string[] } {
  const acts: Activity[] = [];
  const errors: string[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (lines.length > 40) errors.push('Only the first 40 lines are used.');
  for (const [i, line] of lines.slice(0, 40).entries()) {
    const parts = line.split(',').map((p) => p.trim());
    if (parts.length !== 3) { errors.push(`Line ${i + 1}: write “name, dBA, hours”.`); continue; }
    const name = parts[0].slice(0, 40) || `Activity ${i + 1}`;
    const level = Number(parts[1].replace(/dba?$/i, ''));
    const hrs = parseDuration(parts[2]);
    if (!Number.isFinite(level) || level < 30 || level > 140) { errors.push(`Line ${i + 1}: level must be 30–140 dBA.`); continue; }
    if (hrs === null || hrs <= 0 || hrs > 24) { errors.push(`Line ${i + 1}: duration must be like 2h, 45m or 1.5.`); continue; }
    acts.push({ name, level, hours: hrs });
  }
  const total = acts.reduce((s, a) => s + a.hours, 0);
  if (total > 24) errors.push(`The activities add up to ${total.toFixed(1)} h, more than a day.`);
  return { acts, errors };
}
export function parseDuration(s: string): number | null {
  const t = s.toLowerCase().replace(/\s+/g, '');
  let m = /^(\d{1,2}(?:\.\d+)?)h?$/.exec(t);
  if (m) return Number(m[1]);
  m = /^(\d{1,4})m(?:in)?$/.exec(t);
  if (m) return Number(m[1]) / 60;
  m = /^(\d{1,2})h(\d{1,2})m?$/.exec(t);
  if (m) return Number(m[1]) + Number(m[2]) / 60;
  return null;
}

// --------------------- WHO / ITU-T H.870 weekly sound dose ---------------------
export const WEEKLY_ALLOWANCE = { adult: 1.6, sensitive: 0.51 }; // Pa²·h per 7 days
/** Sound dose in Pa²·h for `hours` at `level` dBA. */
export const paSqHours = (level: number, hours: number): number => pascalOf(level) ** 2 * hours;
/** Hours per week at `level` that use the whole allowance. */
export const weeklyHoursAllowed = (level: number, allowance: number): number => allowance / pascalOf(level) ** 2;

// ------------------- Hearing protectors: ISO 4869-2 octave band -------------------
export const OCT_F = [63, 125, 250, 500, 1000, 2000, 4000, 8000];
export const A_OCT = [-26.2, -16.1, -8.6, -3.2, 0, 1.2, 1.0, -1.1];
export interface Protector { label: string; mean: number[]; sd: number[]; nrr: number; snr: number }
// Illustrative typical values (not any brand); mean and SD of attenuation in dB.
export const PROTECTORS: Record<string, Protector> = {
  foam: { label: 'Foam earplug, deep insertion (typical)', mean: [29, 31, 33, 36, 35, 36, 42, 44], sd: [6, 6, 6, 6, 5, 4, 4, 5], nrr: 29, snr: 34 },
  foamShallow: { label: 'Foam earplug, shallow insertion', mean: [12, 13, 15, 18, 22, 28, 32, 30], sd: [7, 7, 7, 7, 6, 5, 6, 7], nrr: 29, snr: 34 },
  muff: { label: 'Passive earmuff (typical)', mean: [12, 16, 22, 30, 34, 33, 37, 36], sd: [3, 3, 3, 3, 3, 3, 3, 4], nrr: 25, snr: 30 },
  musician: { label: 'Flat musician earplug (typical)', mean: [14, 15, 16, 16, 17, 18, 19, 20], sd: [4, 4, 4, 4, 4, 4, 4, 5], nrr: 12, snr: 18 },
  double: { label: 'Foam plug + earmuff (capped by bone conduction)', mean: [34, 38, 42, 45, 42, 41, 45, 46], sd: [5, 5, 5, 5, 5, 4, 4, 5], nrr: 33, snr: 38 },
};

/** Protected A-weighted level by the octave-band method with protection factor α (z-score). */
export function protectedLevel(bandLevels: number[], p: Protector, alpha: number): { la: number; laProtected: number; perBand: { f: number; apv: number; out: number }[] } {
  const perBand = OCT_F.map((f, i) => {
    const apv = p.mean[i] - alpha * p.sd[i];
    return { f, apv, out: bandLevels[i] + A_OCT[i] - apv };
  });
  return {
    la: db(bandLevels.reduce((s, L, i) => s + fromDb(L + A_OCT[i]), 0)),
    laProtected: db(perBand.reduce((s, b) => s + fromDb(b.out), 0)),
    perBand,
  };
}
/** OSHA's NRR derating for A-weighted measurements: (NRR - 7) / 2. */
export const nrrDerated = (la: number, nrr: number): number => la - (nrr - 7) / 2;
