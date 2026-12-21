import { useEffect, useRef, useState } from 'react';
import { exportPdf } from '../lib/pdf';
import { MODULES } from '../modules';
import { useActive, useStudio } from '../store/studio';
import { Viewport } from '../viewport/Viewport';
import { InputPanel } from './InputPanel';
import { ResultsPanel } from './ResultsPanel';
import { StatusPill } from './StatusPill';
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
      <button className="btn" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="examples">Load Example ▾</button>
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

function Header({ onHome }: { onHome: () => void }) {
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
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-ink-700 bg-ink-900 px-3">
      <button className="btn" onClick={onHome} aria-label="Back to modules">← Modules</button>
      <div className="mx-2 flex items-baseline gap-2">
        <span className="text-[15px] font-semibold tracking-tight">FEM Studio</span>
        <span className="text-ink-500">/</span>
        <span className="text-[15px] font-semibold text-accent">{MODULES[kind!].title}</span>
      </div>
      <ExamplesMenu />
      <div className="flex-1" />
      <StatusPill online={online} />
      <button className="btn" onClick={reset} data-testid="reset">Reset</button>
      <button className="btn" onClick={doExport} disabled={!canExport || busy} data-testid="export">{busy ? 'Exporting…' : 'Export PDF'}</button>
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
  const res = st!.result;
  const model = st!.solvedModel;
  return (
    <div className="flex min-h-0 flex-col border-t border-ink-700 bg-ink-900" style={{ height }}>
      <div className="flex shrink-0 items-center border-b border-ink-700 px-2" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className="tab" onClick={() => setTab(t)} data-testid={`tab-${t}`}>{t}</button>
        ))}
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

export function Workspace({ onHome }: { onHome: () => void }) {
  const solve = useStudio((s) => s.solve);
  const [h, setH] = useState(() => Math.round(window.innerHeight * 0.38));
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        void solve();
      }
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
  return (
    <div className="flex h-full flex-col" data-testid="workspace">
      <Header onHome={onHome} />
      <div className="flex min-h-0 flex-1">
        <aside className="scroll-thin w-[400px] shrink-0 overflow-y-auto border-r border-ink-700 bg-ink-900" aria-label="Inputs">
          <InputPanel />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1">
            <main className="min-w-0 flex-1"><Viewport /></main>
            <aside className="scroll-thin w-[290px] shrink-0 overflow-y-auto border-l border-ink-700 bg-ink-900" aria-label="Key results">
              <ResultsPanel />
            </aside>
          </div>
          <div className="h-1.5 shrink-0 cursor-row-resize bg-ink-800 hover:bg-accent/60" onPointerDown={startDrag} role="separator" aria-label="Resize bottom panel" />
          <BottomPanel height={h} />
        </div>
      </div>
    </div>
  );
}
