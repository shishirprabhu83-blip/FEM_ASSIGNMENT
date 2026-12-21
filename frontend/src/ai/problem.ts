/**
 * The structured engineering problem: the only thing that passes from the interpreter
 * (local parser or remote AI model) to the model generator and the solver. It is plain
 * JSON data, checked by validateProblem() before use; nothing in it is ever executed.
 *
 * All values are SI (m, N, N/m, Pa, m², m⁴, N·m, N·m²); `text` keeps what the user wrote.
 */
import type { QDim } from './quantity';

export type Kind = 'axial' | 'beam' | 'truss';
export type Origin = 'text' | 'derived' | 'assumed' | 'user';

/** One value. */
export interface QV {
  si: number;
  text: string;
  origin: Origin;
  note?: string;
}

/** A position along a beam or bar: either a fraction of the total length or a distance from the left end. */
export interface Pos {
  frac?: number;
  si?: number;
  text: string;
}

export type Want = 'reactions' | 'moment' | 'shear' | 'deflection' | 'slope' | 'stress' | 'displacement' | 'forces' | 'elongation';

export interface Section {
  shape: 'rect' | 'circle';
  b?: QV;
  h?: QV;
  d?: QV;
}

/** Boundary-condition method the problem asks for ("using the penalty method …"); absent = elimination. */
export type BcMethod = 'elimination' | 'penalty';

export interface BeamProblem {
  kind: 'beam';
  bcMethod?: BcMethod;
  material: string | null;
  length: QV | null;
  /** how the supports were described */
  supportKind: 'simply_supported' | 'cantilever' | 'fixed_fixed' | 'propped_cantilever' | 'overhanging' | 'explicit' | null;
  supports: { x: Pos; type: 'fixed' | 'pinned' | 'roller' }[];
  /** P: magnitude; down: true for a downward (gravity) load */
  pointLoads: { x: Pos | null; P: QV; down: boolean }[];
  /** ccw: null when the sense is not stated */
  moments: { x: Pos | null; M: QV; ccw: boolean | null }[];
  udls: { x1: Pos; x2: Pos; w: QV; down: boolean }[];
  uvls: { x1: Pos; x2: Pos; w1: QV; w2: QV; down: boolean }[];
  E: QV | null;
  I: QV | null;
  EI: QV | null;
  /** distance from the neutral axis to the extreme fibre */
  y: QV | null;
  section: Section | null;
  wants: Want[];
}

export interface AxialSegment {
  length: QV | null;
  A: QV | null;
  /** tapered: area at the right end */
  A2: QV | null;
  label?: string;
}

export interface AxialProblem {
  kind: 'axial';
  bcMethod?: BcMethod;
  material: string | null;
  E: QV | null;
  alpha: QV | null;
  deltaT: QV | null;
  segments: AxialSegment[];
  supports: { at: 'left' | 'right'; type: 'fixed' }[];
  /** gap between the right end and a rigid wall */
  gap: QV | null;
  /** dir: +1 = towards +x (right), -1 = towards -x, 0 = not stated */
  loads: { x: Pos | null; P: QV; dir: 1 | -1 | 0 }[];
  wants: Want[];
}

export interface TrussNode {
  id: string;
  x: number;
  y: number;
}

export interface TrussProblem {
  kind: 'truss';
  bcMethod?: BcMethod;
  material: string | null;
  template: string | null;
  /** coordinates in coordUnit; empty if the geometry could not be read */
  nodes: TrussNode[];
  /** unit the coordinates were written in (null = not stated, must be asked) */
  coordUnit: 'm' | 'mm' | null;
  members: [string, string][];
  supports: { node: string; type: 'pin' | 'roller_x' | 'roller_y' }[];
  loads: { node: string; Fx: number; Fy: number; text: string }[];
  E: QV | null;
  A: QV | null;
  wants: Want[];
}

export type Problem = BeamProblem | AxialProblem | TrussProblem;

/** What the interpreter produced: a problem, or the reason there is none. */
export interface Interpretation {
  /** 'local' = rule-based parser in the browser; 'ai' = remote model via the backend */
  engine: 'local' | 'ai';
  kind: Kind | null;
  unsupported: string | null;
  /** words that decided the classification, shown instead of a made-up confidence */
  evidence: string[];
  /** how the text was read where it allowed more than one reading */
  notes: string[];
  problem: Problem | null;
}

