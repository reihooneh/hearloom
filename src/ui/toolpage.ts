// One page renders any tool from its schema: inputs, presets, upload, the
// result (headline, stats, audio, charts, workflow links), the worked steps,
// method, limits, tables and references, plus share and export.

import { Tool, Values, validate, Result, CATEGORIES, Param } from '../core/schema';
import { MAX_WAV_BYTES } from '../core/signals';
import { h, clear, debounce } from './dom';
import { renderChart } from './chart';
import { audiogramEditor } from './audiogram-editor';
import { runTool } from './runner';
import { playClip, stop } from './audio';
import { exportCsv, exportJson, exportPng, exportWav } from './export';
import { liveThreshold, liveTinnitus } from './live';
import { toolById } from '../tools';
import { parseAudiogram } from '../core/schema';
import { dampingFromEar } from '../tools/cochlea';
import { at } from '../core/hearing';
import { greenwood, COCHLEA_LENGTH_MM } from '../core/cochlea';

export function toolHash(id: string, values: Record<string, unknown>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) continue;
    q.set(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
  }
  const s = q.toString();
  return `#/tool/${id}${s ? '?' + s : ''}`;
}

function field(p: Param, value: Values[string], onChange: () => void): { el: HTMLElement; read: () => string } {
  const id = `f-${p.key}`;
  const help = p.help ? h('small', { class: 'help', id: `${id}-help` }, p.help) : null;
  const described = p.help ? `${id}-help` : undefined;
  switch (p.kind) {
    case 'number': {
      const inp = h('input', { type: 'number', id, min: p.min, max: p.max, step: p.step, value: String(value), inputmode: 'decimal', 'aria-describedby': described, onchange: onChange, oninput: onChange });
      return { el: h('div', { class: 'field' }, h('label', { for: id }, p.label, p.unit ? h('span', { class: 'unit' }, ` (${p.unit})`) : null), inp, help), read: () => inp.value };
    }
    case 'select': {
      const sel = h('select', { id, 'aria-describedby': described, onchange: onChange }, p.options.map((o) => h('option', { value: o.value, selected: o.value === value }, o.label)));
      return { el: h('div', { class: 'field' }, h('label', { for: id }, p.label), sel, help), read: () => sel.value };
    }
    case 'toggle': {
      const cb = h('input', { type: 'checkbox', id, checked: value === true, onchange: onChange });
      return { el: h('div', { class: 'field toggle' }, cb, h('label', { for: id }, p.label), help), read: () => (cb.checked ? '1' : '0') };
    }
    case 'text': {
      const ta = h('textarea', { id, rows: p.rows, maxlength: p.maxLen, spellcheck: 'false', placeholder: p.placeholder, 'aria-describedby': described, oninput: onChange });
      ta.value = String(value);
      return { el: h('div', { class: 'field' }, h('label', { for: id }, p.label), ta, help), read: () => ta.value };
    }
    case 'audiogram': {
      let current = String(value);
      const ed = audiogramEditor(id, current, (s) => { current = s; onChange(); });
      return { el: h('div', { class: 'field wide' }, h('label', { for: id }, p.label), ed, help), read: () => current };
    }
  }
}

