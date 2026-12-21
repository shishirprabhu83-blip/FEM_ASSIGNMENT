import gsap from 'gsap';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ModuleKind, SolveResponse } from '../api/types';
import { projectInfo } from '../config/projectInfo';
import { prefersReducedMotion } from '../lib/anim';
import { makeXf, modelParts } from '../lib/fields';
import { fmt } from '../lib/format';
import { MODULES } from '../modules';
import { useActive, useStudio, type ViewState } from '../store/studio';
import { UniversityLogo } from './Brand';
import { StepsTab } from './tabs';

/**
 * Guided presentation for live demonstrations. Each slide sets the real
 * viewport (what is drawn, which result field) and, at "Run the analysis",
 * calls the real solver. Every number shown comes from the solver response.
 */
interface Slide {
  title: string;
  view: Partial<ViewState>;
  /** side panel content (calculation steps, equilibrium) */
  panel?: 'steps' | 'equilibrium';
  solve?: boolean;
  needsResult?: boolean;
  text: (kind: ModuleKind, res: SolveResponse | null, counts: { nodes: number; elems: number }) => ReactNode;
}

const stressField = (kind: ModuleKind) => (kind === 'beam' ? 'bstress' : 'stress');

const SLIDES: Slide[] = [
  { title: 'The structure', view: { showLoads: false, showNodes: false, showElements: false, showDims: true, showUndeformed: true },
    text: (k) => <>{MODULES[k].title}: {MODULES[k].tagline}. Dimensions are shown in the model’s own units.</> },
  { title: 'Boundary conditions', view: { showLoads: false, showNodes: false, showElements: false, showDims: false },
    text: (k) => k === 'truss'
      ? 'Pinned supports restrain both displacements; rollers restrain only the displacement normal to their rolling surface.'
      : k === 'beam'
        ? 'Fixed supports restrain deflection and slope, pins and rollers restrain deflection only. Springs and settlements enter as stiffness and prescribed displacement.'
        : 'Fixed ends restrain axial displacement. A gap, if present, closes against the rigid wall only when the computed displacement reaches it.' },
  { title: 'Mesh: nodes and elements', view: { showNodes: true, showElements: true, showDims: false, showLoads: false },
    text: (_k, _r, c) => <>The model is discretized into <b className="num text-ink-100">{c.elems}</b> element{c.elems === 1 ? '' : 's'} joined at <b className="num text-ink-100">{c.nodes}</b> nodes. Each node carries the unknown displacements.</> },
  { title: 'Applied loads', view: { showLoads: true, showNodes: true, showElements: false },
    text: () => 'Loads are converted to equivalent nodal forces: point loads directly, distributed and thermal loads through consistent element load vectors.' },
  { title: 'Run the analysis', view: { showLoads: true, showNodes: true, showElements: true }, solve: true,
    text: () => 'The solver assembles element stiffness matrices into [K], applies the boundary conditions and solves [K]{u} = {F}. The animation shows that sequence on this model.' },
  { title: 'Deformed shape', view: { field: 'total', showUndeformed: true, showLoads: false, showElements: false, scale: null }, needsResult: true,
    text: (_k, r) => {
      const s = r?.summary as Record<string, { value: number; unit: string } | undefined> | undefined;
      const d = s?.max_displacement ?? s?.max_deflection;
      return <>Deformation is drawn exaggerated by the scale factor shown at top left; the faint outline is the undeformed geometry.{d && <> Maximum computed displacement: <b className="num text-ink-100">{fmt(d.value)} {d.unit}</b>.</>}</>;
    } },
  { title: 'Stress distribution', view: { showUndeformed: false, showLoads: false }, needsResult: true,
    text: (k, r) => {
      const s = r?.summary as Record<string, { value: number; unit: string } | undefined> | undefined;
      const v = k === 'beam' ? s?.max_tensile_bending_stress : k === 'truss' ? s?.max_abs_stress : s?.max_stress;
      return <>Colour runs from blue (lowest) through cyan and yellow to red (highest), with values in the legend.{v && <> Peak: <b className="num text-ink-100">{fmt(v.value)} {v.unit}</b>.</>}</>;
    } },
  { title: 'Calculation steps', view: {}, panel: 'steps', needsResult: true,
    text: () => 'The complete hand calculation with the solver’s own numbers: given data, element matrices, assembly, boundary conditions, solution and recovery.' },
  { title: 'Equilibrium verification', view: {}, panel: 'equilibrium', needsResult: true,
    text: (_k, r) => r && <>Applied loads and reactions balance with a largest relative residual of <b className="num text-ink-100">{r.checks.max_relative_residual.toExponential(2)}</b>: {r.checks.passed ? <span className="text-ok">check passed ✓</span> : <span className="text-danger">check failed</span>}.</> },
];

