// Client side of the tool worker: one request in flight per page, a hard
// time limit (a runaway computation is killed, not waited on) and stale
// replies ignored.
import { Result, Values } from '../core/schema';

export interface RunOk { ok: true; result: Result; errors: string[]; values: Values; ms: number }
export interface RunErr { ok: false; error: string }
export type RunReply = RunOk | RunErr;

const TIME_LIMIT_MS = 20000;
let worker: Worker | null = null;
let seq = 0;
let pending: { seq: number; resolve: (r: RunReply) => void; timer: ReturnType<typeof setTimeout> } | null = null;

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<RunReply & { seq: number }>) => {
      if (!pending || e.data.seq !== pending.seq) return;
      clearTimeout(pending.timer);
      const p = pending;
      pending = null;
      p.resolve(e.data);
    };
  }
  return worker;
}

export function runTool(id: string, raw: Record<string, string>, wav?: { name: string; bytes: ArrayBuffer }): Promise<RunReply> {
  if (pending) {
    clearTimeout(pending.timer);
    pending.resolve({ ok: false, error: 'superseded' });
    pending = null;
  }
  const w = getWorker();
  const my = ++seq;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      worker?.terminate();
      worker = null;
      pending = null;
      resolve({ ok: false, error: 'This took longer than 20 s and was stopped. Try a shorter sound or fewer repeats.' });
    }, TIME_LIMIT_MS);
    pending = { seq: my, resolve, timer };
    w.postMessage({ seq: my, id, raw, wav: wav ? { name: wav.name, bytes: wav.bytes.slice(0) } : undefined });
  });
}
