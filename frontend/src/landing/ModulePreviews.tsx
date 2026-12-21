import gsap from 'gsap';
import { useEffect, useRef, type JSX } from 'react';
import type { ModuleKind } from '../api/types';
import { prefersReducedMotion } from '../lib/anim';

/**
 * Module previews. At rest each shows its loaded structure; on hover (active)
 * the load is applied, the structure deflects and technical labels appear.
 */
function useLoop(active: boolean, draw: (t: number) => void, period = 1.4) {
  const fn = useRef(draw);
  fn.current = draw;
  const st = useRef({ t: 0 });
  const tw = useRef<gsap.core.Tween | null>(null);
  useEffect(() => {
    fn.current(0);
    return () => {
      tw.current?.kill();
    };
  }, []);
  useEffect(() => {
    tw.current?.kill();
    const o = st.current;
    if (prefersReducedMotion()) {
      o.t = active ? 0.8 : 0;
      fn.current(o.t);
      return;
    }
    tw.current = active
      ? gsap.to(o, { t: 1, duration: period, ease: 'sine.inOut', repeat: -1, yoyo: true, onUpdate: () => fn.current(o.t) })
      : gsap.to(o, { t: 0, duration: 0.5, ease: 'power2.out', onUpdate: () => fn.current(o.t) });
  }, [active, period]);
}

const lbl = (active: boolean) => `num fill-cyan text-[9px] transition-opacity duration-300 ${active ? 'opacity-100' : 'opacity-0'}`;

function AxialPreview({ active }: { active: boolean }) {
  const bar1 = useRef<SVGRectElement>(null), bar2 = useRef<SVGRectElement>(null), arrow = useRef<SVGGElement>(null), dim = useRef<SVGTextElement>(null);
  useLoop(active, (t) => {
    const s1 = 70 * (1 + 0.06 * t), s2 = 70 * (1 + 0.12 * t);
    bar1.current?.setAttribute('width', String(s1));
    bar2.current?.setAttribute('x', String(40 + s1));
    bar2.current?.setAttribute('width', String(s2));
    arrow.current?.setAttribute('transform', `translate(${40 + s1 + s2} 0)`);
    if (dim.current) dim.current.textContent = `δ = ${(t * 0.42).toFixed(2)} mm`;
  });
  return (
    <svg viewBox="0 0 260 110" className="h-full w-full">
      <rect x={30} y={20} width={10} height={70} className="fill-ink-300" />
      {[0, 1, 2, 3, 4, 5].map((i) => <line key={i} x1={30} y1={24 + i * 12} x2={20} y2={34 + i * 12} className="stroke-ink-300" strokeWidth={1.5} />)}
      <rect ref={bar1} x={40} y={40} width={70} height={30} rx={2} className={`stroke-ink-300 transition-colors duration-300 ${active ? 'fill-accent/40' : 'fill-ink-600'}`} />
      <rect ref={bar2} x={110} y={47} width={70} height={16} rx={2} className={`stroke-ink-300 transition-colors duration-300 ${active ? 'fill-accent/70' : 'fill-ink-600'}`} />
      <g ref={arrow}>
        <line x1={2} y1={55} x2={40} y2={55} className="stroke-accent" strokeWidth={3} />
        <path d="M40 48 L52 55 L40 62 Z" className="fill-accent" />
        <text x={18} y={44} className="num fill-accent text-[12px]">P</text>
      </g>
      <text x={60} y={84} className={lbl(active)}>A₁ · E₁</text>
      <text x={128} y={84} className={lbl(active)}>A₂ · E₂</text>
      <text ref={dim} x={150} y={20} className={lbl(active)}>δ</text>
      <text x={44} y={20} className={lbl(active)}>R = −P</text>
    </svg>
  );
}

