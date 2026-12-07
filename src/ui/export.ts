// Exports: CSV (with spreadsheet formula-injection guarding), JSON and PNG.
import { Result, Table, Values } from '../core/schema';
import { download } from './dom';
import { writeWav } from '../core/signals';

export function csvCell(v: string | number): string {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`; // neutralise spreadsheet formulas
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function tablesToCsv(tables: Table[]): string {
  return tables.map((t) => [csvCell(t.title), t.columns.map(csvCell).join(','), ...t.rows.map((r) => r.map(csvCell).join(','))].join('\r\n')).join('\r\n\r\n');
}

export function exportCsv(id: string, r: Result): void {
  const stats: Table = { title: 'Summary', columns: ['Quantity', 'Value', 'Unit'], rows: r.stats.map((s) => [s.label, s.value, s.unit ?? '']) };
  download(`hearloom-${id}.csv`, tablesToCsv([stats, ...r.tables]), 'text/csv');
}

export function exportJson(id: string, values: Values, r: Result): void {
  const { audio: _a, data: _d, ...rest } = r;
  void _a; void _d;
  download(`hearloom-${id}.json`, JSON.stringify({ tool: id, inputs: values, result: rest, generated: new Date().toISOString() }, null, 2), 'application/json');
}

export function exportWav(name: string, samples: Float32Array, fs: number): void {
  download(`${name}.wav`, writeWav(samples, fs), 'audio/wav');
}

export function exportPng(name: string, svg: SVGSVGElement): void {
  const xml = new XMLSerializer().serializeToString(svg);
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' }));
  const img = new Image();
  img.onload = () => {
    const vb = svg.viewBox.baseVal;
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = vb.width * scale;
    canvas.height = vb.height * scale;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    canvas.toBlob((b) => { if (b) download(`${name}.png`, b, 'image/png'); }, 'image/png');
  };
  img.src = url;
}
