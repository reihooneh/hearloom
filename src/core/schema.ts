// The contract every tool implements, plus strict validation of inputs.
// Inputs reach tools only through `validate`, whether they come from the
// form, a preset or a shared URL, so every bound is enforced in one place.

export type ParamKind = 'number' | 'select' | 'audiogram' | 'text' | 'toggle';

export interface ParamBase { key: string; label: string; help?: string }
export interface NumberParam extends ParamBase { kind: 'number'; min: number; max: number; step: number; def: number; unit?: string }
export interface SelectParam extends ParamBase { kind: 'select'; options: { value: string; label: string }[]; def: string }
export interface AudiogramParam extends ParamBase { kind: 'audiogram'; def: string; bone?: boolean }
export interface TextParam extends ParamBase { kind: 'text'; def: string; maxLen: number; rows: number; placeholder?: string }
export interface ToggleParam extends ParamBase { kind: 'toggle'; def: boolean }
export type Param = NumberParam | SelectParam | AudiogramParam | TextParam | ToggleParam;

export type Values = Record<string, number | string | boolean>;

export type Tone = 'good' | 'warn' | 'bad' | 'info';
export interface Stat { label: string; value: string; unit?: string; tone?: Tone; note?: string }

export interface Series { name: string; points: [number, number][]; kind?: 'line' | 'step' | 'dots' | 'area'; dashed?: boolean; color?: number; marker?: 'O' | 'X' | '<' | '>' | 'dot' }
export interface Chart {
  title: string;
  type: 'line' | 'bar' | 'audiogram';
  xLabel: string;
  yLabel: string;
  xLog?: boolean;
  yInvert?: boolean;
  xDomain?: [number, number];
  yDomain?: [number, number];
  series: Series[];
  bars?: { label: string; value: number; color?: number }[];
  bands?: { from: number; to: number; label: string; tone: Tone }[]; // horizontal y-bands
  xTicks?: number[];
  xTickLabels?: string[];
}
export interface Table { title: string; columns: string[]; rows: (string | number)[][] }
export interface AudioClip { label: string; fs: number; samples: Float32Array }
export interface Chain { tool: string; label: string; values: { [k: string]: string | number | boolean | undefined } }

export interface Result {
  headline: string;
  stats: Stat[];
  charts: Chart[];
  tables: Table[];
  steps: string[];
  method: string;
  formula?: string;
  limits: string[];
  audio?: AudioClip[];
  next?: Chain[];
  data?: unknown;
}

export interface Ctx { upload?: { fs: number; samples: Float64Array; name: string } }

export interface Tool {
  id: string;
  title: string;
  category: CategoryId;
  icon: string;
  problem: string;
  technique: string;
  keywords: string[];
  params: Param[];
  presets: { name: string; values: Values }[];
  references: string[];
  acceptsWav?: boolean;
  run(v: Values, ctx?: Ctx): Result;
}

export type CategoryId = 'measure' | 'protect' | 'test' | 'understand' | 'fit';
export const CATEGORIES: { id: CategoryId; title: string; blurb: string }[] = [
  { id: 'measure', title: 'Measure sound', blurb: 'Turn a recording or a day into honest decibels.' },
  { id: 'protect', title: 'Protect hearing', blurb: 'How much is too much, and does the earplug work?' },
  { id: 'test', title: 'Test hearing', blurb: 'The procedures behind a hearing test, run and checked.' },
  { id: 'understand', title: 'Understand an audiogram', blurb: 'What the chart says about everyday listening.' },
  { id: 'fit', title: 'Fit and simulate', blurb: 'From an audiogram to a hearing-aid setting you can listen to.' },
];

export class InputError extends Error {}

const STD_KEYS = /^[a-z][a-zA-Z0-9]{0,23}$/;

/**
 * Validate a raw bag of values (strings from a URL or form) against a
 * schema. Unknown keys are dropped, numbers must be finite and inside
 * bounds (out-of-range values are rejected with a message, not silently
 * clamped), selects must be listed options and text is length-capped.
 */
export function validate(params: Param[], raw: Record<string, unknown>): { values: Values; errors: string[] } {
  const values: Values = {};
  const errors: string[] = [];
  for (const p of params) {
    if (!STD_KEYS.test(p.key)) throw new Error(`bad key ${p.key}`);
    const r = Object.prototype.hasOwnProperty.call(raw, p.key) ? raw[p.key] : undefined;
    switch (p.kind) {
      case 'number': {
        if (r === undefined || r === '') { values[p.key] = p.def; break; }
        const s = String(r).trim();
        if (s.length > 24 || !/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) {
          errors.push(`${p.label}: “${s.slice(0, 24)}” is not a number.`);
          values[p.key] = p.def;
          break;
        }
        const n = Number(s);
        if (!Number.isFinite(n) || n < p.min || n > p.max) {
          errors.push(`${p.label}: must be between ${p.min} and ${p.max}${p.unit ? ' ' + p.unit : ''}.`);
          values[p.key] = p.def;
        } else values[p.key] = n;
        break;
      }
      case 'select': {
        const s = r === undefined ? p.def : String(r);
        if (p.options.some((o) => o.value === s)) values[p.key] = s;
        else { errors.push(`${p.label}: unknown option.`); values[p.key] = p.def; }
        break;
      }
      case 'toggle': {
        values[p.key] = r === undefined ? p.def : r === true || r === '1' || r === 'true';
        break;
      }
      case 'text': {
        const s = r === undefined ? p.def : String(r);
        if (s.length > p.maxLen) { errors.push(`${p.label}: longer than ${p.maxLen} characters.`); values[p.key] = p.def; }
        else values[p.key] = s;
        break;
      }
      case 'audiogram': {
        const s = r === undefined ? p.def : String(r);
        try {
          parseAudiogram(s);
          values[p.key] = s;
        } catch (e) {
          errors.push(`${p.label}: ${(e as Error).message}`);
          values[p.key] = p.def;
        }
        break;
      }
    }
  }
  return { values, errors };
}

