import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { exportPdf } from '../lib/pdf';
import { MODULES } from '../modules';
import { useActive, useStudio } from '../store/studio';
import { Viewport } from '../viewport/Viewport';
import { InputPanel } from './InputPanel';
import { ResultsPanel } from './ResultsPanel';
import { StatusPill } from './StatusPill';
import { CreditsFooter, Logo, ThemeToggle } from './Brand';
import { Presentation } from './Presentation';
import { ContourTab, DiagramsTab, StepsTab, TablesTab } from './tabs';

function ExamplesMenu() {
  const { kind } = useActive();
  const load = useStudio((s) => s.loadExample);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  return (
    <div className="relative" ref={ref}>
      <button className="btn" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="examples"><span className="hidden lg:inline">Load </span>Example ▾</button>
      {open && (
        <div className="panel absolute left-0 top-10 z-50 w-80 rounded-lg p-1 shadow-2xl">
          {MODULES[kind!].examples.map((ex, i) => (
            <button key={ex.name} className="block w-full rounded-md px-3 py-2 text-left hover:bg-ink-800" data-testid={`example-${i}`}
              onClick={() => { load(i); setOpen(false); }}>
              <div className="text-sm font-medium text-ink-100">{ex.name}</div>
              <div className="text-xs text-ink-400">{ex.description}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Header({ onHome, onPresent, onHelp, onToggleInputs, onToggleResults }: { onHome: () => void; onPresent: () => void; onHelp: () => void; onToggleInputs: () => void; onToggleResults: () => void }) {
  const { kind, st } = useActive();
  const solve = useStudio((s) => s.solve);
  const reset = useStudio((s) => s.reset);
  const online = useStudio((s) => s.online);
  const [busy, setBusy] = useState(false);
  const solving = st!.status === 'solving';
  const canExport = !!st!.result && !!st!.solvedModel;
  const doExport = async () => {
    setBusy(true);
    try {
      const canvas = document.querySelector<HTMLCanvasElement>('#fem-viewport canvas');
      await exportPdf(kind!, st!.solvedModel!, st!.result!, canvas);
    } finally {
      setBusy(false);
    }
  };
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 overflow-x-auto border-b border-ink-700 bg-ink-900 px-3">
      <button className="btn" onClick={onHome} aria-label="Back to modules">←<span className="hidden sm:inline"> Modules</span></button>
      <button className="btn lg:hidden" onClick={onToggleInputs} data-testid="toggle-inputs">Inputs</button>
      <div className="mx-2 flex items-center gap-2">
        <Logo className="h-6 w-6" />
        <span className="hidden text-[13px] font-semibold tracking-[0.16em] whitespace-nowrap uppercase xl:inline">FEM Studio</span>
        <span className="hidden text-ink-500 xl:inline">/</span>
        <span className="text-[15px] font-semibold text-accent">{MODULES[kind!].title}</span>
      </div>
      <ExamplesMenu />
      <div className="flex-1" />
      <span className="hidden xl:inline-flex"><StatusPill online={online} /></span>
      <button className="btn xl:hidden" onClick={onToggleResults} data-testid="toggle-results">Results</button>
      <button className="btn" onClick={onPresent} title="Presentation mode (P)" data-testid="present">▣<span className="hidden lg:inline"> Present</span></button>
      <ThemeToggle small />
      <button className="btn btn-sm" onClick={onHelp} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">?</button>
      <button className="btn" onClick={reset} data-testid="reset" title="Reset this module">↺<span className="hidden lg:inline"> Reset</span></button>
      <button className="btn" onClick={doExport} disabled={!canExport || busy} data-testid="export">{busy ? 'Exporting…' : <>PDF<span className="hidden lg:inline"> export</span></>}</button>
      <button className="btn btn-accent min-w-[96px] justify-center" onClick={() => void solve()} disabled={solving} data-testid="solve" title="Ctrl + Enter">
        {solving ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-ink-950 border-t-transparent" /> : '▶'} Solve
      </button>
    </header>
  );
}

const TABS = ['Diagrams', 'Contour', 'Steps', 'Tables'] as const;

function BottomPanel({ height }: { height: number }) {
  const { kind, st } = useActive();
  const [tab, setTab] = useState<(typeof TABS)[number]>('Diagrams');
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [ind, setInd] = useState({ left: 0, width: 0 });
  useLayoutEffect(() => {
    const el = tabRefs.current[TABS.indexOf(tab)];
    if (el) setInd({ left: el.offsetLeft, width: el.offsetWidth });
  }, [tab]);
  const res = st!.result;
  const model = st!.solvedModel;
  return (
    <div className="flex min-h-0 flex-col border-t border-ink-700 bg-ink-900" style={{ height }}>
      <div className="flex shrink-0 items-center border-b border-ink-700 px-2" role="tablist">
        <div className="relative flex">
          {TABS.map((t, i) => (
            <button key={t} ref={(el) => { tabRefs.current[i] = el; }} role="tab" aria-selected={tab === t} className="tab tab-slide" onClick={() => setTab(t)} data-testid={`tab-${t}`}>{t}</button>
          ))}
          <span className="pointer-events-none absolute bottom-0 h-0.5 bg-accent transition-all duration-300 ease-out" style={{ left: ind.left, width: ind.width }} />
        </div>
        {res && st!.stale && <span className="ml-auto pr-2 text-xs text-amber-300/90">showing the last solution: inputs have changed</span>}
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-auto">
        {!res || !model ? (
          <div className="flex h-full items-center justify-center text-ink-400" data-testid="bottom-empty">
            {st!.status === 'solving' ? 'Solving…' : 'Press Solve to see diagrams, contours, the step-by-step solution and tables.'}
          </div>
        ) : tab === 'Diagrams' ? (
          <DiagramsTab kind={kind!} res={res} model={model} />
        ) : tab === 'Contour' ? (
          <ContourTab kind={kind!} res={res} />
        ) : tab === 'Steps' ? (
          <StepsTab kind={kind!} res={res} />
        ) : (
          <TablesTab res={res} />
        )}
      </div>
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Ctrl + Enter', 'Solve'],
  ['P', 'Presentation mode'],
  ['← / →', 'Previous / next slide (presentation)'],
  ['Space', 'Play / pause slides (presentation)'],
  ['Esc', 'Exit presentation / close dialogs'],
  ['N', 'Toggle node labels'],
  ['E', 'Toggle element labels'],
  ['L', 'Toggle loads'],
  ['U', 'Toggle undeformed outline'],
  ['Shift + T', 'Toggle dark / light theme'],
  ['?', 'This list'],
];

function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={onClose} role="dialog" aria-label="Keyboard shortcuts">
      <div className="panel w-[min(460px,92vw)] rounded-sm p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Keyboard shortcuts</h2>
          <button className="btn btn-sm" onClick={onClose}>✕</button>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          {SHORTCUTS.map(([k, d]) => <Fragment key={k}><dt className="num text-accent">{k}</dt><dd className="text-ink-300">{d}</dd></Fragment>)}
        </dl>
      </div>
    </div>
  );
}

/** Simulate mode (opened from the AI solution): every input change re-solves after a short pause. */
function SimulateBar() {
  const { kind, st } = useActive();
  const live = useStudio((s) => s.live);
  const setLive = useStudio((s) => s.setLive);
  const solve = useStudio((s) => s.solve);
  const model = st!.model;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!live) return;
    const id = setTimeout(() => void solve(), 280);
    return () => clearTimeout(id);
  }, [model, live, solve]);
  const res = st!.result;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-accent/40 bg-accent/5 px-3 py-1.5 text-[12.5px]" data-testid="simulate-bar">
      <span className="num rounded-sm border border-accent/60 px-1.5 text-[11px] tracking-[0.2em] text-accent">SIMULATION</span>
      <span className="text-ink-300">Change any input on the left (geometry, section, material, loads, supports, units, BC method); {live ? 'results update automatically' : 'press Solve to update'}.</span>
      <span className={`num ${st!.status === 'error' ? 'text-danger' : st!.stale || st!.status === 'solving' ? 'text-warn' : 'text-ok'}`} data-testid="simulate-state">
        {st!.status === 'solving' ? '● solving…' : st!.status === 'error' ? `● ${st!.apiError?.error ?? 'error'}` : st!.stale ? '● inputs changed' : res ? `● solved · equilibrium ${res.checks.passed ? '✓' : '✗'}` : '● not solved'}
      </span>
      <div className="flex-1" />
      <label className="flex cursor-pointer items-center gap-1.5 text-ink-200"><input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} data-testid="live-toggle" /> Live update</label>
      <a className="btn btn-sm" href="#/sim" data-testid="back-to-solution">← Back to AI solution ({MODULES[kind!].title})</a>
    </div>
  );
}

export function Workspace({ onHome }: { onHome: () => void }) {
  const solve = useStudio((s) => s.solve);
  const simulating = useStudio((s) => s.live || s.quick);
  // leaving the workspace ends Simulate mode
  useEffect(() => () => { useStudio.getState().setLive(false); useStudio.getState().setQuick(false); }, []);
  const [h, setH] = useState(() => Math.round(window.innerHeight * 0.38));
  const [presenting, setPresenting] = useState(false);
  const [help, setHelp] = useState(false);
  const [inputsOpen, setInputsOpen] = useState(false);
  const [resultsOpen, setResultsOpen] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        void solve();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
      const { view, setView } = useStudio.getState();
      const k = e.key;
      if (k === '?') setHelp((v) => !v);
      else if (k === 'Escape') setHelp(false);
      else if (e.shiftKey) return;
      else if (k === 'p' || k === 'P') setPresenting((v) => !v);
      else if (k === 'n') setView({ showNodes: !view.showNodes });
      else if (k === 'e') setView({ showElements: !view.showElements });
      else if (k === 'l') setView({ showLoads: !view.showLoads });
      else if (k === 'u') setView({ showUndeformed: !view.showUndeformed });
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [solve]);
  const startDrag = (e: React.PointerEvent) => {
    const y0 = e.clientY, h0 = h;
    const move = (ev: PointerEvent) => setH(Math.min(window.innerHeight - 220, Math.max(140, h0 - (ev.clientY - y0))));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const drawer = 'fixed top-14 bottom-7 z-40 shadow-2xl transition-transform duration-300 lg:static lg:z-auto lg:translate-x-0 lg:shadow-none';
  return (
    <div className={`flex h-full flex-col ${presenting ? 'presenting' : ''}`} data-testid="workspace">
      {!presenting && (
        <Header onHome={onHome} onPresent={() => setPresenting(true)} onHelp={() => setHelp(true)}
          onToggleInputs={() => { setInputsOpen((v) => !v); setResultsOpen(false); }}
          onToggleResults={() => { setResultsOpen((v) => !v); setInputsOpen(false); }} />
      )}
      {!presenting && simulating && <SimulateBar />}
      <div className="relative flex min-h-0 flex-1">
        {!presenting && (inputsOpen || resultsOpen) && <div className="fixed inset-x-0 top-14 bottom-7 z-30 bg-black/50 xl:hidden" onClick={() => { setInputsOpen(false); setResultsOpen(false); }} />}
        {!presenting && (
          <aside className={`scroll-thin left-0 w-[min(400px,88vw)] shrink-0 overflow-y-auto border-r border-ink-700 bg-ink-900 lg:w-[360px] xl:w-[400px] ${drawer} ${inputsOpen ? 'translate-x-0' : '-translate-x-full'}`} aria-label="Inputs">
            <InputPanel />
          </aside>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="relative flex min-h-0 flex-1">
            <main className="relative min-w-0 flex-1">
              <Viewport />
              {presenting && <Presentation onExit={() => setPresenting(false)} />}
            </main>
            {!presenting && (
              <aside className={`scroll-thin right-0 w-[290px] shrink-0 overflow-y-auto border-l border-ink-700 bg-ink-900 xl:static xl:z-auto xl:translate-x-0 xl:shadow-none fixed top-14 bottom-7 z-40 shadow-2xl transition-transform duration-300 ${resultsOpen ? 'translate-x-0' : 'translate-x-full'}`} aria-label="Key results">
                <ResultsPanel />
              </aside>
            )}
          </div>
          {!presenting && (
            <>
              <div className="h-1.5 shrink-0 cursor-row-resize bg-ink-800 transition-colors hover:bg-accent/60" onPointerDown={startDrag} role="separator" aria-label="Resize bottom panel" />
              <BottomPanel height={h} />
            </>
          )}
        </div>
      </div>
      {!presenting && <CreditsFooter compact />}
      {help && <HelpDialog onClose={() => setHelp(false)} />}
    </div>
  );
}
