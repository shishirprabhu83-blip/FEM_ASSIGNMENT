import katex from 'katex';
import { openSimulation } from '../sim/open';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { OFFLINE_FIX, SOLVER_MODE } from '../api/client';
import type { ModuleKind } from '../api/types';
import { CreditsFooter, ThemeToggle, UniversityLogo, Wordmark } from '../components/Brand';
import { StatusPill } from '../components/StatusPill';
import { projectInfo } from '../config/projectInfo';
import { MODULES, MODULE_ORDER } from '../modules';
import { useStudio } from '../store/studio';
import { PREVIEWS } from './ModulePreviews';
import { TeamCredits } from './TeamCredits';

const HeroScene = lazy(() => import('./HeroScene'));

/* ------------------------------------------------------------ helpers */
/** Adds .in to every .reveal child once it scrolls into view. */
function useReveal(root: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const els = root.current?.querySelectorAll('.reveal') ?? [];
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add('in'), io.unobserve(e.target))), { threshold: 0.15 });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [root]);
}

function Tex({ tex }: { tex: string }) {
  const html = useMemo(() => katex.renderToString(tex, { displayMode: true, throwOnError: false }), [tex]);
  return <div className="overflow-x-auto text-ink-100" dangerouslySetInnerHTML={{ __html: html }} />;
}

function SectionHead({ index, kicker, title, children }: { index: string; kicker: string; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="reveal mb-12 grid gap-4 md:grid-cols-[180px_1fr]">
      <div className="num pt-2 text-xs tracking-[0.3em] text-ink-400">{index} / {kicker.toUpperCase()}</div>
      <div>
        <h2 className="text-[clamp(28px,3.6vw,46px)] leading-[1.05] font-semibold tracking-tight">{title}</h2>
        {children && <p className="mt-4 max-w-2xl text-[15px] leading-7 text-ink-300">{children}</p>}
      </div>
    </div>
  );
}

const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

/* ------------------------------------------------------------ nav */
const NAV: [string, string][] = [['Simulation', 'simulation'], ['Structures', 'structures'], ['Methodology', 'methodology'], ['Team', '#/team'], ['About', 'about']];

function Nav({ onReplayIntro }: { onReplayIntro: () => void }) {
  const online = useStudio((s) => s.online);
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  const go = (t: string) => {
    setOpen(false);
    if (t.startsWith('#/')) window.location.hash = t.slice(1);
    else scrollTo(t);
  };
  return (
    <header className={`fixed inset-x-0 top-0 z-50 transition-[background,border-color,backdrop-filter] duration-300 ${scrolled ? 'border-b border-ink-700 bg-ink-950/80 backdrop-blur-md' : 'border-b border-transparent'}`}>
      <div className="mx-auto flex h-16 max-w-[1400px] items-center gap-6 px-6">
        <button onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="Top"><Wordmark /></button>
        <nav className="ml-6 hidden items-center gap-1 lg:flex" aria-label="Main">
          {NAV.map(([l, t]) => (
            <button key={l} onClick={() => go(t)} className="group relative px-3 py-2 text-[13px] text-ink-300 transition-colors hover:text-ink-100" data-testid={`nav-${l.toLowerCase()}`}>
              {l}
              <span className="absolute inset-x-3 bottom-1 h-px origin-left scale-x-0 bg-accent transition-transform duration-300 group-hover:scale-x-100" />
            </button>
          ))}
        </nav>
        <div className="flex-1" />
        <div className="hidden md:block"><StatusPill online={online} /></div>
        <button className="btn btn-sm btn-accent hidden sm:inline-flex" onClick={openSimulation} data-testid="nav-ai-sim">AI Simulation ↗</button>
        <button className="btn btn-sm hidden sm:inline-flex" onClick={onReplayIntro} title="Replay the opening sequence">↺ Intro</button>
        <ThemeToggle small />
        <button className="btn btn-sm lg:hidden" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Menu">☰</button>
      </div>
      {open && (
        <div className="border-t border-ink-700 bg-ink-950/95 px-6 py-3 backdrop-blur lg:hidden">
          {NAV.map(([l, t]) => <button key={l} onClick={() => go(t)} className="block w-full py-2 text-left text-ink-200">{l}</button>)}
        </div>
      )}
    </header>
  );
}

