// Runs tools off the main thread so heavy DSP never freezes the page. Every
// request is validated here again: the worker trusts nothing it receives.
import { TOOLS } from '../tools';
import { validate, InputError, Result } from '../core/schema';
import { parseWav } from '../core/signals';

interface Req { seq: number; id: string; raw: Record<string, string>; wav?: { name: string; bytes: ArrayBuffer } }
let cachedWav: { key: string; fs: number; samples: Float64Array; name: string } | null = null;

self.onmessage = (e: MessageEvent<Req>) => {
  const { seq, id, raw, wav } = e.data;
  try {
    const tool = TOOLS.find((t) => t.id === id);
    if (!tool) throw new InputError('Unknown tool.');
    const { values, errors } = validate(tool.params, raw);
    let upload: { fs: number; samples: Float64Array; name: string } | undefined;
    if (wav && tool.acceptsWav) {
      const key = `${wav.name}:${wav.bytes.byteLength}`;
      if (!cachedWav || cachedWav.key !== key) {
        const d = parseWav(wav.bytes);
        cachedWav = { key, fs: d.fs, samples: d.samples, name: wav.name.slice(0, 60) };
        if (d.truncated) errors.push('Only the first 30 s of the recording were analysed.');
      }
      upload = cachedWav;
    }
    const t0 = performance.now();
    const result: Result = tool.run(values, upload ? { upload } : undefined);
    const ms = performance.now() - t0;
    const transfer = (result.audio ?? []).map((a) => a.samples.buffer);
    (self as unknown as Worker).postMessage({ seq, ok: true, result, errors, values, ms }, transfer as Transferable[]);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Something went wrong.';
    (self as unknown as Worker).postMessage({ seq, ok: false, error: msg.slice(0, 300) });
  }
};
