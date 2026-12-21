/**
 * Optional AI interpreter through the FEM Studio backend (POST /interpret). The API key
 * lives only on the server (ANTHROPIC_API_KEY); the browser never sees it. The reply is
 * checked with the same validator as the local parser before anything uses it.
 * On the static GitHub Pages build there is no backend, so this is never attempted there.
 */
import { API_BASE, SOLVER_MODE } from '../api/client';
import { validateProblem, type Interpretation, type Kind } from './problem';

export class RemoteUnavailable extends Error {}

let status: Promise<{ ai: boolean; model?: string }> | null = null;

/** Whether the backend has an AI model configured (cached). */
export function remoteStatus(): Promise<{ ai: boolean; model?: string }> {
  if (SOLVER_MODE !== 'server') return Promise.resolve({ ai: false });
  status ??= (async () => {
    try {
      const r = await fetch(`${API_BASE}/interpret/status`, { signal: AbortSignal.timeout(2500) });
      if (!r.ok) return { ai: false };
      const j = (await r.json()) as { ai?: unknown; model?: unknown };
      return { ai: j.ai === true, model: typeof j.model === 'string' ? j.model : undefined };
    } catch {
      return { ai: false };
    }
  })();
  return status;
}

export async function interpretRemote(text: string, signal?: AbortSignal): Promise<Interpretation> {
  let r: Response;
  try {
    r = await fetch(`${API_BASE}/interpret`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: signal ?? AbortSignal.timeout(120000),
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new RemoteUnavailable('The AI interpreter could not be reached.');
  }
  let body: unknown;
  try {
    body = await r.json();
  } catch {
    throw new RemoteUnavailable('The AI interpreter returned an unreadable reply.');
  }
  if (!r.ok) {
    const msg = (body as { error?: unknown })?.error;
    throw new RemoteUnavailable(typeof msg === 'string' ? msg : `The AI interpreter failed (HTTP ${r.status}).`);
  }
  const b = body as Record<string, unknown>;
  const kind = b.kind === 'axial' || b.kind === 'beam' || b.kind === 'truss' ? (b.kind as Kind) : null;
  const strs = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string').slice(0, 30) : []);
  const unsupported = typeof b.unsupported === 'string' && b.unsupported ? b.unsupported : null;
  if (!kind) return { engine: 'ai', kind: null, unsupported: unsupported ?? 'The AI interpreter could not match this problem to a supported module.', evidence: strs(b.evidence), notes: strs(b.notes), problem: null };
  const errs = validateProblem(b.problem);
  if (errs.length || (b.problem as { kind?: unknown }).kind !== kind) throw new RemoteUnavailable(`The AI interpreter's answer failed validation (${errs.slice(0, 3).join('; ') || 'kind mismatch'}).`);
  return { engine: 'ai', kind, unsupported: null, evidence: strs(b.evidence), notes: strs(b.notes), problem: b.problem as Interpretation['problem'] };
}