/* ------------------------------------------------------------ hero */
function Hero() {
  return (
    <section className="relative flex min-h-[100svh] items-center overflow-hidden pt-16" id="top">
      <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse 60% 50% at 70% 45%, var(--color-accent-soft), transparent 70%)' }} />
      <div className="relative mx-auto grid w-full max-w-[1400px] items-center gap-6 px-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="z-10 py-10">
          <div className="hero-in mb-6 flex items-center gap-3 text-[11px] tracking-[0.35em] text-cyan uppercase" style={{ animationDelay: '0.05s' }}>
            <span className="h-px w-10 bg-cyan" /> Finite element analysis
          </div>
          <h1 className="hero-in text-[clamp(40px,5.6vw,84px)] leading-[0.98] font-semibold tracking-[-0.02em] uppercase" style={{ animationDelay: '0.15s' }}>
            Understand<br />every structural<br /><span className="bg-gradient-to-r from-accent to-cyan bg-clip-text text-transparent">response.</span>
          </h1>
          <p className="hero-in mt-7 max-w-lg text-[16px] leading-7 text-ink-300" style={{ animationDelay: '0.3s' }}>
            An interactive finite element analysis platform that transforms structural mechanics into visual, step-by-step engineering insights.
          </p>
          <div className="hero-in mt-9 flex flex-wrap gap-3" style={{ animationDelay: '0.45s' }}>
            <button className="btn btn-accent h-11 px-6 text-[14px] font-semibold tracking-[0.12em]" onClick={openSimulation} data-testid="start-simulation" title="Describe a problem in plain English; opens in a new tab">START SIMULATION ↗</button>
            <button className="btn h-11 px-6 text-[14px]" onClick={() => scrollTo('structures')} data-testid="hero-start">Choose a module →</button>
            <button className="btn h-11 px-6 text-[14px]" onClick={() => scrollTo('simulation')}>How it solves</button>
          </div>
          <p className="hero-in mt-3 text-[12px] text-ink-400" style={{ animationDelay: '0.5s' }}>START SIMULATION: describe a beam, bar or truss problem in words; it is read, checked with you, then solved by the FEM solver.</p>
          <div className="hero-in mt-12 flex items-center gap-4" style={{ animationDelay: '0.6s' }}>
            <UniversityLogo className="h-10" />
            <span className="text-[11px] leading-4 tracking-[0.2em] text-ink-400 uppercase">A project by<br />students of</span>
          </div>
        </div>
        <div className="relative h-[46vh] min-h-[320px] lg:h-[72vh]">
          <Suspense fallback={<div className="flex h-full items-center justify-center text-ink-500">Loading model…</div>}>
            <HeroScene />
          </Suspense>
          <div className="pointer-events-none absolute bottom-2 right-2 rounded-sm border border-ink-700 bg-ink-950/70 px-3 py-2 text-[11px] leading-5 text-ink-400 backdrop-blur">
            <div className="num text-ink-200">PRATT TRUSS · 24 NODES · 2D PLANES ×2</div>
            <div>Illustrative model. Deflection exaggerated, not a solved result.</div>
          </div>
        </div>
      </div>
      <button onClick={() => scrollTo('structures')} className="absolute bottom-6 left-1/2 -translate-x-1/2 text-[10px] tracking-[0.4em] text-ink-400 uppercase hover:text-ink-200" aria-label="Scroll to modules">
        Scroll<span className="mx-auto mt-2 block h-8 w-px animate-pulse bg-gradient-to-b from-accent to-transparent" />
      </button>
    </section>
  );
}

