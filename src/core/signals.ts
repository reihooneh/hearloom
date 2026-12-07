// Signal generators and WAV input/output. All synthetic sounds are produced
// in pascals so they carry a true sound pressure level, which lets every tool
// work without a calibrated microphone.

import { rng, gauss, pascalOf } from './math';
import { applyZeroPhase, meanSquare } from './dsp';

export const MAX_SECONDS = 30;
export const MAX_RATE = 96000;
export const MIN_RATE = 8000;

export interface Sound { fs: number; x: Float64Array } // samples in pascals

export function scaleToSpl(x: Float64Array, spl: number): Float64Array {
  const rms = Math.sqrt(meanSquare(x));
  const k = rms > 0 ? pascalOf(spl) / rms : 0;
  return x.map((v) => v * k);
}

export function unitRms(x: Float64Array): Float64Array {
  const r = Math.sqrt(meanSquare(x));
  return r > 0 ? x.map((v) => v / r) : x;
}

export function tone(freq: number, seconds: number, fs: number, spl: number, rampMs = 20): Float64Array {
  const n = Math.round(seconds * fs);
  const amp = pascalOf(spl) * Math.SQRT2;
  const r = Math.round((rampMs / 1000) * fs);
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (i < r) g = 0.5 - 0.5 * Math.cos((Math.PI * i) / r);
    else if (i > n - r) g = 0.5 - 0.5 * Math.cos((Math.PI * (n - i)) / r);
    x[i] = amp * g * Math.sin((2 * Math.PI * freq * i) / fs);
  }
  return x;
}

export function whiteNoise(n: number, seed: number): Float64Array {
  const u = rng(seed);
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = gauss(u);
  return x;
}

/** Pink noise (-3 dB/octave) by shaping white noise with 1/sqrt(f) in the frequency domain. */
export function pinkNoise(n: number, fs: number, seed: number): Float64Array {
  const w = whiteNoise(n, seed);
  return applyZeroPhase(w, fs, (f) => (f < 20 ? 0 : Math.sqrt(1000 / f)));
}

/** Noise with the long-term average speech spectrum shape (Byrne et al. 1994, approx. -9 dB/oct above 500 Hz). */
export function speechShapedNoise(n: number, fs: number, seed: number): Float64Array {
  const w = whiteNoise(n, seed);
  return applyZeroPhase(w, fs, (f) => {
    if (f < 80) return 0;
    const lo = f < 500 ? Math.pow(f / 500, 0.5) : 1;
    const hi = f > 500 ? Math.pow(500 / f, 1.5) : 1;
    return lo * hi;
  });
}

// Formant table for a few vowels (Peterson & Barney 1952, adult male averages).
const VOWELS: Record<string, [number, number, number]> = {
  a: [730, 1090, 2440],
  i: [270, 2290, 3010],
  u: [300, 870, 2240],
  e: [530, 1840, 2480],
  o: [570, 840, 2410],
};

/**
 * Speech-like sound by source-filter (formant) synthesis: a glottal pulse
 * train with jitter and pitch glide, through three parallel 2-pole formant
 * resonators, with fricative noise bursts between syllables. Not real words,
 * but it has speech's spectrum, rhythm and harmonics, which is what the
 * simulators need to make audible differences.
 */
