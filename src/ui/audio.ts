// Web Audio playback of computed clips and of test tones. Nothing is fetched:
// every sound is synthesised or computed in the page.

let ctx: AudioContext | null = null;
let current: AudioBufferSourceNode | OscillatorNode | null = null;

function ac(): AudioContext {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

export function stop(): void {
  try { current?.stop(); } catch { /* already stopped */ }
  current = null;
}

export function playClip(samples: Float32Array, fs: number, volume = 0.8, onEnd?: () => void): void {
  stop();
  const c = ac();
  const buf = c.createBuffer(1, samples.length, fs);
  buf.copyToChannel(samples, 0);
  const src = c.createBufferSource();
  const g = c.createGain();
  g.gain.value = Math.max(0, Math.min(1, volume));
  src.buffer = buf;
  src.connect(g).connect(c.destination);
  src.onended = () => { if (current === src) current = null; onEnd?.(); };
  src.start();
  current = src;
}

/** A pure tone with 20 ms ramps; `dbRe` is the level relative to the top of the range (0 = loudest). */
export function playTone(freq: number, dbRe: number, seconds = 1, pan = 0): void {
  stop();
  const c = ac();
  const osc = c.createOscillator();
  const g = c.createGain();
  const p = c.createStereoPanner();
  osc.frequency.value = Math.max(20, Math.min(20000, freq));
  const peak = Math.min(0.5, 0.5 * Math.pow(10, Math.min(0, dbRe) / 20));
  const t = c.currentTime;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.02);
  g.gain.setValueAtTime(peak, t + seconds - 0.02);
  g.gain.linearRampToValueAtTime(0, t + seconds);
  p.pan.value = Math.max(-1, Math.min(1, pan));
  osc.connect(g).connect(p).connect(c.destination);
  osc.start(t);
  osc.stop(t + seconds + 0.01);
  current = osc;
}
