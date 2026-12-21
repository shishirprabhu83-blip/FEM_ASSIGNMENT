// In-browser solver for the static (GitHub Pages) build.
//
// The FastAPI backend cannot run on a static host, so this build runs the very
// same Python package (fem_studio/app) inside the browser with Pyodide, a
// WebAssembly build of CPython with NumPy and Pydantic. The .py files are
// bundled at build time; app.service.handle() returns the same JSON bodies and
// error messages as the HTTP API (checked by fem_studio/tests/test_service.py).

// Python runs in a Web Worker so that loading it (tens of seconds on a slow
// machine) and solving never freeze the page. If workers are unavailable the
// same code runs on the main thread.

import type { ModuleKind } from './types';

type Reply = { id: number; ok: true; result?: string } | { id: number; ok: false; error: string };

let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (r: string | undefined) => void; reject: (e: Error) => void }>();
let fallback: Promise<(kind: string, payload: string) => string> | null = null;

function call(msg: { type: 'boot' } | { type: 'solve'; kind: string; payload: string }): Promise<string | undefined> {
  if (!worker) {
    worker = new Worker(new URL('./pyodide.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<Reply>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok) p.resolve(e.data.result);
      else p.reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      const err = new Error(e.message || 'solver worker failed');
      for (const p of pending.values()) p.reject(err);
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker!.postMessage({ id, ...msg });
  });
}

function mainThread() {
  if (!fallback) fallback = import('./pyodide.core').then((m) => m.boot()).catch((e: unknown) => { fallback = null; throw e; });
  return fallback;
}

/** Start (once) downloading and initialising Python; resolves when the solver is ready. */
export function loadEngine(): Promise<void> {
  if (!ready) {
    const viaWorker = typeof Worker !== 'undefined'
      ? call({ type: 'boot' }).then(() => undefined)
      : Promise.reject(new Error('no workers'));
    ready = viaWorker
      .catch(async () => {
        worker?.terminate();
        worker = null;
        await mainThread();
      })
      .catch((e: unknown) => {
        ready = null; // allow a retry on the next call
        throw e;
      });
  }
  return ready;
}

export async function solveInBrowser(kind: ModuleKind, payload: unknown): Promise<{ status: number; body: unknown }> {
  await loadEngine();
  const text = fallback
    ? (await fallback)(kind, JSON.stringify(payload))
    : await call({ type: 'solve', kind, payload: JSON.stringify(payload) });
  return JSON.parse(text as string) as { status: number; body: unknown };
}
