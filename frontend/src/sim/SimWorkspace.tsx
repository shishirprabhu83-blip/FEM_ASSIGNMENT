/**
 * AI SIMULATION workspace (#/sim): describe a problem in words → the interpreter reads it
 * into a structured problem → the user reviews and completes the values → the model is
 * generated → the existing FEM solver runs → solution, results and follow-up questions.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { solve as apiSolve } from '../api/client';
import type { SolveResponse } from '../api/types';
import { keyResults } from '../ai/assistant';
import { TEXT_EXAMPLES } from '../ai/examples';
import { generate, type Generated } from '../ai/generate';
import { applyField, approve, blocking, derive, fields } from '../ai/missing';
import { interpretLocal, LOCAL_ENGINE_LABEL } from '../ai/parser';
import { KIND_LABEL, type Interpretation, type Problem } from '../ai/problem';
import { deleteProject, listProjects, newId, renameProject, saveProject, type HistoryEntry, type Project } from '../ai/projects';
import { interpretRemote, remoteStatus } from '../ai/remote';
import { CreditsFooter, Logo, ThemeToggle } from '../components/Brand';
import { InputPanel } from '../components/InputPanel';
import { StatusPill } from '../components/StatusPill';
import { ContourTab, DiagramsTab, TablesTab } from '../components/tabs';
import { fmt } from '../lib/format';
import { exportPdf } from '../lib/pdf';
import { MODULES } from '../modules';
import type { Model } from '../modules/types';
import { useStudio } from '../store/studio';
import { Viewport } from '../viewport/Viewport';
import { AssistantPanel } from './Assistant';
import { download, resultsCsv, summaryMarkdown } from './exporters';
import { Detection, ReviewPanel } from './Review';
import { SolutionReport } from './Solution';
import { buildStages, StageList } from './Stages';

const PLACEHOLDER = 'Example: A simply supported steel beam of 4 metres is subjected to a uniformly distributed load of 10 kN/m. Calculate the support reactions, maximum bending moment and deflection.';

interface Scenario {
  id: string;
  label: string;
  problem: Problem;
  model: Model;
  result: SolveResponse;
}

const TABS = [['solution', 'Solution A–M'], ['diagrams', 'Diagrams'], ['contour', 'Contour'], ['tables', 'Tables'], ['compare', 'Compare']] as const;
type Tab = (typeof TABS)[number][0];

function headline(p: Problem, r: SolveResponse): string[] {
  return keyResults(p, r).slice(0, 3).map((k) => `${k.label} ${fmt(k.value, 4)} ${k.unit}`);
}

function compareLines(a: Scenario, b: Scenario): string[] {
  const ka = keyResults(a.problem, a.result), kb = keyResults(b.problem, b.result);
  const out: string[] = [];
  for (const x of ka) {
    const y = kb.find((z) => z.key === x.key);
    if (!y) continue;
    const ratio = x.value !== 0 ? y.value / x.value : null;
    out.push(`${x.label}: ${fmt(x.value, 5)} → ${fmt(y.value, 5)} ${y.unit}${ratio !== null && Number.isFinite(ratio) ? `  (× ${fmt(ratio, 4)})` : ''}`);
  }
  return out;
}

function Menu({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: React.ReactNode; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    setTimeout(() => window.addEventListener('mousedown', on), 0);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('mousedown', on); window.removeEventListener('keydown', key); };
  }, [open, onClose]);
  if (!open) return null;
  return <div ref={ref} role="menu" aria-label={label} className="absolute z-50 mt-1 max-h-[70vh] w-[min(440px,92vw)] overflow-y-auto rounded-sm border border-ink-600 bg-ink-900 p-1 shadow-2xl">{children}</div>;
}

export default function SimWorkspace() {
  const [text, setText] = useState(() => sessionStorage.getItem('fem.sim.draft') ?? '');
  const [interp, setInterp] = useState<Interpretation | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [interpreting, setInterpreting] = useState(false);
  const [inputErr, setInputErr] = useState<string | null>(null);
  const [remote, setRemote] = useState<{ ai: boolean; model?: string }>({ ai: false });
  const [remoteErr, setRemoteErr] = useState<string | null>(null);
  const [gen, setGen] = useState<Generated | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('solution');
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [cmp, setCmp] = useState<[string, string]>(['', '']);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [project, setProject] = useState({ id: newId(), name: 'Untitled simulation', saved: false });
  const [projects, setProjects] = useState<Project[]>(() => listProjects());
  const [menu, setMenu] = useState<null | 'examples' | 'projects' | 'export'>(null);
  const [help, setHelp] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const interpreted = useRef('');
  /** true while handing the model over to the Simulate workspace */
  const leaving = useRef(false);

  const loadModel = useStudio((s) => s.loadModel);
  const solveStore = useStudio((s) => s.solve);
  const active = useStudio((s) => s.active);
  const online = useStudio((s) => s.online);
  const st = useStudio((s) => (s.active ? s.modules[s.active] : null));

  useEffect(() => {
    document.title = 'AI Simulation · FEM Studio';
    void remoteStatus().then(setRemote);
    return () => { document.title = 'FEM Studio'; };
  }, []);
  useEffect(() => { sessionStorage.setItem('fem.sim.draft', text); }, [text]);
  // the AI workspace shows results at once: no cinematic solve animation
  useEffect(() => {
    useStudio.getState().setQuick(true);
    return () => { if (!leaving.current) useStudio.getState().setQuick(false); };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);

  const engineLabel = remote.ai ? `AI model (${remote.model ?? 'Claude'}) through the FEM Studio backend` : LOCAL_ENGINE_LABEL;
  const ready = !!problem && !!gen && active === problem.kind && !!st;
  const solved = ready && st!.status === 'done' && !!st!.result && !st!.stale && !!st!.solvedModel;
  const modelEdited = ready && JSON.stringify(st!.model) !== JSON.stringify(gen!.model);
  const sim = solved ? { problem: problem!, model: st!.solvedModel!, result: st!.result! } : null;

  /** problem → model (only when nothing required is missing) */
  const rebuild = useCallback((p: Problem | null) => {
    if (!p || blocking(p).length) {
      setGen(null);
      return null;
    }
    try {
      const g = generate(p);
      setGen(g);
      loadModel(p.kind, g.model);
      return g;
    } catch {
      setGen(null);
      return null;
    }
  }, [loadModel]);

  const runSolver = useCallback(async (p: Problem, label = 'Base case') => {
    setBusy('Running the FEM solver…');
    await solveStore();
    setBusy(null);
    const s = useStudio.getState();
    const m = s.active ? s.modules[s.active] : null;
    if (m?.status === 'done' && m.result && m.solvedModel) {
      const sc: Scenario = { id: 'base', label, problem: p, model: m.solvedModel, result: m.result };
      setScenarios((x) => [sc, ...x.filter((y) => y.id !== 'base')]);
      setHistory((h) => [{ at: Date.now(), label, lines: headline(p, m.result!) }, ...h].slice(0, 40));
      setTab('solution');
    }
  }, [solveStore]);

  const interpretNow = useCallback(async (t0?: string) => {
    const t = (t0 ?? text).trim();
    if (t.length < 12) {
      setInputErr('Describe the problem in a sentence or two: the structure, its supports, dimensions, loads and what to find.');
      textRef.current?.focus();
      return;
    }
    setInputErr(null);
    setRemoteErr(null);
    setInterpreting(true);
    let r: Interpretation;
    if (remote.ai) {
      try {
        r = await interpretRemote(t);
      } catch (e) {
        setRemoteErr((e as Error).message);
        r = interpretLocal(t);
      }
    } else r = interpretLocal(t);
    interpreted.current = t;
    setInterp(r);
    setScenarios([]);
    const p = r.problem ? derive(r.problem) : null;
    setProblem(p);
    const g = rebuild(p);
    setInterpreting(false);
    // nothing missing → solve straight away so the full worked solution appears
    if (g && p) await runSolver(p);
  }, [text, remote.ai, rebuild, runSolver]);

  const onSet = (id: string, t: string) => {
    if (!problem) return null;
    const r = applyField(problem, id, t);
    if (r.error) return r.error;
    setProblem(r.problem);
    if (rebuild(r.problem)) void runSolver(r.problem);
    return null;
  };
  const onApprove = (id: string) => {
    if (!problem) return;
    const q = approve(problem, id);
    setProblem(q);
    if (rebuild(q)) void runSolver(q);
  };

  const runScenario = async (label: string, p: Problem): Promise<string[]> => {
    const base = scenarios.find((s) => s.id === 'base');
    if (!base) throw new Error('Solve the base case first.');
    const b = blocking(p);
    if (b.length) throw new Error(`The scenario still needs: ${b.map((f) => f.label).join(', ')}.`);
    const g = generate(p);
    const errs = MODULES[p.kind].validate(g.model);
    if (Object.keys(errs).length) throw new Error(`The scenario model is invalid: ${Object.values(errs)[0]}`);
    const result = await apiSolve(p.kind, MODULES[p.kind].buildRequest(g.model));
    const sc: Scenario = { id: newId(), label, problem: p, model: g.model, result };
    setScenarios((x) => [...x, sc]);
    setCmp(['base', sc.id]);
    setHistory((h) => [{ at: Date.now(), label: `Scenario: ${label}`, lines: headline(p, result) }, ...h].slice(0, 40));
    return [`Scenario “${label}” solved by the FEM solver (equilibrium ${result.checks.passed ? 'satisfied' : 'NOT satisfied'}). Base → scenario:`, ...compareLines(base, sc)];
  };

  const loadScenario = async (sc: Scenario) => {
    setProblem(sc.problem);
    if (rebuild(sc.problem)) await runSolver(sc.problem, sc.label);
  };

  const save = () => {
    if (!problem) return setToast('Interpret a problem before saving.');
    const p = saveProject({ id: project.id, name: project.name, text: interpreted.current || text, problem, history });
    setProject({ id: p.id, name: p.name, saved: true });
    setProjects(listProjects());
    setToast(`Saved “${p.name}”`);
  };
  const open = async (pr: Project) => {
    setMenu(null);
    setText(pr.text);
    const r = interpretLocal(pr.text);
    setInterp({ ...r, kind: pr.problem.kind, problem: pr.problem });
    interpreted.current = pr.text;
    setProblem(pr.problem);
    setHistory(pr.history);
    setScenarios([]);
    setProject({ id: pr.id, name: pr.name, saved: true });
    if (rebuild(pr.problem)) await runSolver(pr.problem);
  };
  /** hand the solved model to the full workspace, where every input can be changed and re-solved live */
  const simulate = () => {
    if (!problem || !interp) return;
    sessionStorage.setItem('fem.sim.resume', JSON.stringify({ text: interpreted.current, interp, problem }));
    leaving.current = true;
    const s = useStudio.getState();
    s.setQuick(true);
    s.setLive(true);
    window.location.hash = `/${problem.kind}`;
  };
  // coming back from Simulate: restore the problem and its solution
  useEffect(() => {
    const raw = sessionStorage.getItem('fem.sim.resume');
    if (!raw) return;
    sessionStorage.removeItem('fem.sim.resume');
    try {
      const r = JSON.parse(raw) as { text: string; interp: Interpretation; problem: Problem };
      interpreted.current = r.text;
      setText(r.text);
      setInterp(r.interp);
      setProblem(r.problem);
      if (rebuild(r.problem)) void runSolver(r.problem);
    } catch {
      /* ignore a damaged entry */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clear = () => {
    setText('');
    setInterp(null);
    setProblem(null);
    setGen(null);
    setScenarios([]);
    setInputErr(null);
    setRemoteErr(null);
    interpreted.current = '';
    useStudio.getState().setActive(null);
    textRef.current?.focus();
  };

  const exportReport = async () => {
    setMenu(null);
    if (!sim || !interp) return setToast('Solve the problem first.');
    setBusy('Building the PDF report…');
    try {
      const canvas = document.querySelector<HTMLCanvasElement>('#fem-viewport canvas');
      const assumed = fields(sim.problem).filter((f) => f.origin === 'assumed').map((f) => `Approved assumption: ${f.label} = ${f.value}`);
      const base = scenarios.find((s) => s.id === 'base');
      const notes = base ? scenarios.filter((s) => s.id !== 'base').flatMap((s) => [`Scenario "${s.label}" (base → scenario):`, ...compareLines(base, s)]) : [];
      await exportPdf(sim.problem.kind, sim.model, sim.result, canvas, {
        problem: interpreted.current,
        assumptions: [`Detected structure: ${KIND_LABEL[sim.problem.kind]}; analysis type: static structural analysis; interpreter: ${engineLabel}.`, ...interp.notes, ...assumed],
        notes,
      });
    } finally {
      setBusy(null);
    }
  };
  const exportCsv = () => {
    setMenu(null);
    if (!sim) return setToast('Solve the problem first.');
    download('fem-studio-results.csv', resultsCsv(sim.result), 'text/csv');
  };
  const exportSummary = () => {
    setMenu(null);
    if (!sim || !interp) return setToast('Solve the problem first.');
    const base = scenarios.find((s) => s.id === 'base');
    const extra = base ? scenarios.filter((s) => s.id !== 'base').flatMap((s) => [`## Scenario: ${s.label}`, '', ...compareLines(base, s).map((l) => `- ${l}`), '']) : [];
    download('fem-studio-summary.md', summaryMarkdown(interpreted.current, interp, sim.problem, sim.result, extra), 'text/markdown');
  };

  // keyboard: Ctrl+Enter interpret / solve, Ctrl+S save, ? help, E edit model, Esc close
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        if (text.trim() !== interpreted.current || !problem) void interpretNow();
        else if (gen && problem) void runSolver(problem);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '?') setHelp((v) => !v);
      else if (e.key === 'Escape') { setHelp(false); setEditOpen(false); setMenu(null); }
      else if ((e.key === 'e' || e.key === 'E') && !e.shiftKey && gen) setEditOpen((v) => !v);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const stages = buildStages({
    interpreted: interp?.kind ? `${KIND_LABEL[interp.kind]} · ${interp.engine === 'ai' ? 'AI model' : 'local parser'}${interp.evidence.length ? ` · ${interp.evidence.slice(0, 3).join(', ')}` : ''}` : null,
    gen: gen?.stages ?? null,
    genBlocked: problem && !gen ? `waiting for ${blocking(problem).length} value${blocking(problem).length === 1 ? '' : 's'}` : null,
    solving: st?.status === 'solving',
    solveError: st?.status === 'error' ? st.apiError?.error ?? 'Solver error' : null,
    result: ready ? st!.result : null,
    problem,
    stale: !!st?.stale,
  });

  const groups = useMemo(() => (['beam', 'axial', 'truss'] as const).map((k) => ({ k, items: TEXT_EXAMPLES.filter((e) => e.kind === k) })), []);
  const missingCount = problem ? blocking(problem).length : 0;

  return (
    <div className="flex h-full flex-col bg-ink-950" data-testid="sim-workspace">
      {/* ------------------------------------------------ top navigation */}
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-ink-700 bg-ink-900 px-3">
        <a href="#/" aria-label="FEM Studio home" className="flex items-center gap-2"><Logo className="h-7 w-7" /></a>
        <span className="num hidden rounded-sm border border-accent/50 px-2 py-0.5 text-[11px] tracking-[0.2em] text-accent sm:inline">AI SIMULATION</span>
        <label htmlFor="pname" className="sr-only">Project name</label>
        <input id="pname" className="input w-[min(260px,32vw)] border-transparent bg-transparent font-medium hover:border-ink-600" value={project.name}
          onChange={(e) => setProject({ ...project, name: e.target.value })} onBlur={() => { if (project.saved) { renameProject(project.id, project.name); setProjects(listProjects()); } }} data-testid="project-name" />
        <div className="flex-1" />
        <div className="hidden md:block"><StatusPill online={online} /></div>
        <button className="btn btn-sm" onClick={save} title="Save project (Ctrl+S)" data-testid="save-project">Save</button>
        <div className="relative">
          <button className="btn btn-sm" onClick={() => { setProjects(listProjects()); setMenu(menu === 'projects' ? null : 'projects'); }} aria-expanded={menu === 'projects'} data-testid="projects-btn">Projects ▾</button>
          <div className="absolute right-0"><Menu open={menu === 'projects'} onClose={() => setMenu(null)} label="Saved projects">
            {projects.length === 0 && <div className="p-3 text-[13px] text-ink-400">No saved projects yet. Press Save.</div>}
            {projects.map((pr) => (
              <div key={pr.id} className="flex items-center gap-1 rounded-sm p-1.5 hover:bg-ink-800" data-testid="project-item">
                <button className="flex-1 text-left" onClick={() => void open(pr)}>
                  <div className="text-[13px] text-ink-100">{pr.name}</div>
                  <div className="text-[11px] text-ink-500">{KIND_LABEL[pr.problem.kind]} · {new Date(pr.updated).toLocaleString()} · {pr.history.length} run{pr.history.length === 1 ? '' : 's'}</div>
                </button>
                <button className="btn btn-sm" onClick={() => { const n = prompt('Rename project', pr.name); if (n) { renameProject(pr.id, n); setProjects(listProjects()); if (pr.id === project.id) setProject({ ...project, name: n }); } }} aria-label={`Rename ${pr.name}`}>✎</button>
                <button className="btn btn-sm" onClick={() => { if (confirm(`Delete “${pr.name}”?`)) { deleteProject(pr.id); setProjects(listProjects()); } }} aria-label={`Delete ${pr.name}`}>🗑</button>
              </div>
            ))}
          </Menu></div>
        </div>
        <div className="relative">
          <button className="btn btn-sm" onClick={() => setMenu(menu === 'export' ? null : 'export')} disabled={!sim} aria-expanded={menu === 'export'} data-testid="export-btn">Export report ▾</button>
          <div className="absolute right-0"><Menu open={menu === 'export'} onClose={() => setMenu(null)} label="Export">
            <button className="block w-full rounded-sm p-2 text-left text-[13px] hover:bg-ink-800" onClick={() => void exportReport()} data-testid="export-pdf">PDF report <span className="text-ink-500">(input, steps, results, credits)</span></button>
            <button className="block w-full rounded-sm p-2 text-left text-[13px] hover:bg-ink-800" onClick={exportCsv} data-testid="export-csv">Result tables (.csv)</button>
            <button className="block w-full rounded-sm p-2 text-left text-[13px] hover:bg-ink-800" onClick={exportSummary} data-testid="export-summary">Simulation summary (.md)</button>
          </Menu></div>
        </div>
        <button className="btn btn-sm" onClick={() => setHelp(true)} aria-label="Keyboard shortcuts">?</button>
        <ThemeToggle small />
        <a href="#/" className="btn btn-sm" data-testid="sim-home">Home</a>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        {/* ------------------------------------------------ main column */}
        <main className="scroll-thin flex min-w-0 flex-1 flex-col lg:overflow-y-auto">
          <section className="border-b border-ink-700 p-5" aria-labelledby="ask-h">
            <h1 id="ask-h" className="text-[clamp(18px,2vw,24px)] font-semibold tracking-[0.12em] uppercase">Describe your engineering problem</h1>
            <p className="mt-1 text-[13.5px] text-ink-300">Enter your engineering problem in natural language. FEM AI will understand, configure and solve it.</p>
            <label htmlFor="prob" className="sr-only">Problem description</label>
            <textarea id="prob" ref={textRef} className="sim-prompt mt-4" value={text} placeholder={PLACEHOLDER} onChange={(e) => setText(e.target.value)} rows={5} aria-invalid={!!inputErr} aria-describedby="prob-help" data-testid="problem-input" />
            <div id="prob-help" className="mt-1 flex flex-wrap items-center gap-x-4 text-[11.5px] text-ink-500">
              <span>Supported: axial bars (uniform, stepped, tapered, thermal), beams (simply supported, cantilever, overhanging, fixed), plane pin-jointed trusses.</span>
              <span>Ctrl + Enter</span>
            </div>
            {inputErr && <div className="mt-2 text-[13px] text-danger" role="alert">{inputErr}</div>}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button className="btn btn-accent h-10 px-5 font-semibold" onClick={() => void interpretNow()} disabled={interpreting} data-testid="solve-problem">
                {interpreting ? 'Reading the problem…' : 'Solve Problem'}
              </button>
              <button className="btn h-10" onClick={clear} data-testid="clear-problem">Clear</button>
              <div className="relative">
                <button className="btn h-10" onClick={() => setMenu(menu === 'examples' ? null : 'examples')} aria-expanded={menu === 'examples'} data-testid="examples-btn">Example Problems ▾</button>
                <Menu open={menu === 'examples'} onClose={() => setMenu(null)} label="Example problems">
                  {groups.map((g) => (
                    <div key={g.k} className="mb-1">
                      <div className="px-2 pt-2 text-[10px] tracking-[0.25em] text-ink-400 uppercase">{KIND_LABEL[g.k]}</div>
                      {g.items.map((ex) => (
                        <button key={ex.title} className="block w-full rounded-sm px-2 py-1.5 text-left hover:bg-ink-800" data-testid="example-item"
                          onClick={() => { setText(ex.text); setMenu(null); textRef.current?.focus(); }}>
                          <div className="text-[13px] text-ink-100">{ex.title}</div>
                          <div className="line-clamp-1 text-[11px] text-ink-500">{ex.text}</div>
                        </button>
                      ))}
                    </div>
                  ))}
                </Menu>
              </div>
              <span className="ml-auto text-[11px] text-ink-500" data-testid="engine-badge">{remote.ai ? '● AI model connected' : '○ Local parser · no AI model connected'}</span>
            </div>
            {interpreting && <div className="relative mt-3 h-0.5 overflow-hidden bg-ink-800" aria-hidden><div className="sim-scan absolute inset-y-0 w-1/4 bg-gradient-to-r from-transparent via-accent to-transparent" /></div>}
          </section>

          {interp && !interp.kind && (
            <section className="m-5 rounded-sm border border-warn/40 bg-warn/10 p-4" role="alert" data-testid="unsupported">
              <div className="text-[12px] font-semibold tracking-[0.18em] text-warn uppercase">{interp.unsupported ? 'Problem not supported' : 'Problem not recognised'}</div>
              <p className="mt-1 text-[14px] text-ink-100">{interp.unsupported ?? 'This description could not be matched to a beam, an axial bar or a plane truss.'}</p>
              {interp.notes.map((n) => <p key={n} className="mt-1 text-[13px] text-ink-300">{n}</p>)}
              <p className="mt-2 text-[13px] text-ink-300">FEM Studio can currently solve: axial bars (uniform, stepped, tapered, with thermal loads or a gap), straight beams (point loads, moments, UDL, UVL) and 2D pin-jointed trusses. Try one of the Example Problems.</p>
            </section>
          )}

          {sim && interp && (
            <section aria-label="Results" data-testid="results">
              <div className="flex gap-1 border-b border-ink-700 px-3 pt-2" role="tablist">
                {TABS.map(([k, l]) => (
                  <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`tab-${k}`}
                    className={`rounded-t-sm px-3 py-2 text-[13px] ${tab === k ? 'border border-b-0 border-ink-700 bg-ink-900 text-ink-50' : 'text-ink-400 hover:text-ink-100'}`}>{l}</button>
                ))}
              </div>
              <div className="bg-ink-900/40">
                {tab === 'solution' && <SolutionReport text={interpreted.current} interp={interp} problem={sim.problem} model={sim.model} res={sim.result} onSimulate={simulate} />}
                {tab === 'diagrams' && <div className="p-2"><DiagramsTab kind={sim.problem.kind} res={sim.result} model={sim.model} /></div>}
                {tab === 'contour' && <div className="h-[420px] p-2"><ContourTab kind={sim.problem.kind} res={sim.result} /></div>}
                {tab === 'tables' && <TablesTab res={sim.result} />}
                {tab === 'compare' && (
                  <div className="p-4" data-testid="compare">
                    {scenarios.length < 2 ? (
                      <p className="text-[13px] text-ink-300">Ask a what-if question in the assistant (e.g. “What happens if the load increases by 20%?”). Each scenario is solved with the FEM solver and can be compared here.</p>
                    ) : (
                      <>
                        <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
                          {[0, 1].map((i) => (
                            <select key={i} className="input" value={cmp[i] || (i === 0 ? 'base' : scenarios[scenarios.length - 1].id)} aria-label={`Scenario ${i === 0 ? 'A' : 'B'}`}
                              onChange={(e) => setCmp((c) => (i === 0 ? [e.target.value, c[1]] : [c[0], e.target.value]))}>
                              {scenarios.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                            </select>
                          ))}
                        </div>
                        {(() => {
                          const a = scenarios.find((s) => s.id === (cmp[0] || 'base')) ?? scenarios[0];
                          const b = scenarios.find((s) => s.id === (cmp[1] || scenarios[scenarios.length - 1].id)) ?? scenarios[scenarios.length - 1];
                          const ka = keyResults(a.problem, a.result), kb = keyResults(b.problem, b.result);
                          return (
                            <>
                              <table className="w-full text-[13px]">
                                <thead><tr className="text-left text-ink-400"><th className="py-1 font-medium">Result</th><th className="font-medium">{a.label}</th><th className="font-medium">{b.label}</th><th className="font-medium">B / A</th></tr></thead>
                                <tbody>{ka.map((x) => {
                                  const y = kb.find((z) => z.key === x.key);
                                  return <tr key={x.key} className="border-t border-ink-800"><td className="py-1 text-ink-300">{x.label}</td><td className="num">{fmt(x.value, 5)} {x.unit}</td><td className="num">{y ? `${fmt(y.value, 5)} ${y.unit}` : '—'}</td><td className="num text-ink-400">{y && x.value !== 0 ? fmt(y.value / x.value, 4) : '—'}</td></tr>;
                                })}</tbody>
                              </table>
                              {b.id !== 'base' && <button className="btn btn-sm mt-3" onClick={() => void loadScenario(b)}>Load “{b.label}” into the workspace</button>}
                            </>
                          );
                        })()}
                      </>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}

          {problem && (
            <section className="border-b border-ink-700" aria-label="Structural model">
              <div className="flex flex-wrap items-center gap-2 px-5 py-2.5">
                <h2 className="text-[11px] font-semibold tracking-[0.2em] text-ink-400 uppercase">{solved ? 'Simulation result' : 'Generated structural model'}</h2>
                {modelEdited && <span className="rounded-sm border border-warn/50 px-1.5 text-[10.5px] text-warn">edited in the model editor</span>}
                <div className="flex-1" />
                <button className="btn btn-sm" onClick={() => setEditOpen(!editOpen)} disabled={!gen} aria-pressed={editOpen} data-testid="edit-model">EDIT MODEL</button>
                <button className="btn btn-accent btn-sm" disabled={!gen || st?.status === 'solving'} onClick={() => problem && void runSolver(problem)} data-testid="run-solver">
                  {st?.status === 'solving' ? 'Solving…' : online === null ? 'Solver loading…' : solved ? 'Re-run solver' : 'Confirm & run FEM solver'}
                </button>
                <button className="btn btn-sm" onClick={simulate} disabled={!gen} title="Open the full simulation: change any input and watch the results update" data-testid="simulate-top">▶ Simulate</button>
              </div>
              <div className="relative h-[48vh] min-h-[340px] border-t border-ink-700">
                {ready ? <Viewport /> : (
                  <div className="bg-grid flex h-full flex-col items-center justify-center gap-2 p-6 text-center" data-testid="model-waiting">
                    <div className="text-[13px] tracking-[0.18em] text-ink-300 uppercase">Model not generated yet</div>
                    <div className="max-w-md text-[13px] text-ink-400">{missingCount} value{missingCount === 1 ? '' : 's'} still needed. Fill them in under “Additional information required” on the right; nothing is assumed without your approval.</div>
                  </div>
                )}
                {st?.status === 'error' && st.apiError && ready && (
                  <div className="absolute inset-x-3 bottom-3 z-20 rounded-sm border border-danger/50 bg-ink-950/95 p-3 text-[13px]" role="alert" data-testid="solver-error">
                    <div className="font-semibold text-danger">{st.apiError.error}</div>
                    {st.apiError.fix && <div className="mt-1 text-ink-300">{st.apiError.fix}</div>}
                  </div>
                )}
                {busy && <div className="absolute right-3 top-3 z-20 rounded-sm border border-accent/50 bg-ink-950/90 px-3 py-1.5 text-[12px] text-accent" role="status">{busy}</div>}
              </div>
            </section>
          )}

          {!interp && (
            <section className="grid gap-px border-b border-ink-700 bg-ink-700 sm:grid-cols-3" aria-label="How it works">
              {[['1 · Read', 'The problem text is classified and every value is extracted with its unit, then converted to SI.'], ['2 · Check', 'You review the values; missing ones are asked for, and nothing is assumed without your approval.'], ['3 · Solve', 'The model is generated and the existing FEM solver computes every number, with a full step-by-step solution.']].map(([t, d]) => (
                <div key={t} className="bg-ink-950 p-5"><div className="num text-[12px] tracking-[0.2em] text-accent uppercase">{t}</div><p className="mt-1 text-[13px] text-ink-300">{d}</p></div>
              ))}
            </section>
          )}
        </main>

        {/* ------------------------------------------------ right column */}
        <aside className="scroll-thin flex w-full shrink-0 flex-col border-ink-700 bg-ink-900 lg:w-[400px] lg:overflow-y-auto lg:border-l" aria-label="Problem configuration">
          {interp ? <Detection interp={interp} engineLabel={interp.engine === 'ai' ? engineLabel : LOCAL_ENGINE_LABEL} remoteError={remoteErr} /> : (
            <div className="p-4 text-[13px] text-ink-400" data-testid="detection-empty">
              <div className="text-[10px] tracking-[0.25em] uppercase">Detected structure</div>
              <div className="mt-1 text-ink-300">Nothing yet. Write a problem and press Solve Problem.</div>
              <div className="mt-3 text-[11px] text-ink-500">{engineLabel}.</div>
            </div>
          )}
          {sim && <div className="h-[460px] shrink-0 border-b border-ink-700"><AssistantPanel key={interpreted.current} sim={sim} onScenario={runScenario} /></div>}
          {problem && <ReviewPanel problem={problem} notes={interp?.notes ?? []} onSet={onSet} onApprove={onApprove} />}
          {problem && (
            <div className="border-t border-ink-700 p-4">
              <div className="mb-2 text-[11px] font-semibold tracking-[0.2em] text-ink-400 uppercase">Workflow</div>
              <StageList rows={stages} />
            </div>
          )}
        </aside>
      </div>

      {/* ------------------------------------------------ bottom: status and history */}
      <footer className="shrink-0 border-t border-ink-700 bg-ink-900" aria-label="Status and history">
        <div className="flex items-center gap-3 px-3 py-1.5">
          <div className="min-w-0 flex-1"><StageList rows={stages} compact /></div>
          <details className="relative shrink-0">
            <summary className="btn btn-sm cursor-pointer list-none" data-testid="history-btn">History ({history.length})</summary>
            <div className="absolute bottom-9 right-0 z-50 max-h-[50vh] w-[min(420px,90vw)] overflow-y-auto rounded-sm border border-ink-600 bg-ink-900 p-2 shadow-2xl" data-testid="history">
              {history.length === 0 && <div className="p-2 text-[12px] text-ink-400">No calculations yet.</div>}
              {history.map((h) => (
                <div key={h.at + h.label} className="border-b border-ink-800 p-2 text-[12px]">
                  <div className="flex justify-between"><span className="text-ink-100">{h.label}</span><span className="text-ink-500">{new Date(h.at).toLocaleTimeString()}</span></div>
                  {h.lines.map((l) => <div key={l} className="num text-ink-400">{l}</div>)}
                </div>
              ))}
            </div>
          </details>
        </div>
        <CreditsFooter compact />
      </footer>

      {editOpen && ready && (
        <>
          <div className="fixed inset-0 top-14 z-30 bg-black/40" onClick={() => setEditOpen(false)} />
          <aside className="scroll-thin fixed bottom-0 left-0 top-14 z-40 w-[min(420px,92vw)] overflow-y-auto border-r border-ink-700 bg-ink-900 shadow-2xl" aria-label="Model editor" data-testid="model-editor">
            <div className="flex items-center justify-between border-b border-ink-700 px-3 py-2">
              <div className="text-[11px] font-semibold tracking-[0.2em] text-ink-400 uppercase">Edit model</div>
              <button className="btn btn-sm" onClick={() => setEditOpen(false)}>Done</button>
            </div>
            <div className="px-3 py-2 text-[11.5px] text-ink-500">Changes here go straight to the solver model. Editing a value in the parameter review rebuilds the model from the review.</div>
            <InputPanel />
          </aside>
        </>
      )}
      {help && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => setHelp(false)}>
          <div className="panel w-[min(420px,92vw)] p-5" role="dialog" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 font-semibold">Keyboard shortcuts</div>
            {[['Ctrl + Enter', 'Read the problem / run the solver'], ['Ctrl + S', 'Save project'], ['E', 'Edit model'], ['Shift + T', 'Toggle theme'], ['?', 'This help'], ['Esc', 'Close panels']].map(([k, d]) => (
              <div key={k} className="flex justify-between border-b border-ink-800 py-1.5 text-[13px]"><span className="num text-ink-100">{k}</span><span className="text-ink-400">{d}</span></div>
            ))}
          </div>
        </div>
      )}
      {toast && <div className="fixed bottom-16 left-1/2 z-50 -translate-x-1/2 rounded-sm border border-ink-600 bg-ink-900 px-4 py-2 text-[13px] shadow-2xl" role="status" data-testid="toast">{toast}</div>}
    </div>
  );
}
