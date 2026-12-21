/*
 * Builds what the 3D view draws from the backend response.
 * Every contour value comes straight from the response: sampled plots
 * (bar, beam) or nodal/member results (truss). Between samples the GPU
 * interpolates linearly, which is exact for truss displacements
 * (linear shape functions) and for bending stress through the depth.
 */
import type { ModuleKind, Rec, SolveResponse } from '../api/types';
import type { SceneModel } from '../modules/types';
import { outDispToLength, type Units } from './units';

export interface Xf {
  cx: number;
  cy: number;
  s: number;
}

/** model length units → world: the model's largest extent becomes 10 world units */
export function makeXf(scene: SceneModel): Xf {
  const xs = scene.nodes.map((n) => n.x);
  const ys = scene.nodes.map((n) => n.y);
  if (!xs.length) return { cx: 0, cy: 0, s: 1 };
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const span = Math.max(maxX - minX, maxY - minY, 1e-9);
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, s: 10 / span };
}

export const toWorld = (xf: Xf, x: number, y: number): [number, number] => [(x - xf.cx) * xf.s, (y - xf.cy) * xf.s];

export interface Ring {
  x: number;
  y: number;
  /** world displacement at deformation scale 1 */
  dx: number;
  dy: number;
  sTop: number;
  sBot: number;
}

export interface PartSpec {
  id: number;
  shape: 'tube' | 'box';
  rings: Ring[];
  radius?: number;
  halfTop?: number;
  halfBot?: number;
  halfWidth?: number;
}

export interface Probe {
  x: number;
  y: number;
  dx: number;
  dy: number;
  v: number;
}

export interface FieldOption {
  key: string;
  label: string;
  type: string;
}

export interface FieldResult {
  key: string;
  title: string;
  type: string;
  unit: string;
  parts: PartSpec[];
  min: number;
  max: number;
  minProbe: Probe | null;
  maxProbe: Probe | null;
  /** largest |displacement| in world units at scale 1 */
  maxDisp: number;
}

export function fieldOptions(kind: ModuleKind, res: SolveResponse | null): FieldOption[] {
  if (kind === 'axial')
    return [
      { key: 'total', label: 'Total deformation', type: 'Total deformation |u|' },
      { key: 'dirX', label: 'Directional deformation (X)', type: 'Directional deformation u_x' },
      { key: 'stress', label: 'Axial stress', type: 'Normal stress σ_x' },
      { key: 'strain', label: 'Axial strain', type: 'Total strain ε_x' },
    ];
  if (kind === 'beam') {
    const o: FieldOption[] = [
      { key: 'total', label: 'Total deformation', type: 'Total deformation |v|' },
      { key: 'dirY', label: 'Directional deformation (Y)', type: 'Directional deformation u_y' },
    ];
    if (res?.plots.bending_stress_top) o.push({ key: 'bstress', label: 'Bending stress (through depth)', type: 'Bending stress σ_x = −M·y/I' });
    if (res?.plots.bending_strain_top) o.push({ key: 'bstrain', label: 'Bending strain (through depth)', type: 'Bending strain ε_x = σ_x/E' });
    return o;
  }
  return [
    { key: 'total', label: 'Total deformation', type: 'Total deformation |u|' },
    { key: 'dirX', label: 'Directional deformation (X)', type: 'Directional deformation u_x' },
    { key: 'dirY', label: 'Directional deformation (Y)', type: 'Directional deformation u_y' },
    { key: 'stress', label: 'Axial stress', type: 'Normal stress σ = F / A (member force over area)' },
    { key: 'strain', label: 'Axial strain', type: 'Total strain ε = ΔL/L' },
  ];
}

export function resolveField(kind: ModuleKind, res: SolveResponse | null, key: string): string {
  const opts = fieldOptions(kind, res);
  return opts.some((o) => o.key === key) ? key : 'total';
}

const n = (r: Rec, k: string) => Number(r[k] ?? 0);

