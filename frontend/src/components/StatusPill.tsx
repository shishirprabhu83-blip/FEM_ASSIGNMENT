import { OFFLINE_FIX, SOLVER_MODE } from '../api/client';

const LABELS =
  SOLVER_MODE === 'browser'
    ? { wait: 'Loading solver…', ok: 'Solver ready (in browser)', off: 'Solver offline' }
    : { wait: 'Checking backend…', ok: 'Backend online', off: 'Backend offline' };

export function StatusPill({ online }: { online: boolean | null }) {
  const label = online === null ? LABELS.wait : online ? LABELS.ok : LABELS.off;
  const color = online === null ? 'bg-ink-400' : online ? 'bg-ok' : 'bg-danger';
  return (
    <span className="flex items-center gap-2 rounded-full border border-ink-700 px-3 py-1 text-xs text-ink-300" data-testid="status" title={online === false ? OFFLINE_FIX : undefined}>
      <span className={`h-2 w-2 rounded-full ${color} ${online ? 'shadow-[0_0_8px_#5fd39a]' : ''} ${online === null ? 'animate-pulse' : ''}`} />
      {label}
    </span>
  );
}
