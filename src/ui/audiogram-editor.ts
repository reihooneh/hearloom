// Audiogram input: a frequency-by-ear grid of numbers (phone friendly,
// one row per frequency) kept in sync with the compact text form.

import { parseAudiogram, audiogramString, AudiogramData } from '../core/schema';
import { h } from './dom';

const FREQS = [250, 500, 1000, 2000, 3000, 4000, 6000, 8000];
const COLS: { key: 'rac' | 'lac' | 'rbc' | 'lbc'; label: string }[] = [
  { key: 'rac', label: 'Right air' }, { key: 'lac', label: 'Left air' }, { key: 'rbc', label: 'Right bone' }, { key: 'lbc', label: 'Left bone' },
];

export function audiogramEditor(id: string, initial: string, onChange: (text: string) => void): HTMLElement {
  const inputs = new Map<string, HTMLInputElement>();
  const text = h('input', { type: 'text', id, class: 'mono', value: initial, maxlength: 600, spellcheck: 'false', autocomplete: 'off', 'aria-describedby': `${id}-err` });
  const err = h('p', { class: 'field-error', id: `${id}-err`, role: 'status' });
  const fill = (s: string) => {
    let a: AudiogramData;
    try { a = parseAudiogram(s); } catch { return; }
    for (const f of FREQS) {
      const get = (m: Map<number, number>) => (m.has(f) ? String(m.get(f)) : '');
      inputs.get(`rac${f}`)!.value = get(a.right.ac);
      inputs.get(`lac${f}`)!.value = get(a.left.ac);
      inputs.get(`rbc${f}`)!.value = get(a.right.bc);
      inputs.get(`lbc${f}`)!.value = get(a.left.bc);
    }
  };
  const fromGrid = () => {
    const a: AudiogramData = { right: { ac: new Map(), bc: new Map() }, left: { ac: new Map(), bc: new Map() } };
    for (const f of FREQS) {
      const put = (k: string, m: Map<number, number>) => {
        const v = inputs.get(`${k}${f}`)!.value.trim();
        if (v !== '' && /^-?\d{1,3}$/.test(v)) m.set(f, Number(v));
      };
      put('rac', a.right.ac); put('lac', a.left.ac); put('rbc', a.right.bc); put('lbc', a.left.bc);
    }
    return audiogramString(a);
  };
  const commit = (s: string) => {
    try { parseAudiogram(s); err.textContent = ''; text.setAttribute('aria-invalid', 'false'); onChange(s); }
    catch (e) { err.textContent = (e as Error).message; text.setAttribute('aria-invalid', 'true'); }
  };
  const grid = h('div', { class: 'aud-grid', role: 'group', 'aria-label': 'Thresholds in dB HL' },
    h('span', { class: 'aud-h' }, 'Hz'),
    COLS.map((c) => h('span', { class: `aud-h ${c.key}` }, c.label)),
    FREQS.flatMap((f) => [
      h('span', { class: 'aud-f mono' }, f >= 1000 ? `${f / 1000}k` : String(f)),
      ...COLS.map((c) => {
        const inp = h('input', { type: 'number', inputmode: 'numeric', min: -10, max: 120, step: 5, class: `aud-in ${c.key}`, 'aria-label': `${c.label} ${f} Hz`, onchange: () => { const s = fromGrid(); text.value = s; commit(s); } });
        inputs.set(`${c.key}${f}`, inp);
        return inp;
      }),
    ]),
  );
  text.addEventListener('change', () => { fill(text.value); commit(text.value); });
  fill(initial);
  return h('div', { class: 'aud-editor' }, grid, h('details', { class: 'aud-text' }, h('summary', {}, 'Edit as text'), text), err);
}