function finish(key: string, kind: ModuleKind, res: SolveResponse | null, unit: string, parts: PartSpec[], probes: Probe[]): FieldResult {
  let min = Infinity, max = -Infinity, minP: Probe | null = null, maxP: Probe | null = null, maxDisp = 0;
  for (const p of probes) {
    if (p.v < min) { min = p.v; minP = p; }
    if (p.v > max) { max = p.v; maxP = p; }
  }
  for (const part of parts) for (const r of part.rings) maxDisp = Math.max(maxDisp, Math.hypot(r.dx, r.dy));
  const opt = fieldOptions(kind, res).find((o) => o.key === key);
  return {
    key, title: opt?.label ?? key, type: opt?.type ?? '', unit, parts,
    min: Number.isFinite(min) ? min : 0, max: Number.isFinite(max) ? max : 0, minProbe: minP, maxProbe: maxP, maxDisp,
  };
}

/** Grey model parts drawn from the input (no result). */
export function modelParts(scene: SceneModel, xf: Xf): PartSpec[] {
  const parts: PartSpec[] = [];
  const areas = scene.elements.map((e) => e.area ?? 0);
  const aMax = Math.max(...areas, 1e-30);
  for (const e of scene.elements) {
    const a = scene.nodes[e.i], b = scene.nodes[e.j];
    if (!a || !b) continue;
    const [x1, y1] = toWorld(xf, a.x, a.y);
    const [x2, y2] = toWorld(xf, b.x, b.y);
    const rings: Ring[] = [
      { x: x1, y: y1, dx: 0, dy: 0, sTop: 0, sBot: 0 },
      { x: x2, y: y2, dx: 0, dy: 0, sTop: 0, sBot: 0 },
    ];
    if (scene.kind === 'beam') {
      const { ht, hb } = beamDepth(e.yTop, e.yBot, xf);
      parts.push({ id: e.id, shape: 'box', rings, halfTop: ht, halfBot: hb, halfWidth: 0.6 * Math.max(ht, hb) });
    } else {
      parts.push({ id: e.id, shape: 'tube', rings, radius: tubeRadius(scene.kind, e.area ?? 0, aMax) });
    }
  }
  return parts;
}

function tubeRadius(kind: ModuleKind, A: number, aMax: number) {
  const rMax = kind === 'axial' ? 0.34 : 0.15;
  return Math.max(rMax * Math.sqrt(Math.max(A, 0) / aMax), rMax * 0.3);
}

/** Section half-depths drawn to scale, but never thinner than 1.2 % of the span. */
export function beamDepth(yTop: number | null | undefined, yBot: number | null | undefined, xf: Xf) {
  const min = 0.12;
  if (yTop == null) return { ht: 0.25, hb: 0.25 };
  const ht = yTop * xf.s, hb = (yBot ?? yTop) * xf.s;
  const k = Math.max(ht, hb) < min ? min / Math.max(ht, hb, 1e-9) : 1;
  return { ht: ht * k, hb: hb * k };
}