function EquilibriumPanel({ res }: { res: SolveResponse }) {
  return (
    <div className="space-y-6 p-5">
      <div>
        <div className="mb-2 text-[11px] tracking-[0.3em] text-cyan uppercase">Support reactions</div>
        <table className="w-full text-sm">
          <tbody>
            {res.reactions.map((r, i) => (
              <tr key={i} className="border-b border-ink-700">
                <td className="py-1.5 text-ink-300">Node {r.node} · {r.support}</td>
                <td className="num py-1.5 text-right">
                  {r.value !== undefined ? `${r.component ?? 'R'} = ${fmt(r.value)}` : [r.Rx !== undefined && `Rx = ${fmt(r.Rx)}`, r.Ry !== undefined && `Ry = ${fmt(r.Ry)}`].filter(Boolean).join(', ')} {r.unit}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <div className="mb-2 text-[11px] tracking-[0.3em] text-cyan uppercase">Equilibrium check</div>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-ink-400"><th className="py-1 font-medium">Equation</th><th className="text-right font-medium">Applied</th><th className="text-right font-medium">Reactions</th><th className="text-right font-medium">Residual</th></tr></thead>
          <tbody>
            {res.checks.equilibrium.map((e, i) => (
              <tr key={i} className="eq-row border-b border-ink-700">
                <td className="py-1.5">{e.equation}</td>
                <td className="num text-right">{fmt(e.applied)}</td>
                <td className="num text-right">{fmt(e.reactions)}</td>
                <td className="num text-right text-ok">{e.residual.toExponential(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className={`mt-3 text-sm ${res.checks.passed ? 'text-ok' : 'text-danger'}`}>{res.checks.passed ? '✓ Equilibrium satisfied' : '✗ Equilibrium not satisfied'}</div>
      </div>
    </div>
  );
}

export function Presentation({ onExit }: { onExit: () => void }) {
  const { kind, st } = useActive();
  const setView = useStudio((s) => s.setView);
  const solve = useStudio((s) => s.solve);
  const loadExample = useStudio((s) => s.loadExample);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const k = kind!;
  const res = st!.result && !st!.stale ? st!.result : null;
  const slide = SLIDES[i];
  const def = MODULES[k];
  const scene = useMemo(() => def.scene(st!.model), [def, st]);
  const counts = useMemo(() => ({ nodes: scene.nodes.length, elems: modelParts(scene, makeXf(scene)).length }), [scene]);

  // apply the slide to the real viewport
  useEffect(() => {
    const v: Partial<ViewState> = { editMode: false, ...slide.view };
    if (slide.title === 'Stress distribution') v.field = stressField(k);
    setView(v);
    if (slide.solve && (!st!.result || st!.stale)) void solve();
    if (card.current && !prefersReducedMotion()) gsap.fromTo(card.current, { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.45, ease: 'power2.out' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i]);

  // empty truss? start from the first example so there is something to present
  useEffect(() => {
    if (scene.nodes.length === 0) loadExample(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const blocked = slide.needsResult && !res;
  const next = useCallback(() => setI((n) => Math.min(SLIDES.length - 1, n + 1)), []);
  const prev = useCallback(() => setI((n) => Math.max(0, n - 1)), []);

  // auto-advance while playing; waits for the solver before result slides
  useEffect(() => {
    if (!playing) return;
    if (i === SLIDES.length - 1) {
      setPlaying(false);
      return;
    }
    if (st!.status === 'solving') return;
    const ms = slide.solve ? 7000 : slide.panel ? 9000 : 5500;
    const id = window.setTimeout(next, ms);
    return () => window.clearTimeout(id);
  }, [playing, i, st, slide, next]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); prev(); }
      else if (e.key === ' ') { e.preventDefault(); setPlaying((p) => !p); }
      else if (e.key === 'Escape') onExit();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [next, prev, onExit]);

  return (
    <>
      {slide.panel && res && (
        <aside className="scroll-thin absolute inset-y-0 right-0 z-30 w-[min(560px,48%)] overflow-y-auto border-l border-ink-700 bg-ink-900/95 backdrop-blur" data-testid="present-panel">
          {slide.panel === 'steps' ? <StepsTab kind={k} res={res} startAll /> : <EquilibriumPanel res={res} />}
        </aside>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-40 flex flex-col items-start gap-3 p-4" data-testid="presentation">
        <div ref={card} className="pointer-events-auto max-w-[min(620px,calc(100%-2rem))] rounded-sm border border-ink-700 bg-ink-950/90 p-5 shadow-2xl backdrop-blur">
          <div className="flex items-center gap-3 text-[11px] tracking-[0.3em] text-cyan uppercase">
            <span className="num">{String(i + 1).padStart(2, '0')} / {String(SLIDES.length).padStart(2, '0')}</span>
            <span className="h-px flex-1 bg-ink-700" />
            <span className="text-ink-400">{def.title}</span>
          </div>
          <h3 className="mt-2 text-2xl font-semibold tracking-tight">{slide.title}</h3>
          <p className="mt-2 text-[14px] leading-6 text-ink-300">
            {blocked
              ? st!.status === 'solving' ? 'Solving…' : st!.apiError ? <span className="text-danger">{st!.apiError.error}</span> : 'Run the analysis first (previous slide).'
              : slide.text(k, res, counts)}
          </p>
        </div>

        <div className="pointer-events-auto flex w-full items-center gap-3">
          <div className="flex items-center gap-1 rounded-sm border border-ink-700 bg-ink-950/90 p-1 backdrop-blur">
            <button className="btn btn-sm" onClick={prev} disabled={i === 0} data-testid="present-prev">← Previous</button>
            <button className="btn btn-sm w-24 justify-center" onClick={() => setPlaying(!playing)} data-testid="present-play">{playing ? '❚❚ Pause' : '▶ Play'}</button>
            <button className="btn btn-sm btn-accent" onClick={next} disabled={i === SLIDES.length - 1} data-testid="present-next">Next →</button>
          </div>
          <div className="hidden flex-1 items-center gap-1 md:flex">
            {SLIDES.map((s, j) => (
              <button key={s.title} title={s.title} onClick={() => setI(j)} className="group flex-1 py-2" aria-label={`Go to ${s.title}`}>
                <span className={`block h-1 rounded-full transition-colors ${j < i ? 'bg-accent/60' : j === i ? 'bg-accent' : 'bg-ink-700 group-hover:bg-ink-500'}`} />
              </button>
            ))}
          </div>
          <span className="hidden xl:inline-flex" title={projectInfo.university}><UniversityLogo className="h-6" /></span>
          <button className="btn btn-sm" onClick={onExit} data-testid="present-exit">✕ Exit (Esc)</button>
        </div>
      </div>
    </>
  );
}
