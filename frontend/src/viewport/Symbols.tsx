import { Line } from '@react-three/drei';
import { ScreenLabel } from './labels';
import { useMemo, type ReactNode } from 'react';
import * as THREE from 'three';

/* Scene colours. `let` exports are live bindings: applySceneTheme swaps them and the
   scene re-renders (SceneContents subscribes to the theme). */
export let C_SUPPORT = '#b9c1cc';
export let C_LOAD = '#4f8cff';
export let C_DIM = '#8f98a5';
export let C_STEEL = '#dfe4ea';
export let C_GHOST = '#e6e9ed';

export function applySceneTheme(t: 'dark' | 'light') {
  const dark = t === 'dark';
  C_SUPPORT = dark ? '#b9c1cc' : '#4a5567';
  C_LOAD = dark ? '#4f8cff' : '#2456d6';
  C_DIM = dark ? '#8f98a5' : '#5b6678';
  C_STEEL = dark ? '#dfe4ea' : '#7d8899';
  C_GHOST = dark ? '#e6e9ed' : '#1b2538';
}

type V2 = [number, number];

export function Label({ at, className, children, refCb }: { at: V2 | [number, number, number]; className: string; children: ReactNode; refCb?: (el: HTMLDivElement | null) => void }) {
  const p: [number, number, number] = at.length === 2 ? [at[0], at[1], 0.05] : at;
  return (
    <ScreenLabel position={p} className={className} refCb={refCb}>{children}</ScreenLabel>
  );
}

export function Arrow({ from, to, color = C_LOAD, radius = 0.035 }: { from: V2; to: V2; color?: string; radius?: number }) {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const len = Math.hypot(dx, dy) || 1e-6;
  const head = Math.min(0.26, len * 0.45);
  const ang = Math.atan2(dy, dx) - Math.PI / 2;
  const shaft = len - head;
  return (
    <group position={[from[0], from[1], 0]} rotation={[0, 0, ang]}>
      <mesh position={[0, shaft / 2, 0]}>
        <cylinderGeometry args={[radius, radius, shaft, 10]} />
        <meshBasicMaterial color={color} />
      </mesh>
      <mesh position={[0, shaft + head / 2, 0]}>
        <coneGeometry args={[radius * 3, head, 16]} />
        <meshBasicMaterial color={color} />
      </mesh>
    </group>
  );
}

function Hatch({ x0, x1, y, down = true, n = 6 }: { x0: number; x1: number; y: number; down?: boolean; n?: number }) {
  const segs = useMemo(() => {
    const pts: [number, number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n;
      pts.push([x, y, 0], [x - 0.14, y + (down ? -0.16 : 0.16), 0]);
    }
    return pts;
  }, [x0, x1, y, down, n]);
  return <Line points={segs} segments color={C_SUPPORT} lineWidth={1.2} />;
}

function Triangle({ h, w }: { h: number; w: number }) {
  const geo = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    s.lineTo(-w / 2, -h);
    s.lineTo(w / 2, -h);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.36, bevelEnabled: false });
    g.translate(0, 0, -0.18);
    return g;
  }, [h, w]);
  return (
    <mesh geometry={geo}>
      <meshStandardMaterial color={C_SUPPORT} metalness={0.2} roughness={0.6} />
    </mesh>
  );
}

function Ground({ y, w }: { y: number; w: number }) {
  return (
    <group>
      <mesh position={[0, y - 0.025, 0]}>
        <boxGeometry args={[w, 0.05, 0.5]} />
        <meshStandardMaterial color={C_SUPPORT} />
      </mesh>
      <Hatch x0={-w / 2 + 0.12} x1={w / 2} y={y - 0.05} />
    </group>
  );
}