// ------------------------------ Audiograms ------------------------------
export const AUDIO_FREQS = [125, 250, 500, 750, 1000, 1500, 2000, 3000, 4000, 6000, 8000];
export interface EarData { ac: Map<number, number>; bc: Map<number, number> }
export interface AudiogramData { right: EarData; left: EarData }

/**
 * Compact audiogram text: `R 250:20 500:25 ... ; L 250:15 ...` with optional
 * bone conduction as `b500:10`. Thresholds -10..120 dB HL in 5 dB steps.
 */
export function parseAudiogram(s: string): AudiogramData {
  if (s.length > 600) throw new Error('audiogram text is too long.');
  const out: AudiogramData = { right: { ac: new Map(), bc: new Map() }, left: { ac: new Map(), bc: new Map() } };
  const parts = s.split(';').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > 2) throw new Error('give one or two ears, like “R 500:20 1000:30; L …”.');
  for (const part of parts) {
    const m = /^([RL])\s+(.*)$/i.exec(part);
    if (!m) throw new Error('each ear must start with R or L.');
    const ear = m[1].toUpperCase() === 'R' ? out.right : out.left;
    if (ear.ac.size) throw new Error('an ear is listed twice.');
    const pts = m[2].split(/[\s,]+/).filter(Boolean);
    if (pts.length > 24) throw new Error('too many points.');
    for (const t of pts) {
      const mm = /^(b?)(\d{3,4}):(-?\d{1,3})$/i.exec(t);
      if (!mm) throw new Error(`“${t.slice(0, 12)}” should look like 1000:35.`);
      const f = Number(mm[2]);
      const db = Number(mm[3]);
      if (!AUDIO_FREQS.includes(f)) throw new Error(`${f} Hz is not an audiometric frequency.`);
      if (db < -10 || db > 120) throw new Error('thresholds must be -10 to 120 dB HL.');
      (mm[1] ? ear.bc : ear.ac).set(f, db);
    }
    if (ear.ac.size < 3) throw new Error('each ear needs at least three air-conduction points.');
  }
  return out;
}

export function earString(e: EarData, tag: 'R' | 'L'): string {
  const ac = [...e.ac.entries()].sort((a, b) => a[0] - b[0]).map(([f, d]) => `${f}:${d}`);
  const bc = [...e.bc.entries()].sort((a, b) => a[0] - b[0]).map(([f, d]) => `b${f}:${d}`);
  return `${tag} ${[...ac, ...bc].join(' ')}`;
}
export function audiogramString(a: AudiogramData): string {
  const parts: string[] = [];
  if (a.right.ac.size) parts.push(earString(a.right, 'R'));
  if (a.left.ac.size) parts.push(earString(a.left, 'L'));
  return parts.join('; ');
}

/** Sorted arrays of (frequency, threshold) for interpolation. */
export function earArrays(m: Map<number, number>): { f: number[]; y: number[] } {
  const e = [...m.entries()].sort((a, b) => a[0] - b[0]);
  return { f: e.map((p) => p[0]), y: e.map((p) => p[1]) };
}

export const SAMPLE_AUDIOGRAMS: Record<string, { label: string; text: string }> = {
  normal: { label: 'Normal hearing', text: 'R 250:10 500:5 1000:5 2000:10 4000:10 8000:15; L 250:10 500:10 1000:5 2000:5 4000:15 8000:15' },
  presby: { label: 'Age-related, sloping (70 y)', text: 'R 250:20 500:25 1000:30 2000:45 3000:55 4000:60 8000:75; L 250:20 500:25 1000:35 2000:45 3000:55 4000:65 8000:75' },
  noise: { label: 'Noise notch at 4 kHz', text: 'R 250:10 500:10 1000:15 2000:20 3000:40 4000:55 6000:45 8000:25; L 250:10 500:15 1000:15 2000:25 3000:45 4000:60 6000:50 8000:30' },
  conductive: { label: 'Conductive (glue ear)', text: 'R 250:40 500:40 1000:35 2000:30 4000:35 8000:40 b250:5 b500:10 b1000:5 b2000:10 b4000:10; L 250:10 500:10 1000:10 2000:10 4000:15 8000:15' },
  cookie: { label: 'Cookie-bite (mid-frequency)', text: 'R 250:20 500:35 1000:50 2000:50 4000:35 8000:25; L 250:20 500:35 1000:45 2000:50 4000:35 8000:20' },
  asym: { label: 'Asymmetric (refer)', text: 'R 250:10 500:10 1000:10 2000:15 4000:20 8000:20; L 250:20 500:30 1000:45 2000:55 4000:60 8000:65' },
  severe: { label: 'Severe, flat', text: 'R 250:70 500:70 1000:75 2000:75 4000:80 8000:85; L 250:65 500:70 1000:70 2000:75 4000:80 8000:85' },
};
