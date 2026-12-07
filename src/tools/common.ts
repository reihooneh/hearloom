// Shared building blocks for tool definitions: standard parameters, number
// formatting and the audiogram chart every "understand" and "fit" tool uses.

import { AudiogramData, AudiogramParam, Chart, SelectParam, SAMPLE_AUDIOGRAMS, Series, earArrays, NumberParam } from '../core/schema';

export const fmt = (x: number, dp = 1): string => {
  if (!Number.isFinite(x)) return x > 0 ? '∞' : x < 0 ? '−∞' : '—';
  return x.toFixed(dp).replace('-', '−');
};
export const fmtHours = (h: number): string => {
  if (!Number.isFinite(h)) return '∞';
  if (h >= 48) return `${fmt(h / 24, 1)} days`;
  if (h >= 1) return `${Math.floor(h)} h ${Math.round((h % 1) * 60)} min`;
  if (h * 60 >= 1) return `${fmt(h * 60, 0)} min`;
  return `${fmt(h * 3600, 0)} s`;
};

export const audiogramParam = (def = SAMPLE_AUDIOGRAMS.presby.text): AudiogramParam => ({
  key: 'aud',
  label: 'Audiogram (dB HL)',
  kind: 'audiogram',
  def,
  help: 'Right then left ear. Edit the table, or paste “R 500:20 1000:30 …; L …”. Prefix bone conduction with b, like b1000:10.',
});

export const earParam = (def: 'better' | 'R' | 'L' = 'R'): SelectParam => ({
  key: 'ear',
  label: 'Ear',
  kind: 'select',
  def,
  options: [
    { value: 'R', label: 'Right' },
    { value: 'L', label: 'Left' },
    ...(def === 'better' ? [{ value: 'better', label: 'Better ear' }] : []),
  ],
});

export const seedParam: NumberParam = { key: 'seed', label: 'Random seed', kind: 'number', min: 1, max: 99999, step: 1, def: 7, help: 'Same seed, same result: every simulation is reproducible.' };

export const presetAudiograms = (keys: string[]) => keys.map((k) => ({ name: SAMPLE_AUDIOGRAMS[k].label, values: { aud: SAMPLE_AUDIOGRAMS[k].text } }));

export const AUD_TICKS = [250, 500, 1000, 2000, 4000, 8000];
export const AUD_TICK_LABELS = ['250', '500', '1k', '2k', '4k', '8k'];

/** Standard clinical audiogram: log frequency, inverted dB HL, O right, X left, < > bone. */
export function audiogramChart(a: AudiogramData, title = 'Audiogram', extra: Series[] = []): Chart {
  const series: Series[] = [];
  const add = (m: Map<number, number>, name: string, color: number, marker: Series['marker'], dashed = false) => {
    if (!m.size) return;
    const { f, y } = earArrays(m);
    series.push({ name, points: f.map((x, i) => [x, y[i]]), color, marker, dashed, kind: 'line' });
  };
  add(a.right.ac, 'Right air (O)', 0, 'O');
  add(a.left.ac, 'Left air (X)', 1, 'X');
  add(a.right.bc, 'Right bone (<)', 0, '<', true);
  add(a.left.bc, 'Left bone (>)', 1, '>', true);
  return {
    title,
    type: 'audiogram',
    xLabel: 'Frequency (Hz)',
    yLabel: 'Hearing level (dB HL)',
    xLog: true,
    yInvert: true,
    xDomain: [180, 11000],
    yDomain: [-10, 120],
    xTicks: AUD_TICKS,
    xTickLabels: AUD_TICK_LABELS,
    series: [...series, ...extra],
    bands: [
      { from: -10, to: 20, label: 'normal', tone: 'good' },
      { from: 20, to: 35, label: 'mild', tone: 'info' },
      { from: 35, to: 65, label: 'moderate', tone: 'warn' },
      { from: 65, to: 120, label: 'severe+', tone: 'bad' },
    ],
  };
}

export function pickEar(a: AudiogramData, ear: string, betterBy?: (m: Map<number, number>) => number) {
  if (ear === 'L' && a.left.ac.size) return { ear: a.left, name: 'left' };
  if (ear === 'better' && a.left.ac.size && a.right.ac.size && betterBy) {
    return betterBy(a.left.ac) < betterBy(a.right.ac) ? { ear: a.left, name: 'left (better)' } : { ear: a.right, name: 'right (better)' };
  }
  if (a.right.ac.size) return { ear: a.right, name: 'right' };
  return { ear: a.left, name: 'left' };
}