export function renderToolPage(tool: Tool, raw: Record<string, string>, go: (hash: string) => void): HTMLElement {
  const { values, errors: urlErrors } = validate(tool.params, raw);
  const cat = CATEGORIES.find((c) => c.id === tool.category)!;
  const readers: (() => [string, string])[] = [];
  let upload: { name: string; bytes: ArrayBuffer } | undefined;
  let last: { result: Result; values: Values } | null = null;

  const results = h('div', { class: 'results', 'aria-live': 'polite', 'aria-busy': 'false' });
  const busy = h('div', { class: 'busy', hidden: true }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Computing…');
  const collect = () => Object.fromEntries(readers.map((r) => r()));
  const doRun = async () => {
    const rawNow = collect();
    history.replaceState(null, '', toolHash(tool.id, rawNow));
    busy.hidden = false;
    results.setAttribute('aria-busy', 'true');
    const reply = await runTool(tool.id, rawNow, upload);
    if (!reply.ok && reply.error === 'superseded') return;
    busy.hidden = true;
    results.setAttribute('aria-busy', 'false');
    clear(results);
    if (!reply.ok) { results.append(h('div', { class: 'notice bad', role: 'alert' }, h('strong', {}, 'Cannot compute: '), reply.error)); return; }
    last = { result: reply.result, values: reply.values };
    results.append(renderResult(tool, reply.result, reply.values, [...urlErrors.splice(0), ...reply.errors], go, reply.ms));
  };
  const schedule = debounce(() => void doRun(), 350);

  const fields = tool.params.map((p) => {
    const f = field(p, values[p.key], schedule);
    readers.push(() => [p.key, f.read()]);
    return f.el;
  });
  const presetBar = h('div', { class: 'presets', role: 'group', 'aria-label': 'Examples' },
    h('span', { class: 'presets-label' }, 'Examples'),
    tool.presets.map((p) => h('button', { type: 'button', class: 'chip', onclick: () => go(toolHash(tool.id, { ...Object.fromEntries(tool.params.map((q) => [q.key, q.kind === 'toggle' ? (q.def ? '1' : '0') : String(q.def)])), ...Object.fromEntries(Object.entries(p.values).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v)])) })) }, p.name)));

  let uploadEl: HTMLElement | null = null;
  if (tool.acceptsWav) {
    const note = h('small', { class: 'help', id: 'wav-help' }, 'WAV (PCM or float), up to 20 MB and 30 s. It stays in your browser and is not put in the share link.');
    const name = h('span', { class: 'file-name' }, 'No file: using the synthetic sound above.');
    const inp = h('input', { type: 'file', id: 'f-wav', accept: '.wav,audio/wav,audio/x-wav', 'aria-describedby': 'wav-help' });
    const clearBtn = h('button', { type: 'button', class: 'btn small', hidden: true }, 'Remove');
    inp.addEventListener('change', async () => {
      const f = inp.files?.[0];
      if (!f) return;
      if (f.size > MAX_WAV_BYTES) { name.textContent = 'That file is larger than 20 MB.'; inp.value = ''; return; }
      upload = { name: f.name.slice(0, 60), bytes: await f.arrayBuffer() };
      name.textContent = `Using ${upload.name}`;
      clearBtn.hidden = false;
      schedule();
    });
    clearBtn.addEventListener('click', () => { upload = undefined; inp.value = ''; name.textContent = 'No file: using the synthetic sound above.'; clearBtn.hidden = true; schedule(); });
    uploadEl = h('div', { class: 'field wide upload' }, h('label', { for: 'f-wav' }, 'Or analyse your own recording'), inp, h('div', { class: 'file-row' }, name, clearBtn), note);
  }

  const exportBar = h('div', { class: 'export-bar' },
    h('button', { type: 'button', class: 'btn small', onclick: async (e: Event) => {
      const b = e.currentTarget as HTMLButtonElement;
      try { await navigator.clipboard.writeText(location.href); b.textContent = 'Link copied'; } catch { b.textContent = 'Copy the address bar'; }
      setTimeout(() => { b.textContent = 'Copy share link'; }, 1800);
    } }, 'Copy share link'),
    h('button', { type: 'button', class: 'btn small', onclick: () => last && exportCsv(tool.id, last.result) }, 'CSV'),
    h('button', { type: 'button', class: 'btn small', onclick: () => last && exportJson(tool.id, last.values, last.result) }, 'JSON'));

  const extras: HTMLElement[] = [];
  if (tool.id === 'threshold') extras.push(liveThreshold(go));
  if (tool.id === 'tinnitus') extras.push(liveTinnitus(go));
  if (tool.id === 'cochlea') extras.push(cochleaPanel(values));

  const page = h('article', { class: 'tool-page' },
    h('header', { class: 'tool-head' },
      h('p', { class: 'crumb' }, h('a', { href: '#/' }, 'All tools'), ' / ', h('a', { href: `#/#cat-${cat.id}` }, cat.title)),
      h('h1', {}, h('span', { class: 'tool-icon', 'aria-hidden': 'true' }, tool.icon), tool.title),
      h('p', { class: 'lede' }, tool.problem),
      h('p', { class: 'technique' }, h('span', { class: 'tag' }, 'Technique'), tool.technique)),
    h('div', { class: 'tool-grid' },
      h('form', { class: 'panel inputs', 'aria-label': 'Inputs', onsubmit: (e: Event) => { e.preventDefault(); void doRun(); } },
        h('h2', { class: 'panel-title' }, 'Inputs'), presetBar, fields, uploadEl,
        h('div', { class: 'run-row' }, h('button', { type: 'submit', class: 'btn primary' }, 'Recalculate'), exportBar)),
      h('div', { class: 'results-col' }, busy, results)),
    extras.length ? h('div', { class: 'extras' }, extras) : null);
  void doRun();
  return page;
}