export function formantSpeech(seconds: number, fs: number, spl: number, seed: number, f0 = 120): Float64Array {
  const n = Math.round(seconds * fs);
  const u = rng(seed);
  const out = new Float64Array(n);
  const keys = Object.keys(VOWELS);
  const syll = Math.round(0.22 * fs);
  let phase = 0;
  for (let s0 = 0; s0 < n; s0 += syll) {
    const vowel = VOWELS[keys[Math.floor(u() * keys.length)]];
    const len = Math.min(syll, n - s0);
    const voiced = Math.round(len * 0.72);
    const src = new Float64Array(len);
    const pitch = f0 * (0.9 + 0.25 * u());
    for (let i = 0; i < voiced; i++) {
      const fNow = pitch * (1 + 0.08 * Math.sin((Math.PI * i) / voiced)) * (1 + 0.01 * (u() - 0.5));
      phase += fNow / fs;
      if (phase >= 1) { phase -= 1; src[i] = 1; }
    }
    // fricative tail (high-passed noise, like /s/)
    for (let i = voiced; i < len; i++) src[i] = 0.06 * (u() - 0.5) * (i % 2 ? 1 : -1);
    const voicedOut = new Float64Array(len);
    vowel.forEach((fc, j) => {
      const bw = 60 + 40 * j;
      const r = Math.exp((-Math.PI * bw) / fs);
      const th = (2 * Math.PI * fc) / fs;
      const a1 = -2 * r * Math.cos(th), a2 = r * r;
      const gain = [1, 0.5, 0.25][j];
      let y1 = 0, y2 = 0;
      for (let i = 0; i < len; i++) {
        const y = (1 - r) * src[i] - a1 * y1 - a2 * y2;
        y2 = y1; y1 = y;
        voicedOut[i] += gain * y;
      }
    });
    for (let i = 0; i < len; i++) {
      const env = Math.min(1, i / (0.02 * fs), (len - i) / (0.02 * fs));
      out[s0 + i] = voicedOut[i] * Math.max(0, env) + (i >= voiced ? src[i] : 0);
    }
  }
  return scaleToSpl(out, spl);
}

export type SceneId = 'speech' | 'cafe' | 'mower' | 'pink' | 'concert' | 'tone1k';
export const SCENES: Record<SceneId, { label: string; spl: number }> = {
  speech: { label: 'Conversation at 1 m (synthetic speech)', spl: 62 },
  cafe: { label: 'Busy cafe (babble of 6 talkers)', spl: 72 },
  mower: { label: 'Petrol lawnmower at the handle', spl: 92 },
  pink: { label: 'Pink noise', spl: 80 },
  concert: { label: 'Amplified concert, mid-floor', spl: 100 },
  tone1k: { label: '1 kHz calibration tone', spl: 94 },
};

/** Deterministic synthetic sound scenes in pascals (seconds clamped to MAX_SECONDS). */
export function scene(id: SceneId, seconds: number, fs: number, seed = 7): Float64Array {
  const sec = Math.min(Math.max(seconds, 0.25), MAX_SECONDS);
  const n = Math.round(sec * fs);
  const spl = SCENES[id].spl;
  switch (id) {
    case 'speech': return formantSpeech(sec, fs, spl, seed);
    case 'cafe': {
      const x = new Float64Array(n);
      for (let t = 0; t < 6; t++) {
        const s = formantSpeech(sec, fs, 60, seed + 11 * t, 100 + 25 * t);
        const shift = Math.floor((t * 0.137 * fs) % n);
        for (let i = 0; i < n; i++) x[i] += s[(i + shift) % n];
      }
      const clatter = pinkNoise(n, fs, seed + 99);
      for (let i = 0; i < n; i++) x[i] += 0.002 * clatter[i];
      return scaleToSpl(x, spl);
    }
    case 'mower': {
      const x2 = unitRms(pinkNoise(n, fs, seed));
      const out = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        let h = 0;
        for (let k = 1; k <= 12; k++) h += Math.sin((2 * Math.PI * 47 * k * i) / fs + k) / k;
        out[i] = h + 0.6 * x2[i];
      }
      return scaleToSpl(out, spl);
    }
    case 'pink': return scaleToSpl(pinkNoise(n, fs, seed), spl);
    case 'concert': {
      const x = new Float64Array(n);
      const beat = Math.round(fs * 0.5);
      const kick = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const t = (i % beat) / fs;
        kick[i] = Math.sin(2 * Math.PI * 55 * t) * Math.exp(-t * 18);
      }
      const padN = unitRms(pinkNoise(n, fs, seed + 3));
      const voice = unitRms(formantSpeech(sec, fs, 60, seed + 5, 180));
      for (let i = 0; i < n; i++) x[i] = 1.5 * kick[i] + 0.5 * padN[i] + 0.8 * voice[i];
      return scaleToSpl(x, spl);
    }
    case 'tone1k': return tone(1000, sec, fs, spl, 5);
  }
}

// ------------------------------- WAV I/O -------------------------------
export const MAX_WAV_BYTES = 20 * 1024 * 1024;

export interface DecodedWav { fs: number; samples: Float64Array; channels: number; bits: number; truncated: boolean }