/* ---------------------------------------------------------------- validation */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const ORIGINS: Origin[] = ['text', 'derived', 'assumed', 'user'];
const WANTS: Want[] = ['reactions', 'moment', 'shear', 'deflection', 'slope', 'stress', 'displacement', 'forces', 'elongation'];

function qv(v: unknown, path: string, errs: string[], positive = true): void {
  if (v === null) return;
  if (!isObj(v) || !finite(v.si) || typeof v.text !== 'string' || !ORIGINS.includes(v.origin as Origin)) {
    errs.push(`${path}: expected a value {si, text, origin}`);
    return;
  }
  if (positive && !(v.si > 0)) errs.push(`${path}: must be positive`);
}
function pos(v: unknown, path: string, errs: string[], nullable = false): void {
  if (v === null && nullable) return;
  if (!isObj(v) || typeof v.text !== 'string' || (!finite(v.frac) && !finite(v.si))) errs.push(`${path}: expected a position {frac | si, text}`);
  else if (finite(v.frac) && (v.frac < 0 || v.frac > 1)) errs.push(`${path}: fraction outside 0..1`);
  else if (finite(v.si) && v.si < 0) errs.push(`${path}: negative position`);
}
function arr(v: unknown, path: string, errs: string[]): unknown[] {
  if (!Array.isArray(v)) {
    errs.push(`${path}: expected a list`);
    return [];
  }
  if (v.length > 200) errs.push(`${path}: too many entries`);
  return v;
}
const str = (v: unknown) => typeof v === 'string' && v.length <= 200;

