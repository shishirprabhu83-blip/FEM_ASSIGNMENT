import type { ApiError, ModuleKind, SolveResponse } from './types';

export const API_BASE: string = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';

/** 'server': call the FastAPI backend. 'browser': run the same Python solver in the page (static hosting). */
export const SOLVER_MODE: 'server' | 'browser' = import.meta.env.VITE_SOLVER === 'browser' ? 'browser' : 'server';

/** What to tell the user when the solver cannot be reached. */
export const OFFLINE_FIX =
  SOLVER_MODE === 'browser'
    ? 'The in-browser solver downloads Python (about 15 MB, once) from cdn.jsdelivr.net. Check your internet connection and reload the page.'
    : 'Start it with:  cd fem_studio && .venv\\Scripts\\python -m uvicorn app.main:app --port 8000';

export class SolveError extends Error {
  constructor(public readonly body: ApiError, public readonly status: number) {
    super(body.error);
  }
}

export class OfflineError extends Error {}

function check(status: number, body: unknown): SolveResponse {
  if (status >= 200 && status < 300) return body as SolveResponse;
  const b = body as Partial<ApiError> & { detail?: unknown };
  if (b && typeof b.error === 'string') throw new SolveError(b as ApiError, status);
  if (status === 502 || status === 503 || status === 504) throw new OfflineError('The backend is not running.');
  throw new SolveError({ error: `Request failed (${status}).`, fix: JSON.stringify(b?.detail ?? ''), code: 'http' }, status);
}

async function solveInPage(kind: ModuleKind, payload: unknown, signal?: AbortSignal): Promise<SolveResponse> {
  let out: { status: number; body: unknown };
  try {
    const { solveInBrowser } = await import('./pyodide');
    out = await solveInBrowser(kind, payload);
  } catch (e) {
    throw new OfflineError(`The in-browser solver could not start (${(e as Error).message}).`);
  }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  return check(out.status, out.body);
}

export async function solve(kind: ModuleKind, payload: unknown, signal?: AbortSignal): Promise<SolveResponse> {
  if (SOLVER_MODE === 'browser') return solveInPage(kind, payload, signal);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/solve/${kind}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new OfflineError('The backend could not be reached.');
  }
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    if (res.status >= 500 || res.status === 404) throw new OfflineError(`The backend answered ${res.status}.`);
    throw new SolveError({ error: `Unexpected response (${res.status}).`, fix: '', code: 'bad_response' }, res.status);
  }
  return check(res.status, body);
}

export async function health(timeoutMs = 2000): Promise<boolean> {
  if (SOLVER_MODE === 'browser') {
    try {
      const { loadEngine } = await import('./pyodide');
      await loadEngine();
      return true;
    } catch {
      return false;
    }
  }
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`${API_BASE}/health`, { signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) return false;
    const j = (await r.json()) as { status?: string };
    return j.status === 'ok';
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}