/* ------------------------------------------------------------ modules */
const FEATURES: Record<ModuleKind, string[]> = {
  axial: ['Stepped & tapered bars', 'Self-weight, thermal, distributed loads', 'Gap closure against a rigid wall', 'Stress, strain, reactions per element'],
  beam: ['Point loads, moments, UDL, UVL', 'Springs, settlement, overhangs', 'SFD · BMD · slope · deflection', 'Exact in-span recovery'],
  truss: ['Click to add nodes, drag to add members', 'Pinned, roller and inclined supports', 'Temperature loads', 'Tension / compression member map'],
};
const NUMBER: Record<ModuleKind, string> = { axial: '01', beam: '02', truss: '03' };

function ModuleRow({ k, onOpen }: { k: ModuleKind; onOpen: (k: ModuleKind, r: DOMRect) => void }) {
  const [hover, setHover] = useState(false);
  const P = PREVIEWS[k];
  return (
    <button
      className="reveal group relative grid w-full grid-cols-1 items-stretch border-t border-ink-700 text-left transition-colors duration-300 hover:bg-ink-900/70 focus-visible:outline-2 focus-visible:outline-accent md:grid-cols-[110px_1fr_minmax(0,420px)]"
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onFocus={() => setHover(true)} onBlur={() => setHover(false)}
      onClick={(e) => onOpen(k, e.currentTarget.getBoundingClientRect())} data-testid={`card-${k}`}
    >
      <span className="absolute left-0 top-0 h-px w-full origin-left scale-x-0 bg-gradient-to-r from-accent to-cyan transition-transform duration-500 group-hover:scale-x-100" />
      <div className="num px-6 pt-8 text-[13px] text-ink-400 md:pt-10">{NUMBER[k]}</div>
      <div className="px-6 py-8 md:py-10">
        <div className="text-[clamp(24px,2.8vw,38px)] font-semibold tracking-tight uppercase transition-colors group-hover:text-accent">{MODULES[k].title} analysis</div>
        <div className="mt-2 max-w-xl text-ink-300">{MODULES[k].tagline}</div>
        <ul className="mt-5 grid max-w-xl grid-cols-1 gap-x-6 gap-y-1.5 text-[13px] text-ink-400 sm:grid-cols-2">
          {FEATURES[k].map((f) => <li key={f} className="flex gap-2"><span className="text-accent">—</span>{f}</li>)}
        </ul>
        <span className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-accent">
          Open workspace <span className="transition-transform duration-300 group-hover:translate-x-1.5">→</span>
        </span>
      </div>
      <div className="relative m-4 h-48 overflow-hidden rounded-sm border border-ink-700 bg-ink-950/70 p-4 transition-[border-color,box-shadow] duration-500 group-hover:border-accent/60 group-hover:shadow-[0_0_40px_-12px_var(--color-accent)] md:h-auto">
        <div className="pointer-events-none absolute inset-0 bg-grid opacity-60" />
        <div className="relative h-full"><P active={hover} /></div>
        <span className={`num absolute right-3 top-2 text-[10px] tracking-widest uppercase transition-colors ${hover ? 'text-cyan' : 'text-ink-500'}`}>{hover ? '● loaded' : 'preview'}</span>
      </div>
    </button>
  );
}