export function buildField(kind: ModuleKind, key: string, res: SolveResponse, scene: SceneModel, units: Units, xf: Xf): FieldResult {
  const dk = outDispToLength(units) * xf.s; // response displacement (mm) → world
  const P = res.plots;
  const parts: PartSpec[] = [];
  const probes: Probe[] = [];

  if (kind === 'axial') {
    const ne = res.elements.length;
    const xs = P.displacement.x;
    const per = Math.round(xs.length / ne);
    const arr = key === 'stress' ? P.stress.y : key === 'strain' ? P.strain.y : P.displacement.y;
    const unit = key === 'stress' ? res.units.stress : key === 'strain' ? '-' : res.units.displacement;
    const aMax = Math.max(...res.elements.map((e) => n(e, 'area')), 1e-30);
    res.elements.forEach((el, e) => {
      const rings: Ring[] = [];
      for (let k = e * per; k < (e + 1) * per; k++) {
        const [x, y] = toWorld(xf, xs[k], 0);
        let v = arr[k];
        if (key === 'total') v = Math.abs(v);
        const ring = { x, y, dx: P.displacement.y[k] * dk, dy: 0, sTop: v, sBot: v };
        rings.push(ring);
        probes.push({ x, y, dx: ring.dx, dy: 0, v });
      }
      parts.push({ id: el.id, shape: 'tube', rings, radius: tubeRadius('axial', n(el, 'area'), aMax) });
    });
    return finish(key, kind, res, unit, parts, probes);
  }

  if (kind === 'beam') {
    const ne = res.elements.length;
    const xs = P.deflection.x;
    const per = Math.round(xs.length / ne);
    const v = P.deflection.y;
    const through = key === 'bstress' || key === 'bstrain';
    const top = key === 'bstress' ? P.bending_stress_top?.y : key === 'bstrain' ? P.bending_strain_top?.y : null;
    const bot = key === 'bstress' ? P.bending_stress_bottom?.y : key === 'bstrain' ? P.bending_strain_bottom?.y : null;
    const unit = key === 'bstress' ? res.units.stress : key === 'bstrain' ? '-' : res.units.displacement;
    res.elements.forEach((el, e) => {
      const se = scene.elements[e];
      const { ht, hb } = beamDepth(se?.yTop, se?.yBot, xf);
      const rings: Ring[] = [];
      for (let k = e * per; k < (e + 1) * per; k++) {
        const [x, y] = toWorld(xf, xs[k], 0);
        const dy = v[k] * dk;
        let sT: number, sB: number;
        if (through && top && bot) {
          sT = top[k];
          sB = bot[k];
          probes.push({ x, y: y + ht, dx: 0, dy, v: sT }, { x, y: y - hb, dx: 0, dy, v: sB });
        } else {
          sT = sB = key === 'total' ? Math.abs(v[k]) : v[k];
          probes.push({ x, y: y + ht, dx: 0, dy, v: sT });
        }
        rings.push({ x, y, dx: 0, dy, sTop: sT, sBot: sB });
      }
      parts.push({ id: el.id, shape: 'box', rings, halfTop: ht, halfBot: hb, halfWidth: 0.6 * Math.max(ht, hb) });
    });
    return finish(key, kind, res, unit, parts, probes);
  }

  // truss
  const byId = new Map(res.nodes.map((nd) => [nd.id, nd]));
  const aMax = Math.max(...res.elements.map((e) => n(e, 'area')), 1e-30);
  const unit = key === 'stress' ? res.units.stress : key === 'strain' ? '-' : res.units.displacement;
  const seen = new Set<number>();
  for (const el of res.elements) {
    const [ia, ib] = el.nodes as number[];
    const A = byId.get(ia)!, B = byId.get(ib)!;
    const [x1, y1] = toWorld(xf, n(A, 'x'), n(A, 'y'));
    const [x2, y2] = toWorld(xf, n(B, 'x'), n(B, 'y'));
    const rings: Ring[] = [];
    const SEG = 12;
    for (let k = 0; k <= SEG; k++) {
      const t = k / SEG;
      const ux = n(A, 'ux') + (n(B, 'ux') - n(A, 'ux')) * t;
      const uy = n(A, 'uy') + (n(B, 'uy') - n(A, 'uy')) * t;
      let val: number;
      if (key === 'stress') val = n(el, 'stress');
      else if (key === 'strain') val = n(el, 'strain');
      else if (key === 'dirX') val = ux;
      else if (key === 'dirY') val = uy;
      else val = Math.hypot(ux, uy);
      rings.push({ x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t, dx: ux * dk, dy: uy * dk, sTop: val, sBot: val });
    }
    parts.push({ id: el.id, shape: 'tube', rings, radius: tubeRadius('truss', n(el, 'area'), aMax) });
    if (key === 'stress' || key === 'strain') {
      const mid = rings[SEG / 2];
      probes.push({ x: mid.x, y: mid.y, dx: mid.dx, dy: mid.dy, v: mid.sTop });
    } else {
      for (const [nd, r] of [[A, rings[0]], [B, rings[SEG]]] as const) {
        if (seen.has(nd.id)) continue;
        seen.add(nd.id);
        probes.push({ x: r.x, y: r.y, dx: r.dx, dy: r.dy, v: r.sTop });
      }
    }
  }
  return finish(key, kind, res, unit, parts, probes);
}

/** Deformation scale that makes the largest displacement 8 % of the model size. */
export function autoScale(maxDisp: number): number {
  if (!(maxDisp > 0)) return 1;
  return Math.max(1, (0.8 / maxDisp));
}