function BeamPreview({ active }: { active: boolean }) {
  const beam = useRef<SVGPathElement>(null), loads = useRef<SVGGElement>(null), bmd = useRef<SVGPathElement>(null);
  useLoop(active, (t) => {
    const d = 16 * t;
    beam.current?.setAttribute('d', `M30 55 Q130 ${55 + 2 * d} 230 55`);
    loads.current?.setAttribute('transform', `translate(0 ${d * 0.9})`);
    bmd.current?.setAttribute('d', `M30 98 Q130 ${98 - 26 * t} 230 98`);
  });
  return (
    <svg viewBox="0 0 260 110" className="h-full w-full">
      <g ref={loads}>
        <line x1={30} y1={18} x2={230} y2={18} className="stroke-accent" strokeWidth={2} />
        {Array.from({ length: 9 }, (_, i) => 30 + i * 25).map((x) => (
          <g key={x}><line x1={x} y1={18} x2={x} y2={40} className="stroke-accent" strokeWidth={2} /><path d={`M${x - 4} 38 L${x} 46 L${x + 4} 38 Z`} className="fill-accent" /></g>
        ))}
        <text x={236} y={22} className="num fill-accent text-[10px]">w</text>
      </g>
      <path ref={bmd} d="M30 98 Q130 98 230 98" className={`fill-cyan/15 stroke-cyan transition-opacity duration-300 ${active ? 'opacity-100' : 'opacity-0'}`} strokeWidth={1.2} />
      <path ref={beam} d="M30 55 Q130 55 230 55" className="stroke-ink-200" strokeWidth={9} fill="none" strokeLinecap="round" />
      <path d="M30 62 L20 80 L40 80 Z" className="fill-ink-300" />
      <path d="M230 62 L220 76 L240 76 Z" className="fill-ink-300" />
      <circle cx={224} cy={80} r={3.5} className="fill-ink-300" /><circle cx={236} cy={80} r={3.5} className="fill-ink-300" />
      <text x={112} y={94} className={lbl(active)}>BMD · M_max</text>
      <text x={4} y={76} className={lbl(active)}>R_A</text>
      <text x={244} y={70} className={lbl(active)}>R_B</text>
    </svg>
  );
}

function TrussPreview({ active }: { active: boolean }) {
  const lines = useRef<SVGGElement>(null), arrow = useRef<SVGGElement>(null);
  const base: [number, number][] = [[30, 85], [100, 85], [170, 85], [240, 85], [65, 30], [135, 30], [205, 30]];
  const mem = [[0, 1], [1, 2], [2, 3], [4, 5], [5, 6], [0, 4], [4, 1], [1, 5], [5, 2], [2, 6], [6, 3]];
  // illustrative tension (+) / compression (−) pattern of a simply supported truss under a mid-top load
  const sign = [1, 1, 1, -1, -1, -1, 1, -1, -1, 1, -1];
  useLoop(active, (t) => {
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
        {mem.map(([a, b], k) => (
          <line key={k} x1={base[a][0]} y1={base[a][1]} x2={base[b][0]} y2={base[b][1]} strokeWidth={3} strokeLinecap="round"
            className="transition-colors duration-300" style={{ stroke: active ? (sign[k] > 0 ? 'var(--color-tension)' : 'var(--color-compression)') : 'var(--color-ink-200)' }} />
        ))}
        {base.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={4} className="fill-ink-100" />)}
      </g>
      <g ref={arrow}>
        <line x1={135} y1={2} x2={135} y2={20} className="stroke-accent" strokeWidth={3} /><path d="M129 18 L135 27 L141 18 Z" className="fill-accent" />
      </g>
      <path d="M30 89 L22 102 L38 102 Z" className="fill-ink-300" />
      <path d="M240 89 L232 100 L248 100 Z" className="fill-ink-300" />
      <text x={150} y={12} className={lbl(active)}>F</text>
      <text x={196} y={108} className={`num text-[9px] transition-opacity duration-300 ${active ? 'opacity-100' : 'opacity-0'}`} style={{ fill: 'var(--color-tension)' }}>tension</text>
      <text x={60} y={20} className={`num text-[9px] transition-opacity duration-300 ${active ? 'opacity-100' : 'opacity-0'}`} style={{ fill: 'var(--color-compression)' }}>compression</text>
    </svg>
  );
}

export const PREVIEWS: Record<ModuleKind, (p: { active: boolean }) => JSX.Element> = { axial: AxialPreview, beam: BeamPreview, truss: TrussPreview };
