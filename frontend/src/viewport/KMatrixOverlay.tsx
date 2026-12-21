import { forwardRef, useMemo } from 'react';
import type { SolveResponse } from '../api/types';

/** DOF bookkeeping for the assembly animation, read from the backend steps. */
export interface KLayout {
  labels: string[];
  elements: { name: string; dofs: number[] }[];
  fixed: number[];
}

export function kLayout(res: SolveResponse): KLayout | null {
  const K = res.steps[3]?.matrices?.[0];
  const labels = K?.row_labels ?? [];
  if (!labels.length) return null;
  const pos = new Map(labels.map((l, i) => [l, i]));
  const elements = (res.steps[2]?.matrices ?? [])
    .filter((m) => /^k\d+$/.test(m.name) && m.row_labels)
    .map((m) => ({ name: m.name, dofs: m.row_labels!.map((l) => pos.get(l) ?? -1) }))
    .filter((e) => e.dofs.every((d) => d >= 0));
  const fixed: number[] = [];
  for (const line of res.steps[4]?.text ?? []) {
    const m = /^(\S+) = /.exec(line);
    if (m && pos.has(m[1])) fixed.push(pos.get(m[1])!);
  }
  return { labels, elements, fixed: [...new Set(fixed)] };
}

const MAX_FLY = 28;

interface Geo {
  c: number;
  gx: number;
  gy: number;
  W: number;
  H: number;
  minis: { x: number; y: number; name: string; dofs: number[] }[];
}

function layout(k: KLayout): Geo {
  const n = k.labels.length;
  const c = Math.max(5, Math.min(24, Math.floor(260 / n)));
  const gridW = n * c;
  const leftW = 250;
  const gx = leftW + 70, gy = 46;
  const minis: Geo['minis'] = [];
  let x = 0, y = gy, rowH = 0;
  for (const e of k.elements.slice(0, MAX_FLY)) {
    const s = e.dofs.length * c;
    if (x + s > leftW) {
      x = 0;
      y += rowH + 18;
      rowH = 0;
    }
    minis.push({ x, y, name: e.name, dofs: e.dofs });
    x += s + 14;
    rowH = Math.max(rowH, s);
  }
  return { c, gx, gy, W: gx + gridW + 20, H: Math.max(gy + gridW, y + rowH) + 40, minis };
}

export const KMatrixOverlay = forwardRef<HTMLDivElement, { k: KLayout }>(function KMatrixOverlay({ k }, ref) {
  const g = useMemo(() => layout(k), [k]);
  const n = k.labels.length;
  const showLabels = g.c >= 13;
  return (
    <div ref={ref} className="absolute inset-0 z-30 flex items-center justify-center bg-ink-950/70 backdrop-blur-[2px]" style={{ opacity: 0, visibility: 'hidden' }}>
      <div className="panel relative rounded-xl p-5 shadow-2xl" style={{ width: g.W + 40, height: g.H + 40 }}>
        <div className="absolute left-5 top-4 text-sm text-ink-300">
          <span data-k="title-assemble">Assembling the global stiffness matrix: {k.elements.length} element{k.elements.length > 1 ? 's' : ''} → [K] {n}×{n}</span>
          <span data-k="title-bc" className="ml-2 text-danger" style={{ opacity: 0 }}>· removing restrained DOFs</span>
        </div>
        <div className="absolute" style={{ left: 20, top: 20, width: g.W, height: g.H }}>
          <div className="absolute num text-xs text-accent" style={{ left: g.gx, top: g.gy - 22 }}>[K]</div>
          {/* global grid */}
          {Array.from({ length: n * n }, (_, idx) => {
            const r = Math.floor(idx / n), col = idx % n;
            return (
              <div
                key={idx}
                data-k="gcell"
                data-r={r}
                data-c={col}
                className="absolute rounded-[1px] bg-accent"
                style={{ left: g.gx + col * g.c, top: g.gy + r * g.c, width: g.c - 1, height: g.c - 1, opacity: 0.07 }}
              />
            );
          })}
          {showLabels && k.labels.map((l, i) => (
            <div key={`rl${i}`} className="num absolute text-right text-[10px] text-ink-300" style={{ left: g.gx - 40, top: g.gy + i * g.c + g.c / 2 - 6, width: 34 }}>{l}</div>
          ))}
          {/* restrained rows / columns */}
          {k.fixed.map((d) => (
            <div key={`fr${d}`}>
              <div data-k="strike" className="absolute bg-ink-950/80 outline outline-1 outline-danger/70" style={{ left: g.gx - 2, top: g.gy + d * g.c - 1, width: n * g.c + 2, height: g.c, opacity: 0 }} />
              <div data-k="strike" className="absolute bg-ink-950/80 outline outline-1 outline-danger/70" style={{ left: g.gx + d * g.c - 1, top: g.gy - 2, width: g.c, height: n * g.c + 2, opacity: 0 }} />
            </div>
          ))}
          {/* element matrices whose cells fly into [K] */}
          {g.minis.map((m, e) => (
            <div key={m.name}>
              <div className="num absolute text-[10px] text-ink-300" style={{ left: m.x, top: m.y - 14 }}>[{m.name}]</div>
              {m.dofs.flatMap((ra, a) =>
                m.dofs.map((cb, b) => (
                  <div
                    key={`${a}-${b}`}
                    data-k="fly"
                    data-e={e}
                    data-dx={g.gx + cb * g.c - (m.x + b * g.c)}
                    data-dy={g.gy + ra * g.c - (m.y + a * g.c)}
                    data-r={ra}
                    data-c={cb}
                    className="absolute rounded-[1px] border border-accent/60 bg-accent/50"
                    style={{ left: m.x + b * g.c, top: m.y + a * g.c, width: g.c - 1, height: g.c - 1 }}
                  />
                )),
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
});
