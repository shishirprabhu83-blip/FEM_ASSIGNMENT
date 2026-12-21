import type { SolveResponse } from '../api/types';
import type { Stage } from '../ai/generate';
import { keyResults } from '../ai/assistant';
import type { Problem } from '../ai/problem';
import { fmt } from '../lib/format';

export type StageState = 'pending' | 'running' | 'done' | 'failed';
export interface StageRow {
  n: number;
  title: string;
  state: StageState;
  detail: string;
}

const TITLES = [
  'Problem interpretation', 'Geometry generation', 'Material definition', 'Boundary conditions', 'Load application', 'Mesh / element discretisation',
  'Global stiffness matrix assembly', 'Solving the system of equations', 'Reaction force calculation', 'Stress and displacement calculation', 'Equilibrium verification', 'Final engineering results',
];

/**
 * Stage list built only from what has really happened: 1–6 from the interpreter and the
 * model generator, 7–12 from the solver's own output (its step list, reactions and checks).
 * The solver runs as one call, so 7–11 show "running" together until its answer arrives.
 */
export function buildStages(o: {
  interpreted: string | null;
  gen: Stage[] | null;
  genBlocked: string | null;
  solving: boolean;
  solveError: string | null;
  result: SolveResponse | null;
  problem: Problem | null;
  stale: boolean;
}): StageRow[] {
  const rows: StageRow[] = TITLES.map((title, i) => ({ n: i + 1, title, state: 'pending', detail: '' }));
  if (o.interpreted) Object.assign(rows[0], { state: 'done', detail: o.interpreted });
  if (o.gen) o.gen.forEach((g) => Object.assign(rows[g.n - 1], { state: 'done', detail: g.detail }));
  else if (o.genBlocked && o.interpreted) Object.assign(rows[1], { state: 'pending', detail: o.genBlocked });
  const r = o.stale ? null : o.result;
  if (o.solving) for (let i = 6; i < 11; i++) Object.assign(rows[i], { state: 'running', detail: i === 6 ? 'FEM solver running…' : '' });
  if (o.solveError && !o.solving) Object.assign(rows[6], { state: 'failed', detail: o.solveError });
  if (r && !o.solving) {
    const step = (n: number) => r.steps.find((s) => s.number === n);
    const K = step(4)?.matrices.find((m) => m.kind === 'matrix');
    if (step(4)) Object.assign(rows[6], { state: 'done', detail: K ? `[K] ${K.shape[0]} × ${K.shape[1]} assembled from ${r.elements.length} element matrices` : 'assembled' });
    const red = step(6)?.matrices.find((m) => m.kind === 'matrix');
    if (step(7)) Object.assign(rows[7], { state: 'done', detail: red ? `${red.shape[0]} free DOF solved` : 'solved' });
    Object.assign(rows[8], { state: 'done', detail: `${r.reactions.length} reaction${r.reactions.length === 1 ? '' : 's'} from {R} = [K]{u} − {F}` });
    if (step(8)) {
      const k = o.problem ? keyResults(o.problem, r)[0] : null;
      Object.assign(rows[9], { state: 'done', detail: k ? `${k.label} ${fmt(k.value, 4)} ${k.unit}` : 'computed' });
    }
    Object.assign(rows[10], { state: r.checks.passed ? 'done' : 'failed', detail: `${r.checks.passed ? 'ΣF = 0 satisfied' : 'NOT satisfied'}, residual ${r.checks.max_relative_residual.toExponential(1)}` });
    Object.assign(rows[11], { state: 'done', detail: `${o.problem ? keyResults(o.problem, r).length : 0} results ready` });
  }
  return rows;
}

const DOT: Record<StageState, string> = {
  pending: 'border-ink-600 text-ink-500',
  running: 'border-accent text-accent animate-pulse',
  done: 'border-ok bg-ok/15 text-ok',
  failed: 'border-danger bg-danger/15 text-danger',
};

export function StageList({ rows, compact }: { rows: StageRow[]; compact?: boolean }) {
  return (
    <ol className={compact ? 'flex gap-1 overflow-x-auto' : 'space-y-1'} aria-label="Workflow stages" data-testid="stages">
      {rows.map((r) => (
        <li key={r.n} className={compact ? 'min-w-[118px] flex-1' : 'flex items-start gap-2'} data-testid={`stage-${r.n}`} data-state={r.state} title={r.detail}>
          {compact ? (
            <div className={`rounded-sm border px-2 py-1 ${r.state === 'done' ? 'border-ok/40' : r.state === 'running' ? 'border-accent/60' : r.state === 'failed' ? 'border-danger/60' : 'border-ink-700'}`}>
              <div className={`num text-[10px] tracking-widest ${r.state === 'done' ? 'text-ok' : r.state === 'running' ? 'text-accent' : r.state === 'failed' ? 'text-danger' : 'text-ink-500'}`}>STEP {String(r.n).padStart(2, '0')}</div>
              <div className="truncate text-[11px] text-ink-200">{r.title}</div>
            </div>
          ) : (
            <>
              <span className={`num mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[9px] ${DOT[r.state]}`}>{r.state === 'done' ? '✓' : r.state === 'failed' ? '!' : r.n}</span>
              <div className="min-w-0">
                <div className="text-[12.5px] text-ink-100">{r.title.toUpperCase()}</div>
                {r.detail && <div className="text-[11.5px] leading-4 text-ink-400">{r.detail}</div>}
              </div>
            </>
          )}
        </li>
      ))}
    </ol>
  );
}
