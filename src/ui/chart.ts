// A small SVG chart renderer for line, bar and audiogram charts. Colours are
// resolved from the theme at draw time and written as attributes, so an
// exported PNG looks exactly like the page. All text is escaped.

import { Chart, Series } from '../core/schema';
import { esc, h } from './dom';

let W = 640, H = 340;
let clipSeq = 0;
const M = { l: 60, r: 18, t: 14, b: 50 };

export function palette(): { series: string[]; ink: string; muted: string; grid: string; bg: string; band: Record<string, string> } {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string, d: string) => cs.getPropertyValue(n).trim() || d;
  return {
    series: [0, 1, 2, 3, 4].map((i) => v(`--c${i}`, ['#c4452f', '#2f5d9e', '#1f7a6d', '#7a2e63', '#8a7d6b'][i])),
    ink: v('--ink', '#2b1d2a'),
    muted: v('--muted', '#6d5a66'),
    grid: v('--grid', '#e8dccd'),
    bg: v('--card', '#fffaf3'),
    band: { good: v('--band-good', '#e3f1ea'), info: v('--band-info', '#eef1f8'), warn: v('--band-warn', '#fbefd9'), bad: v('--band-bad', '#f8e1de') },
  };
}

function niceTicks(lo: number, hi: number, n = 5): number[] {
  if (!(hi > lo)) { hi = lo + 1; }
  const raw = (hi - lo) / n;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  const end = Math.ceil(hi / step - 1e-9) * step;
  for (let t = Math.floor(lo / step + 1e-9) * step; t <= end + step * 1e-9; t += step) out.push(Math.round(t / step) * step);
  return out;
}
const tickText = (t: number): string => {
  const a = Math.abs(t);
  if (a >= 10000) return `${t / 1000}k`;
  if (a >= 100 || Number.isInteger(t)) return String(Math.round(t * 100) / 100).replace('-', '−');
  return t.toFixed(a < 1 ? 2 : 1).replace('-', '−');
};

