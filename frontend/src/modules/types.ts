import type { ModuleKind } from '../api/types';
import type { Dim, Units } from '../lib/units';

export type Row = Record<string, string>;

export interface Option {
  value: string;
  label: string;
}

export interface ColSpec {
  key: string;
  label: string;
  dim?: Dim;
  kind: 'num' | 'int' | 'select' | 'ref';
  options?: Option[];
  /** for kind 'ref': the table whose `id` column supplies the choices */
  refTable?: string;
  optional?: boolean;
  rule?: 'pos' | 'nonneg' | 'any';
  hint?: string;
  /** greyed out (and ignored) when false */
  enabledIf?: (row: Row) => boolean;
  width?: number;
}

export interface TableSpec {
  key: string;
  title: string;
  cols: ColSpec[];
  newRow: (rows: Row[], model: Model) => Row;
  minRows?: number;
  note?: string;
}

export interface ScalarSpec {
  key: string;
  label: string;
  kind: 'num' | 'select' | 'check';
  dim?: Dim;
  options?: Option[];
  rule?: 'pos' | 'nonneg' | 'any';
  hint?: string;
}

export interface Model {
  units: Units;
  bcMethod: 'elimination' | 'penalty';
  scalars: Record<string, string>;
  tables: Record<string, Row[]>;
}

export interface Example {
  name: string;
  description: string;
  model: Model;
}

/** cell key → message. Cell keys: `${table}.${row}.${col}` or `scalar.${key}` or `general`. */
export type Errors = Record<string, string>;

/* ---------- what the viewport draws (model length units) ---------- */
export interface SceneNode {
  label: string;
  x: number;
  y: number;
}
export interface SceneElement {
  id: number;
  i: number;
  j: number;
  /** axial/truss: area in user area units; beam: unused */
  area?: number;
  /** beam: distances to top and bottom fibre in model length units (null = not given) */
  yTop?: number | null;
  yBot?: number | null;
}
export interface SceneSupport {
  node: number;
  type: string;
  /** rotation of the symbol in degrees (0 = below the node, pointing up) */
  angle?: number;
  label?: string;
  /** axial gap: wall offset in model length units and side (+1/-1) */
  gap?: number;
  side?: number;
}
export interface ScenePointLoad {
  node: number;
  fx: number;
  fy: number;
  label: string;
}
export interface SceneMoment {
  node: number;
  m: number;
  label: string;
}
export interface SceneDistLoad {
  x1: number;
  x2: number;
  w1: number;
  w2: number;
  label: string;
  axial?: boolean;
}
export interface SceneDim {
  a: [number, number];
  b: [number, number];
  /** perpendicular offset, in model length units (sign picks the side) */
  offset: number;
  label: string;
}
export interface SceneModel {
  kind: ModuleKind;
  nodes: SceneNode[];
  elements: SceneElement[];
  supports: SceneSupport[];
  pointLoads: ScenePointLoad[];
  moments: SceneMoment[];
  distLoads: SceneDistLoad[];
  dims: SceneDim[];
  /** largest model extent, model length units */
  span: number;
  lengthUnit: string;
}

export interface ModuleDef {
  kind: ModuleKind;
  title: string;
  tagline: string;
  scalars: ScalarSpec[];
  tables: TableSpec[];
  defaultModel: () => Model;
  examples: Example[];
  validate: (m: Model) => Errors;
  buildRequest: (m: Model) => unknown;
  /** backend issue path (e.g. "segments.0.E") → cell key */
  mapIssue: (field: string, m: Model) => string | null;
  scene: (m: Model) => SceneModel;
  /** LaTeX formula shown at the top of each solution step (1-based) */
  formulas: Record<number, string[]>;
}