function Structures({ onOpen }: { onOpen: (k: ModuleKind, r: DOMRect) => void }) {
  const online = useStudio((s) => s.online);
  return (
    <section id="structures" className="mx-auto max-w-[1400px] scroll-mt-16 px-6 py-28">
      <SectionHead index="02" kicker="Structures" title={<>Three analysis modules.<br /><span className="text-ink-400">One solver you can read.</span></>}>
        Each workspace builds the model as you type, assembles and solves it with the same Python finite element code, and shows every intermediate quantity.
      </SectionHead>
      <div className="border-b border-ink-700">
        {MODULE_ORDER.map((k) => <ModuleRow key={k} k={k} onOpen={onOpen} />)}
      </div>
      {online === false && (
        <div className="mt-8 rounded-sm border border-danger/40 bg-danger/10 p-4 text-sm" role="alert">
          <div className="font-semibold text-danger">{SOLVER_MODE === 'browser' ? 'The solver could not be loaded.' : 'The solver backend is offline.'}</div>
          <div className="mt-1 text-ink-300">You can still build models. {SOLVER_MODE === 'browser' ? OFFLINE_FIX : 'To solve, start it in another terminal:'}</div>
          {SOLVER_MODE === 'server' && <code className="num mt-2 block text-xs text-ink-100">cd fem_studio &amp;&amp; .venv\Scripts\python -m uvicorn app.main:app --port 8000</code>}
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------ simulation pipeline */
const PIPE: { t: string; d: string; art: ReactNode }[] = [
  { t: 'Input definition', d: 'Geometry, material, supports and loads are entered in consistent units and validated cell by cell.', art: (
    <g>{[0, 1, 2, 3].map((i) => <g key={i}><rect x={14} y={14 + i * 18} width={40} height={10} rx={1} className="fill-ink-600 p-draw" /><rect x={60} y={14 + i * 18} width={76} height={10} rx={1} className="fill-none stroke-accent p-draw" style={{ transitionDelay: `${i * 80}ms` }} /></g>)}</g>) },
  { t: 'Discretization', d: 'The structure is split into finite elements joined at nodes. Each node carries the unknown displacements.', art: (
    <g><line x1={14} y1={46} x2={136} y2={46} className="stroke-ink-300" strokeWidth={6} />{[14, 44, 75, 105, 136].map((x, i) => <circle key={x} cx={x} cy={46} r={5} className="fill-accent p-pop" style={{ transitionDelay: `${i * 90}ms` }} />)}{[29, 60, 90, 121].map((x, i) => <text key={x} x={x - 3} y={34} className="num fill-cyan text-[9px] p-pop" style={{ transitionDelay: `${300 + i * 90}ms` }}>{i + 1}</text>)}</g>) },
  { t: 'Element formulation', d: 'Each element gets its stiffness matrix from its length, area or inertia and modulus.', art: (
    <g><text x={14} y={30} className="num fill-ink-200 text-[11px]">k = AE/L</text><g className="p-pop"><path d="M60 40 v40 M140 40 v40" className="stroke-ink-300" fill="none" /><text x={70} y={56} className="num fill-cyan text-[11px]"> 1  −1</text><text x={70} y={74} className="num fill-cyan text-[11px]">−1   1</text></g></g>) },
  { t: 'Global assembly', d: 'Element matrices are scattered into the global stiffness matrix by their degree-of-freedom map.', art: (
    <g>{Array.from({ length: 25 }, (_, i) => { const r = Math.floor(i / 5), c = i % 5; const hit = Math.abs(r - c) <= 1; return <rect key={i} x={40 + c * 14} y={12 + r * 14} width={12} height={12} className={`p-pop ${hit ? 'fill-accent' : 'fill-ink-700'}`} style={{ transitionDelay: `${(r + c) * 50}ms`, opacity: hit ? 0.35 + 0.65 * (r === c ? 1 : 0.5) : 1 }} />; })}</g>) },
  { t: 'Boundary conditions', d: 'Restrained degrees of freedom are removed by elimination (or penalty), leaving a solvable reduced system.', art: (
    <g>{Array.from({ length: 25 }, (_, i) => { const r = Math.floor(i / 5), c = i % 5; return <rect key={i} x={40 + c * 14} y={12 + r * 14} width={12} height={12} className={r === 0 || c === 0 ? 'fill-ink-700' : 'fill-accent/50'} />; })}<line x1={36} y1={18} x2={114} y2={18} className="stroke-danger p-draw" strokeWidth={2} /><line x1={46} y1={8} x2={46} y2={86} className="stroke-danger p-draw" strokeWidth={2} /></g>) },
  { t: 'Equation solution', d: 'The reduced system [K]{u} = {F} is solved for nodal displacements; reactions follow from the full system.', art: (
    <g><text x={16} y={52} className="num fill-ink-100 text-[13px]">[K]{'{'}u{'}'} = {'{'}F{'}'}</text><path d="M16 64 h120" className="stroke-cyan p-draw" strokeWidth={1.5} /><text x={16} y={82} className="num fill-cyan text-[11px] p-pop">u = K⁻¹F</text></g>) },
  { t: 'Result interpretation', d: 'Strains, stresses, internal forces and diagrams are recovered element by element and checked for equilibrium.', art: (
    <g><defs><linearGradient id="pg" x1="0" x2="1"><stop offset="0" stopColor="#2f6bff" /><stop offset=".35" stopColor="#22d3ee" /><stop offset=".65" stopColor="#facc15" /><stop offset="1" stopColor="#ef4444" /></linearGradient></defs><rect x={14} y={38} width={122} height={16} fill="url(#pg)" className="p-wipe" /><text x={14} y={74} className="num fill-ink-300 text-[9px]">σ_min</text><text x={112} y={74} className="num fill-ink-300 text-[9px]">σ_max</text><text x={14} y={28} className="num fill-ok text-[9px] p-pop">ΣF = 0 ✓</text></g>) },
];

function Simulation() {
  return (
    <section id="simulation" className="relative scroll-mt-16 border-y border-ink-700 bg-ink-900/60 py-28">
      <div className="mx-auto max-w-[1400px] px-6">
        <SectionHead index="01" kicker="Simulation" title={<>From input to answer,<br /><span className="text-ink-400">in seven visible steps.</span></>}>
          Every solve in the workspace plays this sequence on the real model: elements split and number, their matrices fly into the global [K], restrained rows strike out, loads drop and the structure deforms.
        </SectionHead>
        <ol className="grid grid-cols-1 gap-px overflow-hidden border border-ink-700 bg-ink-700 sm:grid-cols-2 lg:grid-cols-4">
          {PIPE.map((p, i) => (
            <li key={p.t} className="reveal pipe group bg-ink-950 p-6 transition-colors hover:bg-ink-900" style={{ transitionDelay: `${i * 70}ms` }}>
              <div className="flex items-baseline justify-between">
                <span className="num text-xs text-accent">{String(i + 1).padStart(2, '0')}</span>
                <span className="h-px flex-1 translate-y-[-3px] bg-ink-700 mx-3" />
              </div>
              <svg viewBox="0 0 150 96" className="my-4 h-28 w-full">{p.art}</svg>
              <div className="font-semibold">{p.t}</div>
              <p className="mt-1.5 text-[13px] leading-6 text-ink-400">{p.d}</p>
            </li>
          ))}
          <li className="reveal flex flex-col justify-between bg-gradient-to-br from-accent/20 to-cyan/10 p-6">
            <div className="text-sm text-ink-200">All seven appear in the workspace’s step-by-step solution, with the solver’s own numbers substituted in.</div>
            <div className="mt-6 flex flex-wrap gap-2">
              <button className="btn btn-accent" onClick={openSimulation}>Start simulation ↗</button>
              <button className="btn" onClick={() => scrollTo('structures')}>Choose a structure →</button>
            </div>
          </li>
        </ol>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ methodology */
const METHODS: { k: ModuleKind; title: string; tex: string; note: string }[] = [
  { k: 'axial', title: 'Axial bar element', tex: String.raw`[k]^{(e)} = \frac{A_e E_e}{L_e}\begin{bmatrix}1 & -1\\ -1 & 1\end{bmatrix},\qquad \sigma_e = E_e\,\frac{u_j-u_i}{L_e}`, note: 'Two degrees of freedom per element. Tapered bars use an equivalent area; thermal and self-weight loads become equivalent nodal forces.' },
  { k: 'beam', title: 'Euler–Bernoulli beam element', tex: String.raw`[k]^{(e)} = \frac{EI}{L^3}\begin{bmatrix}12 & 6L & -12 & 6L\\ 6L & 4L^2 & -6L & 2L^2\\ -12 & -6L & 12 & -6L\\ 6L & 2L^2 & -6L & 4L^2\end{bmatrix}`, note: 'Deflection and slope at each node with Hermite cubic shape functions. Distributed loads use consistent nodal loads, and in-span values are recovered exactly.' },
  { k: 'truss', title: '2D truss element', tex: String.raw`[k]^{(e)} = \frac{AE}{L}\begin{bmatrix}c^2 & cs & -c^2 & -cs\\ cs & s^2 & -cs & -s^2\\ -c^2 & -cs & c^2 & cs\\ -cs & -s^2 & cs & s^2\end{bmatrix},\quad c=\cos\theta,\ s=\sin\theta`, note: 'Member forces come from axial elongation along the member direction. Positive values are tension and negative values are compression.' },
];

function Methodology() {
  return (
    <section id="methodology" className="mx-auto max-w-[1400px] scroll-mt-16 px-6 py-28">
      <SectionHead index="03" kicker="Methodology" title={<>The direct stiffness method,<br /><span className="text-ink-400">written out in full.</span></>}>
        All three modules assemble <span className="num text-ink-200">[K]{'{'}u{'}'} = {'{'}F{'}'}</span> from the element matrices below. The workspace shows them with your numbers substituted, then checks force and moment equilibrium.
      </SectionHead>
      <div className="grid grid-cols-1 gap-px border border-ink-700 bg-ink-700 lg:grid-cols-3">
        {METHODS.map((m, i) => (
          <div key={m.k} className="reveal flex flex-col bg-ink-950 p-7" style={{ transitionDelay: `${i * 100}ms` }}>
            <div className="num text-xs text-accent">{String(i + 1).padStart(2, '0')} · {MODULES[m.k].title.toUpperCase()}</div>
            <div className="mt-2 text-lg font-semibold">{m.title}</div>
            <div className="my-5 text-[0.82em]"><Tex tex={m.tex} /></div>
            <p className="mt-auto text-[13px] leading-6 text-ink-400">{m.note}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ about */
function About() {
  const p = projectInfo;
  return (
    <section id="about" className="mx-auto max-w-[1400px] scroll-mt-16 px-6 py-28">
      <SectionHead index="05" kicker="About" title={<>About the project</>} />
      <div className="reveal grid gap-10 md:grid-cols-[180px_1fr]">
        <div />
        <div className="grid gap-10 lg:grid-cols-2">
          <div className="space-y-4 text-[15px] leading-7 text-ink-300">
            <p>{p.title} is a finite element teaching and analysis tool for axial bars, beams and plane trusses. It aims to make the solver transparent: every displayed number comes from the real computation, and every step from given data to equilibrium check can be read, copied and exported.</p>
            <p>The solver is written in Python with NumPy. On this site it runs inside your browser through Pyodide, so no data leaves your machine. Results can be exported as a PDF report.</p>
          </div>
          <div>
          <div className="mb-6"><UniversityLogo className="h-14" /></div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-8 gap-y-3 text-sm">
            <dt className="text-ink-400">University</dt><dd className="text-ink-100">{p.university}</dd>
            <dt className="text-ink-400">Department</dt><dd className="text-ink-100">{p.department}</dd>
            <dt className="text-ink-400">Team</dt><dd className="text-ink-100">{p.team.map((m) => <div key={m.rollNo}>{m.name} <span className="num text-ink-400">· Roll No. {m.rollNo}</span></div>)}</dd>
            <dt className="text-ink-400">Guide</dt><dd className="text-ink-100">{p.guide.name}<div className="text-ink-400">{p.guide.designation}, {p.guide.department}</div></dd>
          </dl>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ page */
export function Landing({ onOpen, onReplayIntro }: { onOpen: (k: ModuleKind, rect: DOMRect) => void; onReplayIntro: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  useReveal(root);
  return (
    <div ref={root} className="bg-grid min-h-full" data-testid="home">
      <Nav onReplayIntro={onReplayIntro} />
      <Hero />
      <Simulation />
      <Structures onOpen={onOpen} />
      <Methodology />
      <section id="team" className="scroll-mt-16 border-y border-ink-700 bg-ink-950">
        <TeamCredits />
        <div className="pb-16 text-center">
          <a href="#/team" className="btn">Open the Team page →</a>
        </div>
      </section>
      <About />
      <CreditsFooter />
    </div>
  );
}
