// In-browser solver for the static (GitHub Pages) build.
//
// The FastAPI backend cannot run on a static host, so this build runs the very
// same Python package (fem_studio/app) inside the browser with Pyodide, a
// WebAssembly build of CPython with NumPy and Pydantic. The .py files are
// bundled at build time; app.service.handle() returns the same JSON bodies and
// error messages as the HTTP API (checked by fem_studio/tests/test_service.py).

import type { ModuleKind } from './types';

const PYODIDE_VERSION = '0.28.3';
const INDEX_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

// Every module of the backend except the FastAPI server itself.
const SOURCES = import.meta.glob(['../../../fem_studio/app/**/*.py', '!../../../fem_studio/app/main.py', '!../../../fem_studio/app/interpret.py'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

interface PyProxy {
  (kind: string, payload: string): string;
}
interface Pyodide {
  loadPackage(names: string[]): Promise<void>;
  runPython(code: string): unknown;
  pyimport(name: string): { handle: PyProxy };
  FS: { mkdirTree(path: string): void; writeFile(path: string, data: string): void };
}

let engine: Promise<PyProxy> | null = null;

async function boot(): Promise<PyProxy> {
  const mod = (await import(/* @vite-ignore */ `${INDEX_URL}pyodide.mjs`)) as {
    loadPyodide(opts: { indexURL: string }): Promise<Pyodide>;
  };
  const py = await mod.loadPyodide({ indexURL: INDEX_URL });
  await py.loadPackage(['numpy', 'pydantic']);
  const root = '/home/pyodide/fem';
  for (const [path, code] of Object.entries(SOURCES)) {
    const rel = path.slice(path.indexOf('fem_studio/') + 'fem_studio/'.length); // app/solvers/beam.py
    const dir = `${root}/${rel.slice(0, rel.lastIndexOf('/'))}`;
    py.FS.mkdirTree(dir);
    py.FS.writeFile(`${root}/${rel}`, code);
  }
  py.runPython(`import sys\nsys.path.insert(0, ${JSON.stringify(root)})`);
  return py.pyimport('app.service').handle;
}

/** Start (once) downloading and initialising Python; resolves when the solver is ready. */
export function loadEngine(): Promise<PyProxy> {
  if (!engine) {
    engine = boot().catch((e: unknown) => {
      engine = null; // allow a retry on the next call
      throw e;
    });
  }
  return engine;
}

export async function solveInBrowser(kind: ModuleKind, payload: unknown): Promise<{ status: number; body: unknown }> {
  const handle = await loadEngine();
  return JSON.parse(handle(kind, JSON.stringify(payload))) as { status: number; body: unknown };
}
