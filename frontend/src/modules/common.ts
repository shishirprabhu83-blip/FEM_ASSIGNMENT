import { parseNum, fmt } from '../lib/format';
import type { ColSpec, Errors, Model, Row, ScalarSpec, TableSpec } from './types';

/** Solver options: the boundary-condition method, and the penalty factor when the model sets one (scalars.penaltyFactor). */
export function solveOptions(m: Model): { bc_method: Model['bcMethod']; penalty_factor?: number } {
  const f = Number(m.scalars.penaltyFactor);
  return m.bcMethod === 'penalty' && Number.isFinite(f) && f > 1 ? { bc_method: m.bcMethod, penalty_factor: f } : { bc_method: m.bcMethod };
}

export const opt = (...values: string[]) => values.map((v) => ({ value: v, label: v }));

export const cellKey = (table: string, row: number, col: string) => `${table}.${row}.${col}`;

/** Generic per-cell checks driven by the column specs. */
export function validateCells(m: Model, tables: TableSpec[], scalars: ScalarSpec[]): Errors {
  const errs: Errors = {};
  for (const s of scalars) {
    if (s.kind !== 'num') continue;
    const raw = m.scalars[s.key] ?? '';
    const v = parseNum(raw);
    if (raw.trim() === '') errs[`scalar.${s.key}`] = 'Required';
    else if (v === null) errs[`scalar.${s.key}`] = 'Not a number';
    else if (s.rule === 'pos' && !(v > 0)) errs[`scalar.${s.key}`] = 'Must be > 0';
    else if (s.rule === 'nonneg' && v < 0) errs[`scalar.${s.key}`] = 'Must be ≥ 0';
  }
  for (const t of tables) {
    const rows = m.tables[t.key] ?? [];
    if (t.minRows && rows.length < t.minRows) errs[`${t.key}.table`] = `Add at least ${t.minRows} row${t.minRows > 1 ? 's' : ''}`;
    rows.forEach((row, r) => {
      for (const c of t.cols) {
        if (c.enabledIf && !c.enabledIf(row)) continue;
        const raw = row[c.key] ?? '';
        const k = cellKey(t.key, r, c.key);
        if (c.kind === 'select') {
          if (!c.options?.some((o) => o.value === raw)) errs[k] = 'Choose a value';
          continue;
        }
        if (c.kind === 'ref') {
          const ids = (m.tables[c.refTable!] ?? []).map((x) => x.id);
          if (!ids.includes(raw)) errs[k] = raw.trim() === '' ? 'Required' : `No ${c.refTable?.replace(/s$/, '')} ${raw}`;
          continue;
        }
        if (raw.trim() === '') {
          if (!c.optional) errs[k] = 'Required';
          continue;
        }
        const v = parseNum(raw);
        if (v === null) errs[k] = 'Not a number';
        else if (c.kind === 'int' && !Number.isInteger(v)) errs[k] = 'Whole number';
        else if (c.rule === 'pos' && !(v > 0)) errs[k] = 'Must be > 0';
        else if (c.rule === 'nonneg' && v < 0) errs[k] = 'Must be ≥ 0';
      }
    });
  }
  return errs;
}

export const num = (row: Row, key: string): number | null => parseNum(row[key]);
export const numOr = (row: Row, key: string, d: number): number => parseNum(row[key]) ?? d;

/** Positions along a line, merged like the backend does (relative tolerance). */
export function mergePositions(points: number[], span: number): number[] {
  const tol = 1e-9 * Math.max(span, 1e-12);
  const s = [...points].filter((p) => Number.isFinite(p)).sort((a, b) => a - b);
  const out: number[] = [];
  for (const p of s) if (!out.length || p - out[out.length - 1] > tol) out.push(p);
  return out;
}

export const nearestIndex = (xs: number[], x: number) => {
  let best = 0;
  xs.forEach((v, i) => {
    if (Math.abs(v - x) < Math.abs(xs[best] - x)) best = i;
  });
  return best;
};

export const nextId = (rows: Row[]) => String(rows.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1);

export const loadLabel = (v: number, unit: string) => `${fmt(Math.abs(v), 4)} ${unit}`;

export function dimsAlong(xs: number[], y: number, offset: number, unit: string) {
  const dims = [];
  for (let i = 0; i < xs.length - 1; i++) {
    const L = xs[i + 1] - xs[i];
    if (L <= 0) continue;
    dims.push({ a: [xs[i], y] as [number, number], b: [xs[i + 1], y] as [number, number], offset, label: `${fmt(L, 4)} ${unit}` });
  }
  return dims;
}

export function cloneModel(m: Model): Model {
  return JSON.parse(JSON.stringify(m)) as Model;
}

/** Map a backend issue path such as "supports.1.x" straight onto the same table cell. */
export function directIssue(field: string, tables: TableSpec[], aliases: Record<string, string> = {}): string | null {
  const parts = field.split('.');
  if (parts.length >= 3) {
    const [t, r, c] = parts;
    const spec = tables.find((x) => x.key === t);
    if (spec) {
      const col = aliases[`${t}.${c}`] ?? c;
      if (spec.cols.some((x) => x.key === col)) return cellKey(t, Number(r), col);
      return `${t}.${r}.row`;
    }
  }
  if (parts.length === 2 && tables.some((x) => x.key === parts[0])) return `${parts[0]}.${parts[1]}.row`;
  return null;
}

export type { ColSpec };
