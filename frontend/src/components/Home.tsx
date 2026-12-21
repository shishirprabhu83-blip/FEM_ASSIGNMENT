import gsap from 'gsap';
import { useEffect, useRef, type JSX } from 'react';
import { OFFLINE_FIX, SOLVER_MODE } from '../api/client';
import type { ModuleKind } from '../api/types';
import { prefersReducedMotion } from '../lib/anim';
import { MODULES, MODULE_ORDER } from '../modules';
import { useStudio } from '../store/studio';
import { StatusPill } from './StatusPill';

const ACC = '#7c9cff';
const STEEL = '#b9c1cc';

/** Calls draw(t) with t looping 0 → 1 → 0; draws one static frame under reduced motion. */
function useLoop(draw: (t: number) => void, period = 1.6) {
  const fn = useRef(draw);
  fn.current = draw;
  useEffect(() => {
    if (prefersReducedMotion()) {
      fn.current(0.7);
      return;
    }
    const o = { t: 0 };
    const tw = gsap.to(o, { t: 1, duration: period, ease: 'sine.inOut', repeat: -1, yoyo: true, onUpdate: () => fn.current(o.t) });
    fn.current(0);
    return () => {
      tw.kill();
    };
  }, [period]);
}

function AxialAnim() {
  const bar1 = useRef<SVGRectElement>(null), bar2 = useRef<SVGRectElement>(null), arrow = useRef<SVGGElement>(null);
  useLoop((t) => {
    const s1 = 70 * (1 + 0.06 * t), s2 = 70 * (1 + 0.12 * t);
    bar1.current?.setAttribute('width', String(s1));
    bar2.current?.setAttribute('x', String(40 + s1));
    bar2.current?.setAttribute('width', String(s2));
    arrow.current?.setAttribute('transform', `translate(${40 + s1 + s2} 0)`);
  });
  return (
    <svg viewBox="0 0 260 110" className="h-full w-full">
      <rect x={30} y={20} width={10} height={70} fill={STEEL} />
      {[0, 1, 2, 3, 4, 5].map((i) => <line key={i} x1={30} y1={24 + i * 12} x2={20} y2={34 + i * 12} stroke={STEEL} strokeWidth={1.5} />)}
      <rect ref={bar1} x={40} y={40} width={70} height={30} rx={2} fill="#5b6472" stroke={STEEL} />
      <rect ref={bar2} x={110} y={47} width={70} height={16} rx={2} fill="#5b6472" stroke={STEEL} />
      <g ref={arrow}>
        <line x1={2} y1={55} x2={40} y2={55} stroke={ACC} strokeWidth={3} />
        <path d="M40 48 L52 55 L40 62 Z" fill={ACC} />
        <text x={22} y={44} fill={ACC} fontSize={12} fontFamily="JetBrains Mono">P</text>
      </g>
    </svg>
  );
}

function BeamAnim() {
  const beam = useRef<SVGPathElement>(null), loads = useRef<SVGGElement>(null);
  useLoop((t) => {
    const d = 16 * t;
    beam.current?.setAttribute('d', `M30 55 Q130 ${55 + 2 * d} 230 55`);
    loads.current?.setAttribute('transform', `translate(0 ${d * 0.9})`);
  });
  return (
    <svg viewBox="0 0 260 110" className="h-full w-full">
      <g ref={loads}>
        <line x1={30} y1={18} x2={230} y2={18} stroke={ACC} strokeWidth={2} />
        {Array.from({ length: 9 }, (_, i) => 30 + i * 25).map((x) => (
          <g key={x}><line x1={x} y1={18} x2={x} y2={40} stroke={ACC} strokeWidth={2} /><path d={`M${x - 4} 38 L${x} 46 L${x + 4} 38 Z`} fill={ACC} /></g>
        ))}
      </g>
      <path ref={beam} d="M30 55 Q130 55 230 55" stroke="#c4cad2" strokeWidth={9} fill="none" strokeLinecap="round" />
      <path d="M30 62 L20 80 L40 80 Z" fill={STEEL} />
      <path d="M230 62 L220 76 L240 76 Z" fill={STEEL} />
      <circle cx={224} cy={80} r={3.5} fill={STEEL} /><circle cx={236} cy={80} r={3.5} fill={STEEL} />
      <line x1={12} y1={84} x2={48} y2={84} stroke={STEEL} strokeWidth={2} /><line x1={212} y1={85} x2={248} y2={85} stroke={STEEL} strokeWidth={2} />
    </svg>
  );
}

