export type ModuleKind = 'axial' | 'beam' | 'truss';

export interface StepMatrix {
  name: string;
  unit: string;
  kind: 'matrix' | 'vector';
  shape: number[];
  row_labels: string[] | null;
  col_labels: string[] | null;
  values: number[][];
  scale: number;
  scaled: number[][];
  text: string;
  note?: string;
}

export interface StepTable {
  title: string;
  columns: string[];
  rows: (string | number)[][];
}

export interface Step {
  number: number;
  title: string;
  text: string[];
  equations: string[];
  matrices: StepMatrix[];
  tables: StepTable[];
}

export interface Plot1D {
  x: number[];
  y: number[];
  x_label?: string;
  x_unit?: string;
  y_label?: string;
  y_unit?: string;
}

export interface ContourElement {
  element: number;
  x: number[];
  y?: number[];
  values: number[];
  min: number;
  max: number;
}

export interface Contour {
  quantity: string;
  unit: string;
  elements: ContourElement[];
  min: number;
  max: number;
}

export interface Reaction {
  node: number;
  x?: number;
  support: string;
  component?: string;
  value?: number;
  unit: string;
  Rx?: number;
  Ry?: number;
  Rn?: number;
  resultant?: number;
}

export interface EquilibriumLine {
  equation: string;
  applied: number;
  reactions: number;
  residual: number;
  relative_residual: number;
}

export interface Checks {
  equilibrium: EquilibriumLine[];
  max_relative_residual: number;
  passed: boolean;
  [k: string]: unknown;
}

export interface SummaryValue {
  value: number;
  unit: string;
  x?: number;
  node?: number | string;
  member?: number;
  [k: string]: unknown;
}

/* Node and element records differ per module; fields are read by name. */
export type Rec = Record<string, unknown> & { id: number };

export interface SolveResponse {
  problem: 'axial_bar' | 'beam' | 'truss';
  units: Record<string, string>;
  summary: Record<string, unknown>;
  nodes: Rec[];
  elements: Rec[];
  reactions: Reaction[];
  steps: Step[];
  plots: Record<string, Plot1D & Record<string, unknown>>;
  contour: Contour;
  checks: Checks;
  warnings: string[];
}

export interface ApiIssue {
  field: string;
  message: string;
}

export interface ApiError {
  error: string;
  fix: string;
  code: string;
  issues?: ApiIssue[];
}