/**
 * Parse a RIFF/WAVE file defensively: PCM 8/16/24/32-bit or IEEE float 32,
 * any channel count (mixed to mono), every chunk length bounds-checked.
 * Throws a plain Error with a user-facing message on anything malformed.
 */
export function parseWav(buf: ArrayBuffer): DecodedWav {
  if (buf.byteLength > MAX_WAV_BYTES) throw new Error('File is larger than 20 MB.');
  if (buf.byteLength < 44) throw new Error('Not a WAV file (too short).');
  const v = new DataView(buf);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file (missing RIFF/WAVE header).');
  let off = 12;
  let fmt: { format: number; channels: number; fs: number; bits: number } | null = null;
  let dataOff = -1, dataLen = 0;
  let guard = 0;
  while (off + 8 <= buf.byteLength && guard++ < 64) {
    const id = tag(off);
    const len = v.getUint32(off + 4, true);
    const body = off + 8;
    if (body + Math.min(len, 16) > buf.byteLength) break;
    if (id === 'fmt ') {
      if (len < 16) throw new Error('Malformed fmt chunk.');
      let format = v.getUint16(body, true);
      const channels = v.getUint16(body + 2, true);
      const fs = v.getUint32(body + 4, true);
      const bits = v.getUint16(body + 14, true);
      if (format === 0xfffe && len >= 26) format = v.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE
      fmt = { format, channels, fs, bits };
    } else if (id === 'data') {
      dataOff = body;
      dataLen = Math.min(len, buf.byteLength - body);
      break;
    }
    off = body + len + (len % 2);
  }
  if (!fmt) throw new Error('No fmt chunk found.');
  if (dataOff < 0) throw new Error('No data chunk found.');
  const { format, channels, fs, bits } = fmt;
  if (channels < 1 || channels > 8) throw new Error('Unsupported channel count.');
  if (fs < MIN_RATE || fs > MAX_RATE) throw new Error(`Sample rate must be ${MIN_RATE}–${MAX_RATE} Hz.`);
  const okPcm = format === 1 && [8, 16, 24, 32].includes(bits);
  const okFloat = format === 3 && bits === 32;
  if (!okPcm && !okFloat) throw new Error('Only PCM (8/16/24/32-bit) or 32-bit float WAV is supported.');
  const bps = bits / 8;
  const frameBytes = bps * channels;
  let frames = Math.floor(dataLen / frameBytes);
  const maxFrames = MAX_SECONDS * fs;
  const truncated = frames > maxFrames;
  frames = Math.min(frames, maxFrames);
  const out = new Float64Array(frames);
  for (let i = 0; i < frames; i++) {
    let s = 0;
    for (let c = 0; c < channels; c++) {
      const o = dataOff + i * frameBytes + c * bps;
      let val: number;
      if (okFloat) val = v.getFloat32(o, true);
      else if (bits === 8) val = (v.getUint8(o) - 128) / 128;
      else if (bits === 16) val = v.getInt16(o, true) / 32768;
      else if (bits === 24) {
        const b = v.getUint8(o) | (v.getUint8(o + 1) << 8) | (v.getUint8(o + 2) << 16);
        val = (b & 0x800000 ? b - 0x1000000 : b) / 8388608;
      } else val = v.getInt32(o, true) / 2147483648;
      s += Number.isFinite(val) ? Math.max(-1, Math.min(1, val)) : 0;
    }
    out[i] = s / channels;
  }
  if (frames < fs * 0.1) throw new Error('Recording is shorter than 0.1 s.');
  return { fs, samples: out, channels, bits, truncated };
}

/** 16-bit mono WAV writer (for exporting processed audio). */
export function writeWav(x: ArrayLike<number>, fs: number): Uint8Array {
  const n = x.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < 4; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, fs, true); v.setUint32(28, fs * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), true);
  return new Uint8Array(buf);
}

/** Normalise a pascal signal for playback so its peak sits at `peak` full scale. */
export function forPlayback(x: ArrayLike<number>, peak = 0.8, ref?: number): Float32Array {
  let m = ref ?? 0;
  if (ref === undefined) for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  const k = m > 0 ? peak / m : 0;
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = Math.max(-1, Math.min(1, x[i] * k));
  return out;
}
