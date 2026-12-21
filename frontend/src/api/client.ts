import type { ApiError, ModuleKind, SolveResponse } from './types';

export const API_BASE: string = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';

export class SolveError extends Error {
  constructor(public readonly body: ApiError, public readonly status: number) {
    super(body.error);
  }
}

export class OfflineError extends Error {}

export async function solve(kind: ModuleKind, payload: unknown, signal?: AbortSignal): Promise<SolveResponse> {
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
  if (!res.ok) {
    const b = body as Partial<ApiError> & { detail?: unknown };
    if (b && typeof b.error === 'string') throw new SolveError(b as ApiError, res.status);
    if (res.status === 502 || res.status === 503 || res.status === 504) throw new OfflineError('The backend is not running.');
    throw new SolveError({ error: `Request failed (${res.status}).`, fix: JSON.stringify(b?.detail ?? ''), code: 'http' }, res.status);
  }
  return body as SolveResponse;
}

export async function health(timeoutMs = 2000): Promise<boolean> {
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