export function renderChart(c: Chart): { figure: HTMLElement; svg: SVGSVGElement } {
  // narrow screens get a narrower drawing so text stays readable when scaled
  const narrow = typeof window !== 'undefined' && window.innerWidth < 640;
  W = narrow ? 420 : 640;
  H = narrow ? 320 : 340;
  const pal = palette();
  const pw = W - M.l - M.r, ph = H - M.t - M.b;
  let body = '';
  const text = (x: number, y: number, s: string, attrs = '') => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" fill="${pal.muted}" font-size="12" font-family="IBM Plex Mono, monospace" ${attrs}>${esc(s)}</text>`;

  if (c.type === 'bar') {
    const bars = c.bars ?? [];
    const vals = bars.map((b) => b.value);
    let lo = Math.min(0, ...vals), hi = Math.max(1e-9, ...vals);
    if (c.yDomain) [lo, hi] = c.yDomain;
    const pad = (hi - lo) * 0.08;
    const yt = niceTicks(lo < 0 ? lo - pad : lo, hi + pad);
    const y0 = yt[0], y1 = yt[yt.length - 1];
    const Y = (v: number) => M.t + ph - ((v - y0) / (y1 - y0)) * ph;
    for (const t of yt) {
      body += `<line x1="${M.l}" x2="${W - M.r}" y1="${Y(t).toFixed(1)}" y2="${Y(t).toFixed(1)}" stroke="${pal.grid}" stroke-width="1"/>`;
      body += text(M.l - 8, Y(t) + 4, tickText(t), 'text-anchor="end"');
    }
    const n = Math.max(1, bars.length);
    const bw = pw / n;
    const every = Math.ceil(n / (W < 500 ? 8 : 14));
    bars.forEach((b, i) => {
      const x = M.l + i * bw + bw * 0.15;
      const base = Y(Math.max(y0, Math.min(0, y1)));
      const yv = Y(Math.max(y0, Math.min(b.value, y1)));
      body += `<rect x="${x.toFixed(1)}" y="${Math.min(yv, base).toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${Math.max(0.5, Math.abs(yv - base)).toFixed(1)}" rx="3" fill="${pal.series[b.color ?? 0]}"><title>${esc(`${b.label}: ${b.value.toFixed(1)}`)}</title></rect>`;
      if (i % every === 0) {
        const room = Math.max(2, Math.floor((bw * every - 6) / 7.4));
        const lab = b.label.length > room ? b.label.slice(0, Math.max(1, room - 1)) + '…' : b.label;
        body += text(M.l + i * bw + bw / 2, H - M.b + 21, lab, 'text-anchor="middle"');
      }
    });
  } else {
    const pts = c.series.flatMap((s) => s.points);
    let [x0, x1] = c.xDomain ?? [Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0]))];
    let [ya, yb] = c.yDomain ?? [Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1]))];
    if (!Number.isFinite(x0) || !Number.isFinite(x1)) { x0 = 0; x1 = 1; }
    if (!Number.isFinite(ya) || !Number.isFinite(yb)) { ya = 0; yb = 1; }
    if (x1 <= x0) x1 = x0 + 1;
    if (!c.yDomain) { const pad = Math.max((yb - ya) * 0.08, 0.5); ya -= pad; yb += pad; }
    const yt = c.yDomain && c.type === 'audiogram' ? niceTicks(ya, yb, 7).filter((t) => t % 10 === 0) : niceTicks(ya, yb);
    const yLo = c.yDomain ? ya : yt[0], yHi = c.yDomain ? yb : yt[yt.length - 1];
    const lx = (x: number) => (c.xLog ? Math.log10(Math.max(x, 1e-9)) : x);
    const X = (x: number) => M.l + ((lx(x) - lx(x0)) / (lx(x1) - lx(x0))) * pw;
    const Y = (y: number) => {
      const f = (y - yLo) / (yHi - yLo);
      return c.yInvert ? M.t + f * ph : M.t + ph - f * ph;
    };
    for (const b of c.bands ?? []) {
      const ytop = Math.min(Y(b.from), Y(b.to)), hh = Math.abs(Y(b.to) - Y(b.from));
      body += `<rect x="${M.l}" y="${ytop.toFixed(1)}" width="${pw}" height="${hh.toFixed(1)}" fill="${pal.band[b.tone]}"/>`;
      if (hh > 16) body += `<text x="${(W - M.r - 6).toFixed(1)}" y="${(ytop + 13).toFixed(1)}" text-anchor="end" fill="${pal.muted}" font-size="10" font-family="IBM Plex Mono, monospace">${esc(b.label)}</text>`;
    }
    for (const t of yt) {
      if (t < Math.min(yLo, yHi) - 1e-9 || t > Math.max(yLo, yHi) + 1e-9) continue;
      body += `<line x1="${M.l}" x2="${W - M.r}" y1="${Y(t).toFixed(1)}" y2="${Y(t).toFixed(1)}" stroke="${pal.grid}" stroke-width="1"/>`;
      body += text(M.l - 8, Y(t) + 4, tickText(t), 'text-anchor="end"');
    }
    const xt = c.xTicks ?? (c.xLog ? [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].filter((t) => t >= x0 && t <= x1) : niceTicks(x0, x1, 6));
    const xl = c.xTickLabels ?? xt.map(tickText);
    let lastRight = -Infinity;
    xt.forEach((t, i) => {
      if (t < x0 - 1e-9 || t > x1 + 1e-9) return;
      const x = X(t);
      body += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${M.t}" y2="${M.t + ph}" stroke="${pal.grid}" stroke-width="1"/>`;
      const label = xl[i] ?? '';
      const half = (label.length * 7.3) / 2;
      if (x - half > lastRight + 4 && x + half <= W - 2 && x - half >= 2) {
        body += text(x, H - M.b + 21, label, 'text-anchor="middle"');
        lastRight = x + half;
      }
    });
    const clipId = `clip${++clipSeq}`;
    body += `<clipPath id="${clipId}"><rect x="${M.l}" y="${M.t}" width="${pw}" height="${ph}"/></clipPath>`;
    let g = '';
    c.series.forEach((s) => { g += seriesSvg(s, X, Y, pal.series[s.color ?? 0]); });
    body += `<g clip-path="url(#${clipId})">${g}</g>`;
  }
  body += `<rect x="${M.l}" y="${M.t}" width="${pw}" height="${ph}" fill="none" stroke="${pal.grid}"/>`;
  body += `<text x="${M.l + pw / 2}" y="${H - 8}" text-anchor="middle" fill="${pal.ink}" font-size="13" font-family="Atkinson Hyperlegible, sans-serif">${esc(c.xLabel)}</text>`;
  body += `<text x="16" y="${M.t + ph / 2}" text-anchor="middle" fill="${pal.ink}" font-size="13" font-family="Atkinson Hyperlegible, sans-serif" transform="rotate(-90 16 ${M.t + ph / 2})">${esc(c.yLabel.length > 34 ? c.yLabel.slice(0, 33) + '…' : c.yLabel)}</text>`;
  const svgNs = 'http://www.w3.org/2000/svg';
  const holder = document.createElement('div');
  holder.innerHTML = `<svg xmlns="${svgNs}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.title)}" class="chart-svg"><rect width="${W}" height="${H}" fill="${pal.bg}"/>${body}</svg>`;
  const svg = holder.firstElementChild as SVGSVGElement;
  const legendItems = c.type === 'bar' ? [] : c.series.map((s) => h('li', {}, h('span', { class: `swatch sw${s.color ?? 0}${s.dashed ? ' dashed' : ''}${s.kind === 'dots' ? ' dot' : ''}` }), s.name));
  const figure = h('figure', { class: 'chart' }, h('figcaption', { text: c.title }), svg, legendItems.length ? h('ul', { class: 'legend' }, legendItems) : null);
  return { figure, svg };
}

