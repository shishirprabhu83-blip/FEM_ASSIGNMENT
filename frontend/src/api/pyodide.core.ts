// Shared by the solver worker (pyodide.worker.ts) and the main-thread fallback.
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

export type { PyProxy };

export async function boot(): Promise<PyProxy> {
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

