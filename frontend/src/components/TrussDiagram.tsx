import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SolveResponse } from '../api/types';
import { fmt } from '../lib/format';

const COL = { tension: '#3b82f6', compression: '#ef4444', 'zero-force': '#8a929c' } as const;

/** Member forces on the deformed shape: blue tension, red compression, grey zero-force; width ∝ |N|. */
export function TrussDiagram({ res, reveal }: { res: SolveResponse; reveal: number }) {
  const [hover, setHover] = useState<number | null>(null);
  // lay out in real pixels so labels keep their size on any panel height
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1000, h: 360 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width), h = Math.round(e.contentRect.height);
      if (w > 50 && h > 50) setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const g = useMemo(() => {
    const nodes = res.nodes.map((n) => ({ id: n.id, x: Number(n.x), y: Number(n.y), ux: Number(n.ux), uy: Number(n.uy) }));
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const span = Math.max(maxX - minX, maxY - minY, 1e-9);
    const mm = res.units.length === 'm' ? 1e-3 : res.units.length === 'cm' ? 0.1 : 1; // output displacement is mm
    const maxD = Math.max(...nodes.map((n) => Math.hypot(n.ux, n.uy) * mm), 0);
    const def = maxD > 0 ? Math.max(1, (0.07 * span) / maxD) : 1;
    const W = size.w, H = size.h, pad = 48;
    const k = Math.min((W - 2 * pad) / Math.max(maxX - minX, 1e-9 * span), (H - 2 * pad) / Math.max(maxY - minY, 1e-9 * span));
    const X = (x: number) => pad + (x - minX) * k + ((W - 2 * pad) - (maxX - minX) * k) / 2;
    const Y = (y: number) => H - pad - (y - minY) * k - ((H - 2 * pad) - (maxY - minY) * k) / 2;
    const maxN = Math.max(...res.elements.map((e) => Math.abs(Number(e.force))), 1e-30);
    const members = res.elements.map((e) => {
      const [a, b] = e.nodes as number[];
      const A = byId.get(a)!, B = byId.get(b)!;
      const N = Number(e.force);
      return {
        id: e.id, N, label: String(e.label) as keyof typeof COL, stress: Number(e.stress),
        u: [X(A.x), Y(A.y), X(B.x), Y(B.y)],
        d: [X(A.x + A.ux * mm * def), Y(A.y + A.uy * mm * def), X(B.x + B.ux * mm * def), Y(B.y + B.uy * mm * def)],
        w: 2 + (9 * Math.abs(N)) / maxN,
      };
    });
    const pts = nodes.map((n) => ({ id: n.id, ux: X(n.x), uy: Y(n.y), dx: X(n.x + n.ux * mm * def), dy: Y(n.y + n.uy * mm * def) }));
    return { W, H, members, pts, def };
  }, [res, size]);
  const fu = res.units.force;
  return (
    <div className="flex h-full flex-col" data-testid="truss-diagram">
      <div className="flex flex-wrap items-center gap-4 px-2 pb-2 text-xs text-ink-300">
        {(['tension', 'compression', 'zero-force'] as const).map((k) => (
          <span key={k} className="flex items-center gap-1.5"><span className="inline-block h-1.5 w-6 rounded" style={{ background: COL[k] }} />{k}</span>
        ))}
        <span className="flex items-center gap-1.5"><span className="inline-block w-6 border-t-2 border-dashed border-ink-400" />undeformed</span>
        <span>line width ∝ |force| · deformed shape ×{fmt(g.def, 3)}</span>
      </div>
      <div ref={box} className="relative min-h-0 flex-1">
      <svg viewBox={`0 0 ${g.W} ${g.H}`} width={g.W} height={g.H} className="absolute inset-0" preserveAspectRatio="xMidYMid meet">
        {g.members.map((m) => (
          <line key={`u${m.id}`} x1={m.u[0]} y1={m.u[1]} x2={m.u[2]} y2={m.u[3]} stroke="#6b7480" strokeWidth={1.5} strokeDasharray="7 6" />
        ))}
        {g.members.map((m) => (
          <g key={`d${m.id}`} onMouseEnter={() => setHover(m.id)} onMouseLeave={() => setHover(null)} style={{ cursor: 'default' }}>
            <line x1={m.d[0]} y1={m.d[1]} x2={m.d[2]} y2={m.d[3]} stroke={COL[m.label] ?? '#8a929c'} strokeWidth={hover === m.id ? m.w + 3 : m.w}
              strokeLinecap="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - reveal} />
            <title>{`Member ${m.id}: ${fmt(m.N)} ${fu} (${m.label}), σ = ${fmt(m.stress)} ${res.units.stress}`}</title>
          </g>
        ))}
        {g.pts.map((p) => (
          <g key={`n${p.id}`}>
            <circle cx={p.dx} cy={p.dy} r={7} fill="#e6e9ed" stroke="#0d0f12" strokeWidth={2} />
            <text x={p.dx} y={p.dy - 13} textAnchor="middle" fontSize={15} fontWeight={700} fill="#e6e9ed" fontFamily="Inter, sans-serif">{p.id}</text>
          </g>
        ))}
        {g.members.map((m) => {
          const cx = (m.d[0] + m.d[2]) / 2, cy = (m.d[1] + m.d[3]) / 2;
          const txt = m.label === 'zero-force' ? '0' : `${fmt(m.N, 4)} ${fu} ${m.N > 0 ? 'T' : 'C'}`;
          return (
            <g key={`l${m.id}`} opacity={reveal}>
              <rect x={cx - txt.length * 4.6 - 6} y={cy - 12} width={txt.length * 9.2 + 12} height={24} rx={4} fill="#0d0f12" stroke={COL[m.label] ?? '#8a929c'} strokeWidth={1} />
              <text x={cx} y={cy + 5} textAnchor="middle" fontSize={14} fill="#e6e9ed" fontFamily="JetBrains Mono, monospace">{txt}</text>
            </g>
          );
        })}
      </svg>
      </div>
    </div>
  );
}