function seriesSvg(s: Series, X: (x: number) => number, Y: (y: number) => number, color: string): string {
  const p = s.points.filter((q) => Number.isFinite(q[0]) && Number.isFinite(q[1]));
  if (!p.length) return '';
  let out = '';
  if (s.kind !== 'dots') {
    let d = '';
    p.forEach(([x, y], i) => {
      if (s.kind === 'step' && i > 0) d += `H${X(x).toFixed(1)}V${Y(y).toFixed(1)}`;
      else d += `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(y).toFixed(1)}`;
    });
    out += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${s.dashed ? 1.6 : 2.2}" ${s.dashed ? 'stroke-dasharray="6 4"' : ''} stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  const mk = s.marker ?? (s.kind === 'dots' ? 'dot' : undefined);
  if (mk) {
    for (const [x, y] of p) {
      const cx = X(x), cy = Y(y);
      if (mk === 'O') out += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6" fill="none" stroke="${color}" stroke-width="2"/>`;
      else if (mk === 'X') out += `<path d="M${cx - 5},${cy - 5}L${cx + 5},${cy + 5}M${cx + 5},${cy - 5}L${cx - 5},${cy + 5}" stroke="${color}" stroke-width="2.2"/>`;
      else if (mk === '<') out += `<path d="M${cx + 2},${cy - 7}L${cx - 6},${cy}L${cx + 2},${cy + 7}" fill="none" stroke="${color}" stroke-width="2"/>`;
      else if (mk === '>') out += `<path d="M${cx - 2},${cy - 7}L${cx + 6},${cy}L${cx - 2},${cy + 7}" fill="none" stroke="${color}" stroke-width="2"/>`;
      else out += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4" fill="${color}"/>`;
    }
  }
  return out;
}