/** Checks a problem that came from anywhere (including a remote model). Returns the list of errors; empty = valid. */
export function validateProblem(p: unknown): string[] {
  const errs: string[] = [];
  if (!isObj(p)) return ['problem: expected an object'];
  if (p.material !== null && !str(p.material)) errs.push('material: expected text or null');
  if (p.bcMethod !== undefined && p.bcMethod !== null && p.bcMethod !== 'elimination' && p.bcMethod !== 'penalty') errs.push('bcMethod: elimination or penalty');
  const wants = arr(p.wants, 'wants', errs);
  wants.forEach((w, i) => !WANTS.includes(w as Want) && errs.push(`wants.${i}: unknown output "${String(w)}"`));
  if (p.kind === 'beam') {
    qv(p.length, 'length', errs);
    for (const k of ['E', 'I', 'EI', 'y']) qv(p[k], k, errs);
    if (p.supportKind !== null && !['simply_supported', 'cantilever', 'fixed_fixed', 'propped_cantilever', 'overhanging', 'explicit'].includes(p.supportKind as string)) errs.push('supportKind: unknown');
    arr(p.supports, 'supports', errs).forEach((s, i) => {
      if (!isObj(s) || !['fixed', 'pinned', 'roller'].includes(s.type as string)) errs.push(`supports.${i}: bad type`);
      else pos(s.x, `supports.${i}.x`, errs);
    });
    arr(p.pointLoads, 'pointLoads', errs).forEach((l, i) => {
      if (!isObj(l) || typeof l.down !== 'boolean') return errs.push(`pointLoads.${i}: bad load`);
      pos(l.x, `pointLoads.${i}.x`, errs, true);
      qv(l.P, `pointLoads.${i}.P`, errs);
    });
    arr(p.moments, 'moments', errs).forEach((l, i) => {
      if (!isObj(l) || !(l.ccw === null || typeof l.ccw === 'boolean')) return errs.push(`moments.${i}: bad moment`);
      pos(l.x, `moments.${i}.x`, errs, true);
      qv(l.M, `moments.${i}.M`, errs);
    });
    arr(p.udls, 'udls', errs).forEach((l, i) => {
      if (!isObj(l) || typeof l.down !== 'boolean') return errs.push(`udls.${i}: bad load`);
      pos(l.x1, `udls.${i}.x1`, errs);
      pos(l.x2, `udls.${i}.x2`, errs);
      qv(l.w, `udls.${i}.w`, errs);
    });
    arr(p.uvls, 'uvls', errs).forEach((l, i) => {
      if (!isObj(l) || typeof l.down !== 'boolean') return errs.push(`uvls.${i}: bad load`);
      pos(l.x1, `uvls.${i}.x1`, errs);
      pos(l.x2, `uvls.${i}.x2`, errs);
      qv(l.w1, `uvls.${i}.w1`, errs, false);
      qv(l.w2, `uvls.${i}.w2`, errs, false);
    });
  } else if (p.kind === 'axial') {
    for (const k of ['E', 'gap']) qv(p[k], k, errs);
    qv(p.alpha, 'alpha', errs);
    qv(p.deltaT, 'deltaT', errs, false);
    const segs = arr(p.segments, 'segments', errs);
    segs.forEach((s, i) => {
      if (!isObj(s)) return errs.push(`segments.${i}: bad segment`);
      qv(s.length, `segments.${i}.length`, errs);
      qv(s.A, `segments.${i}.A`, errs);
      qv(s.A2 ?? null, `segments.${i}.A2`, errs);
    });
    arr(p.supports, 'supports', errs).forEach((s, i) => {
      if (!isObj(s) || !['left', 'right'].includes(s.at as string) || s.type !== 'fixed') errs.push(`supports.${i}: bad support`);
    });
    arr(p.loads, 'loads', errs).forEach((l, i) => {
      if (!isObj(l) || ![1, -1, 0].includes(l.dir as number)) return errs.push(`loads.${i}: bad load`);
      pos(l.x, `loads.${i}.x`, errs, true);
      qv(l.P, `loads.${i}.P`, errs);
    });
  } else if (p.kind === 'truss') {
    qv(p.E, 'E', errs);
    qv(p.A, 'A', errs);
    if (p.coordUnit !== null && p.coordUnit !== 'm' && p.coordUnit !== 'mm') errs.push('coordUnit: m, mm or null');
    const ids = new Set<string>();
    arr(p.nodes, 'nodes', errs).forEach((n, i) => {
      if (!isObj(n) || !str(n.id) || !finite(n.x) || !finite(n.y)) return errs.push(`nodes.${i}: expected {id, x, y}`);
      if (ids.has(n.id as string)) errs.push(`nodes.${i}: duplicate id ${String(n.id)}`);
      ids.add(n.id as string);
    });
    arr(p.members, 'members', errs).forEach((m, i) => {
      if (!Array.isArray(m) || m.length !== 2 || !ids.has(m[0]) || !ids.has(m[1]) || m[0] === m[1]) errs.push(`members.${i}: must join two different known nodes`);
    });
    arr(p.supports, 'supports', errs).forEach((s, i) => {
      if (!isObj(s) || !ids.has(s.node as string) || !['pin', 'roller_x', 'roller_y'].includes(s.type as string)) errs.push(`supports.${i}: bad support`);
    });
    arr(p.loads, 'loads', errs).forEach((l, i) => {
      if (!isObj(l) || !ids.has(l.node as string) || !finite(l.Fx) || !finite(l.Fy)) errs.push(`loads.${i}: bad load`);
    });
  } else errs.push('kind: must be axial, beam or truss');
  return errs;
}

/* ---------------------------------------------------------------- helpers */

export const v = (si: number, text: string, origin: Origin = 'text', note?: string): QV => (note ? { si, text, origin, note } : { si, text, origin });

export const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** Position in metres, given the total length (null if it needs a length that is not known). */
export function resolvePos(p: Pos, L: number | null): number | null {
  if (p.si !== undefined) return p.si;
  if (p.frac !== undefined) return L === null ? null : p.frac * L;
  return null;
}

export const KIND_LABEL: Record<Kind, string> = { axial: 'AXIAL BAR', beam: 'BEAM', truss: 'TRUSS' };

export const WANT_LABEL: Record<Want, string> = {
  reactions: 'Support reactions',
  moment: 'Bending moment',
  shear: 'Shear force',
  deflection: 'Deflection',
  slope: 'Slope',
  stress: 'Stress',
  displacement: 'Displacement',
  forces: 'Member / axial forces',
  elongation: 'Elongation',
};

export type { QDim };