/** A support symbol drawn at `at`, below the node by default, rotated by `angle` degrees. */
export function Support({ at, type, angle = 0, side = -1, gap = 0, label, size = 1 }: {
  at: V2; type: string; angle?: number; side?: number; gap?: number; label?: string; size?: number;
}) {
  const h = 0.5 * size;
  let body: ReactNode = null;
  if (type === 'pin') {
    body = (
      <>
        <Triangle h={h} w={h * 1.15} />
        <Ground y={-h} w={h * 1.8} />
      </>
    );
  } else if (type === 'roller') {
    body = (
      <>
        <Triangle h={h * 0.78} w={h * 1.1} />
        {[-0.2, 0.2].map((x) => (
          <mesh key={x} position={[x * h * 1.6, -h * 0.78 - 0.08, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.08, 0.08, 0.36, 16]} />
            <meshStandardMaterial color={C_SUPPORT} />
          </mesh>
        ))}
        <Ground y={-h * 0.78 - 0.16} w={h * 1.8} />
      </>
    );
  } else if (type === 'fixed' || type === 'wall') {
    const H = type === 'wall' ? 1.1 * size : 1.2;
    const s = side >= 0 ? 1 : -1;
    body = (
      <group>
        <mesh position={[s * 0.05, 0, 0]}>
          <boxGeometry args={[0.1, H, 0.7]} />
          <meshStandardMaterial color={C_SUPPORT} />
        </mesh>
        <group rotation={[0, 0, s > 0 ? Math.PI / 2 : -Math.PI / 2]}>
          <Hatch x0={-H / 2} x1={H / 2 - 0.1} y={-0.1} down n={7} />
        </group>
      </group>
    );
  } else if (type === 'spring') {
    const pts: [number, number, number][] = [[0, 0, 0], [0, -0.12, 0]];
    for (let i = 0; i < 8; i++) pts.push([(i % 2 ? -1 : 1) * 0.14, -0.12 - (i + 0.5) * 0.07, 0]);
    pts.push([0, -0.74, 0], [0, -0.86, 0]);
    body = (
      <>
        <Line points={pts} color={C_SUPPORT} lineWidth={2} />
        <Ground y={-0.86} w={0.8} />
      </>
    );
  } else if (type === 'gap') {
    const g = Math.max(gap, 0.35) * side;
    body = (
      <group>
        <Line points={[[0, 0, 0], [g, 0, 0]]} color={C_SUPPORT} lineWidth={1} dashed dashSize={0.06} gapSize={0.05} />
        <group position={[g, 0, 0]}>
          <Support at={[0, 0]} type="wall" side={side} size={size} />
        </group>
      </group>
    );
  }
  return (
    <group position={[at[0], at[1], 0]}>
      <group rotation={[0, 0, (angle * Math.PI) / 180]}>{body}</group>
      {label && (
        <Label at={type === 'gap' ? [Math.max(gap, 0.35) * side, -0.9 * size] : [0, -h - 0.55]} className="lbl-dim">
          {label}
        </Label>
      )}
    </group>
  );
}

export function MomentArrow({ at, ccw, color = C_LOAD, r = 0.55 }: { at: V2; ccw: boolean; color?: string; r?: number }) {
  const pts = useMemo(() => {
    const p: [number, number, number][] = [];
    const a0 = -0.35 * Math.PI, a1 = 1.15 * Math.PI;
    for (let i = 0; i <= 32; i++) {
      const a = a0 + ((a1 - a0) * i) / 32;
      p.push([Math.cos(a) * r, Math.sin(a) * r, 0]);
    }
    return ccw ? p : p.map(([x, y]) => [-x, y, 0] as [number, number, number]);
  }, [ccw, r]);
  const end = pts[pts.length - 1];
  const prev = pts[pts.length - 3];
  const ang = Math.atan2(end[1] - prev[1], end[0] - prev[0]) - Math.PI / 2;
  return (
    <group position={[at[0], at[1], 0]}>
      <Line points={pts} color={color} lineWidth={3} />
      <mesh position={end} rotation={[0, 0, ang]}>
        <coneGeometry args={[0.1, 0.24, 16]} />
        <meshBasicMaterial color={color} />
      </mesh>
    </group>
  );
}

/** Dimension line between world points a and b, offset along the left normal. */
export function Dimension({ a, b, off, label }: { a: V2; b: V2; off: number; label: string }) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L = Math.hypot(dx, dy) || 1;
  const nx = -dy / L, ny = dx / L;
  const A: V2 = [a[0] + nx * off, a[1] + ny * off];
  const B: V2 = [b[0] + nx * off, b[1] + ny * off];
  const ext = 0.12 * Math.sign(off || 1);
  const t = 0.09;
  const tick = (p: V2): [number, number, number][] => [[p[0] - t * (dx / L + nx), p[1] - t * (dy / L + ny), 0], [p[0] + t * (dx / L + nx), p[1] + t * (dy / L + ny), 0]];
  return (
    <group>
      <Line points={[[a[0] + nx * off * 0.15, a[1] + ny * off * 0.15, 0], [A[0] + nx * ext, A[1] + ny * ext, 0]]} color={C_DIM} lineWidth={1} />
      <Line points={[[b[0] + nx * off * 0.15, b[1] + ny * off * 0.15, 0], [B[0] + nx * ext, B[1] + ny * ext, 0]]} color={C_DIM} lineWidth={1} />
      <Line points={[[A[0], A[1], 0], [B[0], B[1], 0]]} color={C_DIM} lineWidth={1} />
      <Line points={[...tick(A), ...tick(B)]} segments color={C_DIM} lineWidth={1.5} />
      <Label at={[(A[0] + B[0]) / 2 + nx * 0.22, (A[1] + B[1]) / 2 + ny * 0.22]} className="lbl-dim">{label}</Label>
    </group>
  );
}
