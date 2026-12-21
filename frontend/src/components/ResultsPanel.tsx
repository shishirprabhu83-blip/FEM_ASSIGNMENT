import type { ModuleKind, SolveResponse, SummaryValue } from '../api/types';
import { useAnimUI } from '../lib/anim';
import { fmt } from '../lib/format';
import { useActive } from '../store/studio';

interface Item {
  label: string;
  v: SummaryValue | undefined;
  where: (v: SummaryValue) => string;
}

const at = (U: string) => (v: SummaryValue) => (v.x !== undefined ? `at x = ${fmt(v.x)} ${U}` : '');

function items(kind: ModuleKind, r: SolveResponse): Item[] {
  const s = r.summary as Record<string, SummaryValue | undefined>;
  const L = r.units.length;
  if (kind === 'axial')
    return [
      { label: 'Max displacement', v: s.max_displacement, where: (v) => `node ${v.node}, x = ${fmt(v.x)} ${L}` },
      { label: 'Max |stress|', v: s.max_stress, where: at(L) },
      { label: 'Max tensile stress', v: s.max_tensile_stress, where: at(L) },
      { label: 'Max compressive stress', v: s.max_compressive_stress, where: at(L) },
      { label: 'Max |axial force|', v: s.max_axial_force, where: at(L) },
    ];
  if (kind === 'beam')
    return [
      { label: 'Max deflection', v: s.max_deflection, where: at(L) },
      { label: 'Max slope', v: s.max_slope, where: at(L) },
      { label: 'Max sagging moment', v: s.max_sagging_moment, where: at(L) },
      { label: 'Max hogging moment', v: s.max_hogging_moment, where: at(L) },
      { label: 'Max |shear|', v: s.max_shear, where: at(L) },
      { label: 'Max tensile bending stress', v: s.max_tensile_bending_stress, where: at(L) },
      { label: 'Max compressive bending stress', v: s.max_compressive_bending_stress, where: at(L) },
    ];
  return [
    { label: 'Max displacement', v: s.max_displacement, where: (v) => `node ${v.node} (ux ${fmt(v.ux as number)}, uy ${fmt(v.uy as number)})` },
    { label: 'Max tension', v: s.max_tension ?? undefined, where: (v) => `member ${v.member}` },
    { label: 'Max compression', v: s.max_compression ?? undefined, where: (v) => `member ${v.member}` },
    { label: 'Max |stress|', v: s.max_abs_stress, where: (v) => `member ${v.member}` },
  ];
}

const ease = (t: number) => 1 - (1 - t) ** 3;

export function ResultsPanel() {
  const { kind, st } = useActive();
  const count = ease(useAnimUI((s) => s.count));
  const r = st!.result;
  if (!r)
    return (
      <div className="p-4 text-sm text-ink-300" data-testid="results-empty">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-400">Key results</div>
        <p>No results yet.</p>
        <p className="mt-1 text-ink-400">Press <b className="text-ink-200">Solve</b> (Ctrl + Enter) to run the analysis.</p>
      </div>
    );
  const its = items(kind!, r).filter((i) => i.v);
  const ok = r.checks.passed;
  return (
    <div className="space-y-4 p-4" data-testid="results-panel">
      {st!.stale && (
        <div className="rounded-md border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">Inputs changed since this solution. Solve again to update.</div>
      )}
      <div>
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-400">Key results</div>
        <div className="space-y-2.5">
          {its.map((i) => (
            <div key={i.label}>
              <div className="text-xs text-ink-300">{i.label}</div>
              <div className="num text-[19px] font-semibold leading-6 text-ink-100" data-testid={`kr-${i.label}`}>
                {fmt(i.v!.value * count, 4)} <span className="text-sm font-normal text-ink-300">{i.v!.unit}</span>
              </div>
              <div className="text-[11.5px] text-ink-400">{i.where(i.v!)}</div>
            </div>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-400">Reactions</div>
        <table className="w-full text-[13px]">
          <tbody>
            {r.reactions.map((x, i) => (
              <tr key={i} className="border-t border-ink-800">
                <td className="py-1 text-ink-300">Node {x.node}</td>
                {kind === 'truss' ? (
                  <td className="num py-1 text-right">Rx {fmt((x.Rx ?? 0) * count)}<br />Ry {fmt((x.Ry ?? 0) * count)} {x.unit}</td>
                ) : (
                  <td className="num py-1 text-right">{x.component} {fmt((x.value ?? 0) * count)} {x.unit}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-400">Checks</div>
        <div className={`rounded-md px-3 py-2 text-[13px] ${ok ? 'bg-ok/10 text-ok' : 'bg-danger/10 text-danger'}`} data-testid="checks">
          {ok ? '✓ Equilibrium satisfied' : '✗ Equilibrium residual too large'}
          <div className="num text-[11.5px] text-ink-300">max relative residual {r.checks.max_relative_residual.toExponential(2)}</div>
        </div>
        {kind === 'truss' && typeof r.summary.determinacy === 'string' && <p className="mt-1.5 text-[12px] text-ink-300">{r.summary.determinacy}</p>}
        {kind === 'truss' && Array.isArray(r.summary.zero_force_members) && (r.summary.zero_force_members as number[]).length > 0 && (
          <p className="mt-1 text-[12px] text-ink-300">Zero-force members: {(r.summary.zero_force_members as number[]).join(', ')}</p>
        )}
        {kind === 'axial' && Array.isArray(r.summary.gaps) && (r.summary.gaps as { node: number; closed: boolean; gap: number }[]).map((g) => (
          <p key={g.node} className="mt-1 text-[12px] text-ink-300">Gap at node {g.node} ({fmt(g.gap)} mm): {g.closed ? 'closed, wall carries load' : 'stays open'}</p>
        ))}
      </div>
      {r.warnings.length > 0 && (
        <div>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-400">Warnings</div>
          {r.warnings.map((w, i) => <p key={i} className="mb-1 rounded bg-amber-400/10 px-2 py-1 text-[12px] text-amber-200">{w}</p>)}
        </div>
      )}
    </div>
  );
}
