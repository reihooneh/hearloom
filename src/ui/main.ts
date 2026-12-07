// App shell: sidebar navigation with instant search, a hash router, the hub
// (3D cochlea hero, workflows, categories) and the methods page.

import { TOOLS, toolById } from '../tools';
import { CATEGORIES, Tool } from '../core/schema';
import { placeMm } from '../core/cochlea';
import { h, clear, $ } from './dom';
import { renderToolPage } from './toolpage';
import { playTone, stop } from './audio';

const MAX_HASH = 4000;

function score(t: Tool, q: string): number {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const hay = { title: t.title.toLowerCase(), kw: t.keywords.join(' ').toLowerCase(), body: `${t.problem} ${t.technique}`.toLowerCase() };
  let s = 0;
  for (const w of words) {
    if (hay.title.includes(w)) s += 5;
    else if (hay.kw.includes(w)) s += 3;
    else if (hay.body.includes(w)) s += 1;
    else return 0;
  }
  return s;
}
export function search(q: string): Tool[] {
  return TOOLS.map((t) => ({ t, s: score(t, q.slice(0, 80)) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.t);
}

function go(hash: string): void {
  if (location.hash === hash) route(); else location.hash = hash;
}

function sidebar(): HTMLElement {
  const input = h('input', { type: 'search', id: 'search', placeholder: 'Search 15 tools…', autocomplete: 'off', 'aria-label': 'Search tools', 'aria-controls': 'search-results' });
  const list = h('ul', { id: 'search-results', class: 'search-results', role: 'listbox', hidden: true });
  const update = () => {
    const r = search(input.value);
    clear(list);
    list.hidden = !input.value.trim();
    if (!r.length && input.value.trim()) list.append(h('li', { class: 'empty' }, 'No tool matches. Try “noise”, “hearing aid” or “tinnitus”.'));
    r.slice(0, 8).forEach((t) => list.append(h('li', { role: 'option' }, h('a', { href: `#/tool/${t.id}`, onclick: () => { input.value = ''; list.hidden = true; closeNav(); } }, h('span', { class: 'tool-icon', 'aria-hidden': 'true' }, t.icon), t.title))));
  };
  input.addEventListener('input', update);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const r = search(input.value); if (r[0]) { go(`#/tool/${r[0].id}`); input.value = ''; list.hidden = true; closeNav(); } }
    if (e.key === 'Escape') { input.value = ''; list.hidden = true; }
  });
  const nav = h('nav', { class: 'side-nav', 'aria-label': 'Tools' },
    h('a', { href: '#/', class: 'nav-home' }, 'Overview'),
    CATEGORIES.map((c) => h('div', { class: 'nav-cat' },
      h('p', { class: 'nav-cat-title' }, c.title),
      h('ul', {}, TOOLS.filter((t) => t.category === c.id).map((t) => h('li', {}, h('a', { href: `#/tool/${t.id}`, 'data-tool': t.id, onclick: closeNav }, h('span', { class: 'tool-icon', 'aria-hidden': 'true' }, t.icon), t.title)))))),
    h('a', { href: '#/methods', class: 'nav-home' }, 'Methods & references'));
  return h('aside', { class: 'sidebar', id: 'sidebar' },
    h('a', { href: '#/', class: 'brand', 'aria-label': 'Hearloom home' }, logo(), h('span', {}, 'Hearloom')),
    h('div', { class: 'search' }, input, list), nav,
    h('p', { class: 'side-foot muted' }, 'Educational tools, not medical advice. Everything runs in your browser.'));
}

function logo(): HTMLElement {
  const span = h('span', { class: 'brand-mark', 'aria-hidden': 'true' });
  // static, trusted markup: a spiral drawn as one path
  let d = '';
  for (let i = 0; i <= 120; i++) {
    const t = i / 120, th = t * 2.6 * Math.PI * 2, r = 11 * (1 - 0.8 * t);
    d += `${i ? 'L' : 'M'}${(14 + r * Math.cos(th)).toFixed(2)},${(14 + r * Math.sin(th)).toFixed(2)}`;
  }
  span.innerHTML = `<svg viewBox="0 0 28 28" width="28" height="28"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>`;
  return span;
}