function TrussAnim() {
  const lines = useRef<SVGGElement>(null), arrow = useRef<SVGGElement>(null);
  const base: [number, number][] = [[30, 85], [100, 85], [170, 85], [240, 85], [65, 30], [135, 30], [205, 30]];
  const mem = [[0, 1], [1, 2], [2, 3], [4, 5], [5, 6], [0, 4], [4, 1], [1, 5], [5, 2], [2, 6], [6, 3]];
  useLoop((t) => {
    const p = base.map(([x, y], i) => {
      const s = Math.sin((Math.PI * (x - 30)) / 210);
      return [x + (i < 4 ? 1 : -1) * 2 * t * s, y + 14 * t * s] as [number, number];
    });
    const g = lines.current;
    if (g) Array.from(g.children).forEach((el, k) => {
      if (k < mem.length) {
        const [a, b] = mem[k];
        el.setAttribute('x1', String(p[a][0])); el.setAttribute('y1', String(p[a][1]));
        el.setAttribute('x2', String(p[b][0])); el.setAttribute('y2', String(p[b][1]));
      } else {
        const i = k - mem.length;
        el.setAttribute('cx', String(p[i][0])); el.setAttribute('cy', String(p[i][1]));
      }
    });
    arrow.current?.setAttribute('transform', `translate(0 ${14 * t})`);
  });
  return (
    <svg viewBox="0 0 270 110" className="h-full w-full">
      <g ref={lines}>
        {mem.map(([a, b], k) => <line key={k} x1={base[a][0]} y1={base[a][1]} x2={base[b][0]} y2={base[b][1]} stroke="#c4cad2" strokeWidth={3} strokeLinecap="round" />)}
        {base.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={4} fill="#e6e9ed" />)}
      </g>
      <g ref={arrow}>
        <line x1={135} y1={2} x2={135} y2={20} stroke={ACC} strokeWidth={3} /><path d="M129 18 L135 27 L141 18 Z" fill={ACC} />
      </g>
      <path d="M30 89 L22 102 L38 102 Z" fill={STEEL} />
      <path d="M240 89 L232 100 L248 100 Z" fill={STEEL} />
    </svg>
  );
}

const ANIMS: Record<ModuleKind, () => JSX.Element> = { axial: AxialAnim, beam: BeamAnim, truss: TrussAnim };
const FEATURES: Record<ModuleKind, string[]> = {
  axial: ['Stepped & tapered bars', 'Self-weight, thermal, distributed', 'Gap to a rigid wall'],
  beam: ['Point, moment, UDL, UVL', 'Springs, settlement, overhangs', 'SFD · BMD · slope · deflection'],
  truss: ['Click to add nodes, drag members', 'Inclined rollers, temperature', 'Tension / compression map'],
};

export function Home({ onOpen }: { onOpen: (k: ModuleKind, rect: DOMRect) => void }) {
  const online = useStudio((s) => s.online);
  return (
    <div className="bg-grid flex min-h-full flex-col" data-testid="home">
      <header className="flex items-center justify-between px-8 py-5">
        <div className="flex items-center gap-3">
          <svg viewBox="0 0 32 32" className="h-8 w-8"><path d="M4 26 16 6l12 20z M10 26 16 16l6 10" fill="none" stroke={ACC} strokeWidth={2.4} strokeLinejoin="round" /></svg>
          <div>
            <div className="text-lg font-semibold tracking-tight">FEM Studio</div>
            <div className="text-xs text-ink-400">Finite element analysis with every step shown</div>
          </div>
        </div>
        <StatusPill online={online} />
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-8 pb-16">
        <h1 className="mb-2 text-4xl font-semibold tracking-tight">Choose a structure</h1>
        <p className="mb-8 max-w-2xl text-ink-300">Build the model, watch it assemble and deform, then read the full hand-calculation from given data to equilibrium check.</p>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          {MODULE_ORDER.map((k) => {
            const A = ANIMS[k];
            return (
              <button key={k} className="panel group flex flex-col overflow-hidden rounded-2xl text-left transition hover:-translate-y-1 hover:border-accent/70 hover:shadow-[0_10px_40px_-10px_rgba(124,156,255,0.35)] focus-visible:outline-2 focus-visible:outline-accent"
                onClick={(e) => onOpen(k, e.currentTarget.getBoundingClientRect())} data-testid={`card-${k}`}>
                <div className="h-44 border-b border-ink-700 bg-ink-950/60 p-4"><A /></div>
                <div className="flex flex-1 flex-col p-5">
                  <div className="text-xl font-semibold">{MODULES[k].title}</div>
                  <div className="mb-3 text-sm text-ink-300">{MODULES[k].tagline}</div>
                  <ul className="mb-4 space-y-1 text-[13px] text-ink-400">
                    {FEATURES[k].map((f) => <li key={f}>· {f}</li>)}
                  </ul>
                  <span className="mt-auto text-sm font-medium text-accent">Open workspace →</span>
                </div>
              </button>
            );
          })}
        </div>
        {online === false && (
          <div className="mt-8 rounded-lg border border-danger/40 bg-danger/10 p-4 text-sm" role="alert">
            <div className="font-semibold text-danger">{SOLVER_MODE === 'browser' ? 'The solver could not be loaded.' : 'The solver backend is offline.'}</div>
            <div className="mt-1 text-ink-300">You can still build models. {SOLVER_MODE === 'browser' ? OFFLINE_FIX : 'To solve, start it in another terminal:'}</div>
            {SOLVER_MODE === 'server' && <code className="num mt-2 block text-xs text-ink-100">cd fem_studio &amp;&amp; .venv\Scripts\python -m uvicorn app.main:app --port 8000</code>}
          </div>
        )}
      </main>
    </div>
  );
}