function cochleaPanel(values: Values): HTMLElement {
  const host = h('div', { class: 'stage3d tool-stage' });
  const note = h('p', { class: 'muted small' }, 'Drag to turn. Colour and ripple show the travelling wave; small dots are hair-cell regions, greyed where the audiogram shows loss.');
  void import('./cochlea3d').then(({ createCochleaView }) => {
    try {
      const view = createCochleaView(host, values.freq as number);
      const a = parseAudiogram(values.aud as string);
      const ear = values.ear === 'L' && a.left.ac.size ? a.left : a.right.ac.size ? a.right : a.left;
      view.setDamping(dampingFromEar(ear), (mm) => 1 - Math.min(1, Math.max(0, at(ear.ac, Math.min(8000, Math.max(250, greenwood(1 - mm / COCHLEA_LENGTH_MM)))) / 70)));
      view.setFreq(values.freq as number);
      window.addEventListener('hashchange', () => view.dispose(), { once: true });
    } catch { host.append(h('p', { class: 'notice' }, '3D view needs WebGL, which is not available here.')); }
  });
  return h('section', { class: 'panel', 'aria-label': '3D cochlea' }, h('h3', {}, 'The wave in 3D'), host, note);
}

function renderResult(tool: Tool, r: Result, values: Values, errors: string[], go: (hash: string) => void, ms: number): HTMLElement {
  const toneClass = (t?: string) => (t ? ` t-${t}` : '');
  const out = h('div', { class: 'result' });
  if (errors.length) out.append(h('div', { class: 'notice warn', role: 'status' }, h('strong', {}, 'Check your input: '), h('ul', {}, errors.slice(0, 6).map((e) => h('li', {}, e)))));
  out.append(h('p', { class: 'headline' }, r.headline));
  out.append(h('div', { class: 'stats' }, r.stats.map((s) => h('div', { class: `stat${toneClass(s.tone)}` },
    h('span', { class: 'stat-label' }, s.label),
    h('span', { class: 'stat-value' }, s.value, s.unit ? h('span', { class: 'stat-unit' }, ` ${s.unit}`) : null),
    s.note ? h('span', { class: 'stat-note' }, s.note) : null))));
  if (r.audio?.length) {
    out.append(h('div', { class: 'audio-row', role: 'group', 'aria-label': 'Listen' },
      h('span', { class: 'presets-label' }, 'Listen'),
      r.audio.map((a, i) => h('span', { class: 'audio-item' },
        h('button', { type: 'button', class: `btn ${i ? 'primary' : ''}`, onclick: () => playClip(a.samples, a.fs) }, `▶ ${a.label}`),
        h('button', { type: 'button', class: 'btn small ghost', 'aria-label': `Download ${a.label} as WAV`, onclick: () => exportWav(`hearloom-${tool.id}-${i + 1}`, a.samples, a.fs) }, 'WAV'))),
      h('button', { type: 'button', class: 'btn small ghost', onclick: () => stop() }, '■ Stop')));
  }
  for (const c of r.charts) {
    const { figure, svg } = renderChart(c);
    figure.append(h('button', { type: 'button', class: 'btn small ghost png', onclick: () => exportPng(`hearloom-${tool.id}`, svg) }, 'PNG'));
    out.append(figure);
  }
  if (r.next?.length) {
    out.append(h('div', { class: 'next' }, h('h3', {}, 'Continue the workflow'), h('div', { class: 'next-list' }, r.next.map((n) => {
      const t = toolById(n.tool);
      return h('a', { class: 'next-link', href: toolHash(n.tool, n.values) }, h('span', { class: 'next-tool' }, t ? t.title : n.tool), h('span', {}, n.label));
    }))));
  }
  const sec = (title: string, body: (Node | string)[], open = false) => h('details', { class: 'section', open }, h('summary', {}, title), ...body);
  out.append(sec('Worked steps', [h('ol', { class: 'steps' }, r.steps.map((s) => h('li', {}, s)))], true));
  out.append(sec('Method and formula', [h('p', {}, r.method), r.formula ? h('pre', { class: 'formula' }, h('code', {}, r.formula)) : '']));
  out.append(sec('Limits and uncertainty', [h('ul', {}, r.limits.map((l) => h('li', {}, l)))], true));
  for (const t of r.tables) {
    out.append(sec(t.title, [h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, t.columns.map((c) => h('th', { scope: 'col' }, c)))), h('tbody', {}, t.rows.map((row) => h('tr', {}, row.map((c) => h('td', {}, String(c))))))))]));
  }
  out.append(sec('References', [h('ol', { class: 'refs' }, tool.references.map((x) => h('li', {}, x)))]));
  out.append(h('p', { class: 'timing muted' }, `Computed in ${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms in a background worker.`));
  void values; void go;
  return out;
}