function closeNav(): void { document.body.classList.remove('nav-open'); $('#menu')?.setAttribute('aria-expanded', 'false'); }

function hub(): HTMLElement {
  const stage = h('div', { class: 'stage3d hero-stage', id: 'hero-stage' });
  const freq = h('input', { type: 'range', id: 'hero-freq', min: 0, max: 1000, step: 1, value: 600, 'aria-label': 'Tone frequency' });
  const readout = h('p', { class: 'hero-readout mono', role: 'status' });
  const toF = (v: number) => Math.round(100 * Math.pow(160, v / 1000));
  let view: { setFreq(f: number): void; dispose(): void } | null = null;
  const show = () => {
    const f = toF(Number(freq.value));
    readout.textContent = `${f >= 1000 ? (f / 1000).toFixed(1) + ' kHz' : f + ' Hz'} peaks ${placeMm(f).toFixed(1)} mm from the base`;
    view?.setFreq(f);
  };
  freq.addEventListener('input', show);
  show();
  void import('./cochlea3d').then(({ createCochleaView }) => {
    try {
      view = createCochleaView(stage, toF(Number(freq.value)));
      window.addEventListener('hashchange', () => { view?.dispose(); stop(); }, { once: true });
    } catch { stage.append(h('p', { class: 'notice' }, 'The 3D cochlea needs WebGL.')); }
  });
  const flows: { title: string; ids: string[] }[] = [
    { title: 'From a hearing test to a hearing aid you can hear', ids: ['threshold', 'classify', 'sii', 'nalr', 'wdrc', 'simulate'] },
    { title: 'From a noisy job to the right ear protection', ids: ['slm', 'octave', 'protector'] },
    { title: 'From a ringing ear to a therapy sound', ids: ['tinnitus', 'cochlea'] },
  ];
  return h('div', { class: 'hub' },
    h('section', { class: 'hero' },
      h('div', { class: 'hero-copy' },
        h('p', { class: 'eyebrow' }, 'An open hearing-health lab · 15 tools · one DSP core'),
        h('h1', {}, 'Hear what an ', h('em', {}, 'audiogram'), ' means.'),
        h('p', { class: 'lede' }, 'Measure noise, test and read hearing, prescribe and simulate hearing aids, all in your browser. Every tool shows its inputs, its method, every worked step and its limits, and links into the next one.'),
        h('div', { class: 'hero-cta' },
          h('a', { class: 'btn primary', href: '#/tool/simulate' }, 'Listen through a hearing loss'),
          h('a', { class: 'btn', href: '#/tool/classify' }, 'Read an audiogram')),
        h('div', { class: 'hero-control' },
          h('label', { for: 'hero-freq' }, 'Move a tone along the cochlea'),
          freq, readout,
          h('button', { type: 'button', class: 'btn small', onclick: () => playTone(toF(Number(freq.value)), -24, 1) }, '▶ Play this tone'))),
      h('div', { class: 'hero-visual' }, stage, h('p', { class: 'muted small' }, 'Basilar membrane travelling wave, solved live by a transmission-line model. Drag to turn.'))),
    h('section', { class: 'flows', 'aria-label': 'Workflows' },
      h('h2', {}, 'Tools that hand results to each other'),
      h('div', { class: 'flow-list' }, flows.map((f) => h('div', { class: 'flow' }, h('h3', {}, f.title),
        h('ol', { class: 'flow-steps' }, f.ids.map((id) => { const t = toolById(id)!; return h('li', {}, h('a', { href: `#/tool/${id}` }, h('span', { class: 'tool-icon', 'aria-hidden': 'true' }, t.icon), t.title)); })))))),
    CATEGORIES.map((c) => h('section', { class: 'cat', id: `cat-${c.id}` },
      h('div', { class: 'cat-head' }, h('h2', {}, c.title), h('p', { class: 'muted' }, c.blurb)),
      h('div', { class: 'cards' }, TOOLS.filter((t) => t.category === c.id).map((t) => h('a', { class: 'card', href: `#/tool/${t.id}` },
        h('span', { class: 'card-icon', 'aria-hidden': 'true' }, t.icon),
        h('span', { class: 'card-title' }, t.title),
        h('span', { class: 'card-problem' }, t.problem),
        h('span', { class: 'card-tech' }, t.technique.split(/[,:;(“]/)[0].trim())))))));
}

function methods(): HTMLElement {
  return h('article', { class: 'methods' },
    h('h1', {}, 'Methods & references'),
    h('p', { class: 'lede' }, 'Fifteen tools share one TypeScript core: a DSP layer (FFT, IEC weightings, Butterworth filter design, STFT), an audiology layer (WHO grades, ISO 7029, ANSI S3.5 SII, NAL-R), a psychophysics layer (Hughson–Westlake, maximum likelihood, bootstrap) and a transmission-line cochlea. Tools are pure functions from validated inputs to results; they run in a Web Worker and are unit-tested against published values.'),
    h('div', { class: 'method-grid' }, CATEGORIES.map((c) => h('section', {},
      h('h2', {}, c.title),
      TOOLS.filter((t) => t.category === c.id).map((t) => h('div', { class: 'method' },
        h('h3', {}, h('a', { href: `#/tool/${t.id}` }, t.title)),
        h('p', {}, t.technique),
        h('ol', { class: 'refs' }, t.references.map((r) => h('li', {}, r)))))))),
    h('section', { class: 'notice' }, h('h2', {}, 'Not medical advice'), h('p', {}, 'Hearloom explains and demonstrates audiology methods. Its tones are uncalibrated and its protector data are illustrative. For any concern about hearing, see an audiologist or doctor; sudden hearing loss in one ear is an emergency.')));
}

function route(): void {
  const main = $('#main')!;
  stop();
  let hash = location.hash.slice(0, MAX_HASH);
  if (hash.startsWith('#/#')) { hash = '#/'; }
  const m = /^#\/tool\/([a-z0-9]{2,20})(?:\?(.*))?$/.exec(hash);
  clear(main);
  document.querySelectorAll('.side-nav a').forEach((a) => a.removeAttribute('aria-current'));
  if (m) {
    const tool = toolById(m[1]);
    if (tool) {
      const raw: Record<string, string> = Object.create(null);
      new URLSearchParams(m[2] ?? '').forEach((v, k) => { if (Object.keys(raw).length < 30) raw[k] = v.slice(0, 2000); });
      main.append(renderToolPage(tool, raw, go));
      document.title = `${tool.title} · Hearloom`;
      $(`.side-nav a[data-tool="${tool.id}"]`)?.setAttribute('aria-current', 'page');
      main.focus({ preventScroll: true });
      window.scrollTo(0, 0);
      return;
    }
  }
  if (hash === '#/methods') { main.append(methods()); document.title = 'Methods · Hearloom'; window.scrollTo(0, 0); return; }
  main.append(hub());
  document.title = 'Hearloom · an open hearing-health lab';
  const anchor = /#cat-([a-z]+)$/.exec(location.hash);
  if (anchor) document.getElementById(`cat-${anchor[1]}`)?.scrollIntoView();
}

function boot(): void {
  const app = $('#app')!;
  const menu = h('button', { type: 'button', id: 'menu', class: 'menu-btn', 'aria-controls': 'sidebar', 'aria-expanded': 'false', 'aria-label': 'Open the tool menu' }, h('span', { 'aria-hidden': 'true' }, '☰'), ' Tools');
  menu.addEventListener('click', () => {
    const open = document.body.classList.toggle('nav-open');
    menu.setAttribute('aria-expanded', String(open));
  });
  const top = h('header', { class: 'topbar' }, h('a', { href: '#/', class: 'brand' }, logo(), h('span', {}, 'Hearloom')), menu);
  app.append(h('button', { type: 'button', class: 'skip', onclick: () => $('#main')?.focus() }, 'Skip to content'), top, sidebar(), h('main', { id: 'main', tabindex: '-1' }));
  window.addEventListener('hashchange', route);
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)) { e.preventDefault(); $<HTMLInputElement>('#search')?.focus(); }
  });
  route();
}

boot();
