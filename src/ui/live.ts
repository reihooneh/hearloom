// Interactive panels that run the same state machines as the simulations,
// but with you as the listener: a pure-tone threshold test and tinnitus
// pitch matching. Tones are uncalibrated, so results are relative.

import { hwStart, hwStep, HWState, pitchStart, pitchStep, pitchEstimate, PitchState } from '../core/psycho';
import { h, clear } from './dom';
import { playTone, stop } from './audio';

const LIVE_F = [1000, 2000, 4000, 8000, 500, 250];
const TOP = 90; // the loudest step we will play

export function liveThreshold(go: (hash: string) => void): HTMLElement {
  const status = h('p', { class: 'live-status', role: 'status', 'aria-live': 'polite' }, 'Use headphones at a comfortable volume. Each tone plays once; answer honestly.');
  const results = h('ul', { class: 'live-results' });
  const ear = h('select', { 'aria-label': 'Ear' }, h('option', { value: 'R' }, 'Right ear'), h('option', { value: 'L' }, 'Left ear'));
  let fi = 0;
  let s: HWState = hwStart();
  const found = new Map<number, number>();
  const btnYes = h('button', { class: 'btn primary', type: 'button', disabled: true }, 'I heard it');
  const btnNo = h('button', { class: 'btn', type: 'button', disabled: true }, 'Nothing');
  const start = h('button', { class: 'btn primary', type: 'button' }, 'Start the test');
  const present = () => {
    status.textContent = `${LIVE_F[fi] >= 1000 ? LIVE_F[fi] / 1000 + ' kHz' : LIVE_F[fi] + ' Hz'} — tone ${s.trials.length + 1}. Did you hear it?`;
    setTimeout(() => playTone(LIVE_F[fi], s.level - TOP, 1, ear.value === 'L' ? -1 : 1), 300 + Math.random() * 900);
  };
  const answer = (heard: boolean) => {
    stop();
    s = hwStep(s, heard, -10, TOP);
    if (s.done) {
      found.set(LIVE_F[fi], s.threshold ?? TOP);
      results.append(h('li', {}, `${LIVE_F[fi]} Hz: ${s.threshold === null ? 'no response' : `${s.threshold} (relative dB)`} — ${s.reason}`));
      fi++;
      if (fi >= LIVE_F.length) {
        btnYes.disabled = btnNo.disabled = true;
        const side = ear.value === 'L' ? 'L' : 'R';
        const text = `${side} ${[...found.entries()].sort((a, b) => a[0] - b[0]).map(([f, t]) => `${f}:${Math.max(-10, Math.min(120, Math.round(t / 5) * 5))}`).join(' ')}`;
        status.textContent = 'Done. Your relative thresholds are below — the shape matters more than the numbers.';
        clear(actions);
        actions.append(h('button', { class: 'btn primary', type: 'button', onclick: () => go(`#/tool/classify?aud=${encodeURIComponent(text)}`) }, 'Read my relative audiogram'));
        return;
      }
      s = hwStart();
    }
    present();
  };
  btnYes.addEventListener('click', () => answer(true));
  btnNo.addEventListener('click', () => answer(false));
  start.addEventListener('click', () => {
    fi = 0; s = hwStart(); found.clear(); clear(results);
    btnYes.disabled = btnNo.disabled = false;
    start.textContent = 'Restart';
    present();
  });
  const actions = h('div', { class: 'live-actions' }, ear, start, btnYes, btnNo);
  return h('section', { class: 'panel live', 'aria-label': 'Try the test yourself' },
    h('h3', {}, 'Try it yourself'),
    h('p', { class: 'muted' }, 'The same Hughson–Westlake state machine, with you as the listener. Not calibrated, not a diagnosis.'),
    actions, status, results);
}

export function liveTinnitus(go: (hash: string) => void): HTMLElement {
  let s: PitchState = pitchStart();
  const status = h('p', { class: 'live-status', role: 'status', 'aria-live': 'polite' });
  const bracket = h('p', { class: 'mono muted' });
  const show = () => {
    bracket.textContent = `Range now ${Math.round(s.lo)}–${Math.round(s.hi)} Hz · A = ${Math.round(s.a)} Hz · B = ${Math.round(s.b)} Hz`;
    status.textContent = s.done ? `Your match: about ${Math.round(pitchEstimate(s))} Hz.` : 'Play both, then pick the one more like your tinnitus.';
  };
  const pick = (p: 'a' | 'b') => {
    stop();
    s = pitchStep(s, p);
    show();
    if (s.done) {
      clear(actions);
      const est = Math.round(pitchEstimate(s));
      actions.append(
        h('button', { class: 'btn', type: 'button', onclick: () => playTone(est, -30, 1.2) }, 'Play my match'),
        h('button', { class: 'btn', type: 'button', onclick: () => playTone(Math.min(16000, est * 2), -30, 1.2) }, 'Octave above (check)'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => go(`#/tool/tinnitus?truth=${Math.max(250, Math.min(12000, est))}&conf=0`) }, 'Make a notched sound for it'),
      );
    }
  };
  const actions = h('div', { class: 'live-actions' },
    h('button', { class: 'btn', type: 'button', onclick: () => playTone(s.a, -30, 1.2) }, 'Play A'),
    h('button', { class: 'btn', type: 'button', onclick: () => playTone(s.b, -30, 1.2) }, 'Play B'),
    h('button', { class: 'btn primary', type: 'button', onclick: () => pick('a') }, 'A is closer'),
    h('button', { class: 'btn primary', type: 'button', onclick: () => pick('b') }, 'B is closer'),
  );
  show();
  return h('section', { class: 'panel live', 'aria-label': 'Match your own tinnitus' },
    h('h3', {}, 'Match your own tinnitus'),
    h('p', { class: 'muted' }, 'Keep the volume low. Stop if anything is uncomfortable.'),
    actions, status, bracket);
}
