// Runs the Python solver off the main thread (see pyodide.ts).
import { boot, type PyProxy } from './pyodide.core';

let engine: Promise<PyProxy> | null = null;

self.onmessage = async (e: MessageEvent<{ id: number; type: 'boot' | 'solve'; kind?: string; payload?: string }>) => {
  const { id, type } = e.data;
  try {
    if (!engine) engine = boot().catch((err: unknown) => { engine = null; throw err; });
    const handle = await engine;
    const result = type === 'solve' ? handle(e.data.kind!, e.data.payload!) : undefined;
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
