import { fmt } from '../lib/format';
import { DEFAULT_UNITS, dimLabel, requestUnits, smallToLength, type Units } from '../lib/units';
import { cellKey, directIssue, dimsAlong, loadLabel, mergePositions, nearestIndex, nextId, num, numOr, opt, solveOptions, validateCells } from './common';
import type { Errors, Example, Model, ModuleDef, Row, SceneModel, TableSpec } from './types';

const tables: TableSpec[] = [
  {
    key: 'materials',
    title: 'Materials',
    minRows: 1,
    cols: [
      { key: 'id', label: 'ID', kind: 'int', rule: 'pos', width: 44 },
      { key: 'E', label: 'E', dim: 'modulus', kind: 'num', rule: 'pos' },
      { key: 'alpha', label: 'α (1/°C)', kind: 'num', optional: true, rule: 'any' },
      { key: 'density', label: 'ρ (kg/m³)', kind: 'num', optional: true, rule: 'nonneg' },
    ],
    newRow: (rows) => ({ id: nextId(rows), E: '200', alpha: '', density: '' }),
  },
  {
    key: 'segments',
    title: 'Elements (segments)',
    minRows: 1,
    note: 'Leave “A end” blank for a uniform segment. “Elems” subdivides a segment.',
    cols: [
      { key: 'length', label: 'L', dim: 'length', kind: 'num', rule: 'pos' },
      { key: 'material', label: 'Mat', kind: 'ref', refTable: 'materials', width: 52 },
      { key: 'A_start', label: 'A', dim: 'area', kind: 'num', rule: 'pos' },
      { key: 'A_end', label: 'A end', dim: 'area', kind: 'num', rule: 'pos', optional: true, hint: 'taper' },
      { key: 'n', label: 'Elems', kind: 'int', rule: 'pos', width: 50 },
      { key: 'delta_T', label: 'ΔT (°C)', kind: 'num', optional: true, rule: 'any' },
    ],
    newRow: (rows, m) => ({
      length: rows.at(-1)?.length ?? '1',
      material: m.tables.materials?.[0]?.id ?? '1',
      A_start: rows.at(-1)?.A_end || rows.at(-1)?.A_start || '100',
      A_end: '',
      n: '1',
      delta_T: '',
    }),
  },
  {
    key: 'supports',
    title: 'Supports',
    minRows: 1,
    cols: [
      { key: 'x', label: 'x', dim: 'length', kind: 'num', rule: 'nonneg' },
      { key: 'type', label: 'Type', kind: 'select', options: opt('fixed', 'displacement', 'gap') },
      { key: 'value', label: 'δ / gap', dim: 'small', kind: 'num', rule: 'any', enabledIf: (r) => r.type !== 'fixed' },
      { key: 'direction', label: 'Wall side', kind: 'select', options: opt('+x', '-x'), enabledIf: (r) => r.type === 'gap' },
    ],
    newRow: () => ({ x: '0', type: 'fixed', value: '0', direction: '+x' }),
  },
  {
    key: 'point_loads',
    title: 'Point loads',
    note: 'P is positive in +x (tension at a free right end).',
    cols: [
      { key: 'x', label: 'x', dim: 'length', kind: 'num', rule: 'nonneg' },
      { key: 'P', label: 'P', dim: 'force', kind: 'num', rule: 'any' },
    ],
    newRow: () => ({ x: '0', P: '10' }),
  },
  {
    key: 'distributed_loads',
    title: 'Distributed axial loads',
    cols: [
      { key: 'x_start', label: 'x₁', dim: 'length', kind: 'num', rule: 'nonneg' },
      { key: 'x_end', label: 'x₂', dim: 'length', kind: 'num', rule: 'pos' },
      { key: 'q_start', label: 'q₁', dim: 'dist', kind: 'num', rule: 'any' },
      { key: 'q_end', label: 'q₂', dim: 'dist', kind: 'num', rule: 'any', optional: true },
    ],
    newRow: () => ({ x_start: '0', x_end: '1', q_start: '1', q_end: '' }),
  },
];

const scalars = [
  { key: 'selfWeight', label: 'Self-weight', kind: 'check' as const },
  { key: 'gravity', label: 'Gravity along', kind: 'select' as const, options: opt('+x', '-x') },
];

function totalLength(m: Model): number {
  return (m.tables.segments ?? []).reduce((s, r) => s + (num(r, 'length') ?? 0), 0);
}

function validate(m: Model): Errors {
  const errs = validateCells(m, tables, []);
  const L = totalLength(m);
  const tol = 1e-9 * L;
  const inside = (t: string, c: string) =>
    (m.tables[t] ?? []).forEach((r, i) => {
      const v = num(r, c);
      if (v !== null && (v < -tol || v > L + tol)) errs[cellKey(t, i, c)] ??= `Outside bar (0–${fmt(L)})`;
    });
  inside('supports', 'x');
  inside('point_loads', 'x');
  inside('distributed_loads', 'x_start');
  inside('distributed_loads', 'x_end');
  (m.tables.distributed_loads ?? []).forEach((r, i) => {
    const a = num(r, 'x_start'), b = num(r, 'x_end');
    if (a !== null && b !== null && b <= a) errs[cellKey('distributed_loads', i, 'x_end')] ??= 'Must exceed x₁';
  });
  (m.tables.supports ?? []).forEach((r, i) => {
    if (r.type === 'gap' && (num(r, 'value') ?? 0) < 0) errs[cellKey('supports', i, 'value')] ??= 'Gap must be ≥ 0';
  });
  const ids = (m.tables.materials ?? []).map((r) => r.id);
  ids.forEach((id, i) => {
    if (ids.indexOf(id) !== i) errs[cellKey('materials', i, 'id')] = 'Duplicate ID';
  });
  return errs;
}

function buildRequest(m: Model) {
  const mats = new Map((m.tables.materials ?? []).map((r) => [r.id, r]));
  const segments = (m.tables.segments ?? []).map((r) => {
    const mat = mats.get(r.material) ?? {};
    const A1 = num(r, 'A_start');
    const A2 = num(r, 'A_end');
    const area = A2 === null || A2 === A1 ? { A: A1 } : { A_start: A1, A_end: A2 };
    return {
      length: num(r, 'length'),
      E: num(mat, 'E'),
      ...area,
      n_elements: numOr(r, 'n', 1),
      alpha: numOr(mat, 'alpha', 0),
      delta_T: numOr(r, 'delta_T', 0),
      density: numOr(mat, 'density', 0),
    };
  });
  const supports = (m.tables.supports ?? []).map((r) => {
    if (r.type === 'gap') return { x: num(r, 'x'), type: 'gap', gap: num(r, 'value'), direction: r.direction };
    if (r.type === 'displacement') return { x: num(r, 'x'), type: 'displacement', value: num(r, 'value') };
    return { x: num(r, 'x'), type: 'fixed' };
  });
  return {
    ...requestUnits(m.units),
    options: solveOptions(m),
    segments,
    point_loads: (m.tables.point_loads ?? []).map((r) => ({ x: num(r, 'x'), P: num(r, 'P') })),
    distributed_loads: (m.tables.distributed_loads ?? []).map((r) => ({
      x_start: num(r, 'x_start'), x_end: num(r, 'x_end'), q_start: num(r, 'q_start'), q_end: num(r, 'q_end'),
    })),
    self_weight: m.scalars.selfWeight === '1' ? { enabled: true, direction: m.scalars.gravity || '+x', g: 9.81 } : null,
    supports,
  };
}

function mapIssue(field: string): string | null {
  const p = field.split('.');
  if (p[0] === 'segments' && ['E', 'alpha', 'density'].includes(p[2])) return cellKey('segments', Number(p[1]), 'material');
  if (p[0] === 'segments' && p[2] === 'n_elements') return cellKey('segments', Number(p[1]), 'n');
  return directIssue(field, tables, { 'segments.A': 'A_start', 'supports.gap': 'value' });
}

function scene(m: Model): SceneModel {
  const segs = (m.tables.segments ?? []).map((r) => ({
    L: Math.max(num(r, 'length') ?? 0, 0),
    A1: num(r, 'A_start') ?? 0,
    A2: num(r, 'A_end') ?? num(r, 'A_start') ?? 0,
    n: Math.max(1, Math.min(200, Math.round(num(r, 'n') ?? 1))),
  })).filter((s) => s.L > 0);
  let x0 = 0;
  const segX = segs.map((s) => {
    const a = x0;
    x0 += s.L;
    return { ...s, a, b: x0 };
  });
  const L = x0;
  const base: SceneModel = {
    kind: 'axial', nodes: [], elements: [], supports: [], pointLoads: [], moments: [], distLoads: [], dims: [],
    span: L || 1, lengthUnit: m.units.length,
  };
  if (L <= 0) return base;
  const pts = [0, L];
  segX.forEach((s) => {
    for (let k = 0; k <= s.n; k++) pts.push(s.a + (s.L * k) / s.n);
  });
  const inBar = (x: number | null): x is number => x !== null && x >= -1e-9 * L && x <= L * (1 + 1e-9);
  (m.tables.point_loads ?? []).forEach((r) => inBar(num(r, 'x')) && pts.push(num(r, 'x')!));
  (m.tables.supports ?? []).forEach((r) => inBar(num(r, 'x')) && pts.push(num(r, 'x')!));
  (m.tables.distributed_loads ?? []).forEach((r) => {
    if (inBar(num(r, 'x_start'))) pts.push(num(r, 'x_start')!);
    if (inBar(num(r, 'x_end'))) pts.push(num(r, 'x_end')!);
  });
  const xs = mergePositions(pts, L);
  base.nodes = xs.map((x, i) => ({ label: String(i + 1), x, y: 0 }));
  for (let e = 0; e < xs.length - 1; e++) {
    const mid = (xs[e] + xs[e + 1]) / 2;
    const s = segX.find((q) => mid >= q.a && mid <= q.b) ?? segX[0];
    const Aa = s.A1 + ((s.A2 - s.A1) * (xs[e] - s.a)) / s.L;
    const Ab = s.A1 + ((s.A2 - s.A1) * (xs[e + 1] - s.a)) / s.L;
    base.elements.push({ id: e + 1, i: e, j: e + 1, area: Math.max((Aa + Ab) / 2, 0) });
  }
  const s2l = smallToLength(m.units);
  (m.tables.supports ?? []).forEach((r) => {
    const x = num(r, 'x');
    if (!inBar(x)) return;
    const node = nearestIndex(xs, x);
    const side = x <= 1e-9 * L ? -1 : x >= L * (1 - 1e-9) ? 1 : 0;
    if (r.type === 'gap') {
      const g = num(r, 'value') ?? 0;
      base.supports.push({ node, type: 'gap', gap: g * s2l, side: r.direction === '-x' ? -1 : 1, label: `gap ${fmt(g)} ${m.units.small}` });
    } else if (r.type === 'displacement') {
      base.supports.push({ node, type: 'wall', side: side || -1, label: `δ = ${fmt(num(r, 'value') ?? 0)} ${m.units.small}` });
    } else {
      base.supports.push({ node, type: 'wall', side: side || -1 });
    }
  });
  (m.tables.point_loads ?? []).forEach((r) => {
    const x = num(r, 'x'), P = num(r, 'P');
    if (!inBar(x) || P === null || P === 0) return;
    base.pointLoads.push({ node: nearestIndex(xs, x), fx: P, fy: 0, label: loadLabel(P, m.units.force) });
  });
  (m.tables.distributed_loads ?? []).forEach((r) => {
    const a = num(r, 'x_start'), b = num(r, 'x_end'), q1 = num(r, 'q_start');
    if (!inBar(a) || !inBar(b) || q1 === null || b <= a) return;
    const q2 = num(r, 'q_end') ?? q1;
    base.distLoads.push({ x1: a, x2: b, w1: q1, w2: q2, axial: true,
      label: q1 === q2 ? `q = ${fmt(q1)} ${dimLabel('dist', m.units)}` : `q = ${fmt(q1)} → ${fmt(q2)} ${dimLabel('dist', m.units)}` });
  });
  if (m.scalars.selfWeight === '1') {
    const sign = m.scalars.gravity === '-x' ? -1 : 1;
    base.distLoads.push({ x1: 0, x2: L, w1: sign, w2: sign, axial: true, label: `self-weight (g ${m.scalars.gravity || '+x'})` });
  }
  const bounds = mergePositions([0, ...segX.map((s) => s.b)], L);
  base.dims = dimsAlong(bounds, 0, -1, m.units.length);
  return base;
}

const formulas: Record<number, string[]> = {
  1: ['\\text{2-node bar element, 1 DOF per node: } u_i,\\; u_j'],
  3: [
    '[k^{(e)}] = \\dfrac{A_e E_e}{L_e}\\begin{bmatrix}1 & -1\\\\ -1 & 1\\end{bmatrix}',
    '\\{f_q\\} = \\dfrac{L}{6}\\begin{Bmatrix}2q_i + q_j\\\\ q_i + 2q_j\\end{Bmatrix},\\qquad \\{f_T\\} = EA\\alpha\\Delta T\\begin{Bmatrix}-1\\\\ 1\\end{Bmatrix}',
  ],
  4: ['[K] = \\sum_e [k^{(e)}],\\qquad \\{F\\} = \\{P\\} + \\sum_e \\{f_{eq}^{(e)}\\}'],
  5: ['u_p = a_p \\;\\text{(restrained DOFs)}'],
  6: ['[K_{ff}]\\{u_f\\} = \\{F_f\\} - [K_{fp}]\\{a\\}'],
  7: ['\\{u_f\\} = [K_{ff}]^{-1}\\left(\\{F_f\\} - [K_{fp}]\\{a\\}\\right)'],
  8: ['\\varepsilon = \\dfrac{u_j - u_i}{L},\\quad \\sigma = E(\\varepsilon - \\alpha\\Delta T),\\quad \\{f\\} = [k]\\{q\\} - \\{f_{eq}\\}'],
  9: ['\\{R\\} = [K]\\{u\\} - \\{F\\}'],
  10: ['\\textstyle\\sum F_x = \\sum P + \\sum R = 0'],
};

function model(units: Partial<Units>, tablesData: Record<string, Row[]>, sc: Record<string, string> = {}): Model {
  return {
    units: { ...DEFAULT_UNITS, ...units },
    bcMethod: 'elimination',
    scalars: { selfWeight: '0', gravity: '+x', ...sc },
    tables: { materials: [], segments: [], supports: [], point_loads: [], distributed_loads: [], ...tablesData },
  };
}

const steel = (id = '1', extra: Partial<Row> = {}): Row => ({ id, E: '200', alpha: '', density: '', ...extra });

const examples: Example[] = [
  {
    name: 'Stepped bar (Test A)',
    description: 'A1 = 400 mm², A2 = 200 mm², 20 kN at the free end',
    model: model({ length: 'mm', force: 'kN', modulus: 'GPa', area: 'mm2', small: 'mm' }, {
      materials: [steel()],
      segments: [
        { length: '500', material: '1', A_start: '400', A_end: '', n: '1', delta_T: '' },
        { length: '500', material: '1', A_start: '200', A_end: '', n: '1', delta_T: '' },
      ],
      supports: [{ x: '0', type: 'fixed', value: '0', direction: '+x' }],
      point_loads: [{ x: '1000', P: '20' }],
    }),
  },
  {
    name: 'Gap to a rigid wall',
    description: '50 kN at mid-length, 1 mm gap at the right end (gap closes)',
    model: model({ length: 'm', force: 'kN', modulus: 'GPa', area: 'mm2', small: 'mm' }, {
      materials: [steel()],
      segments: [{ length: '1', material: '1', A_start: '100', A_end: '', n: '2', delta_T: '' }],
      supports: [
        { x: '0', type: 'fixed', value: '0', direction: '+x' },
        { x: '1', type: 'gap', value: '1', direction: '+x' },
      ],
      point_loads: [{ x: '0.5', P: '50' }],
    }),
  },
  {
    name: 'Tapered bar',
    description: 'Area 2000 → 1000 mm² over 1 m, 8 elements, 100 kN pull',
    model: model({ length: 'm', force: 'kN', modulus: 'GPa', area: 'mm2', small: 'mm' }, {
      materials: [steel()],
      segments: [{ length: '1', material: '1', A_start: '2000', A_end: '1000', n: '8', delta_T: '' }],
      supports: [{ x: '0', type: 'fixed', value: '0', direction: '+x' }],
      point_loads: [{ x: '1', P: '100' }],
    }),
  },
  {
    name: 'Thermal stress, fixed–fixed',
    description: 'Steel and aluminium segments heated by 40 °C between rigid walls',
    model: model({ length: 'mm', force: 'kN', modulus: 'GPa', area: 'mm2', small: 'mm' }, {
      materials: [steel('1', { alpha: '12e-6' }), { id: '2', E: '70', alpha: '23e-6', density: '' }],
      segments: [
        { length: '300', material: '1', A_start: '600', A_end: '', n: '1', delta_T: '40' },
        { length: '200', material: '2', A_start: '900', A_end: '', n: '1', delta_T: '40' },
      ],
      supports: [
        { x: '0', type: 'fixed', value: '0', direction: '+x' },
        { x: '500', type: 'fixed', value: '0', direction: '+x' },
      ],
    }),
  },
  {
    name: 'Hanging bar, self-weight',
    description: '10 m steel bar hanging from the top, gravity along +x',
    model: model({ length: 'm', force: 'kN', modulus: 'GPa', area: 'mm2', small: 'mm' }, {
      materials: [steel('1', { density: '7850' })],
      segments: [{ length: '10', material: '1', A_start: '1000', A_end: '', n: '4', delta_T: '' }],
      supports: [{ x: '0', type: 'fixed', value: '0', direction: '+x' }],
    }, { selfWeight: '1', gravity: '+x' }),
  },
  {
    name: 'Distributed axial load',
    description: 'Fixed–free bar with a uniform 5 kN/m axial load plus a 4 kN end load',
    model: model({ length: 'm', force: 'kN', modulus: 'GPa', area: 'mm2', small: 'mm' }, {
      materials: [steel()],
      segments: [{ length: '2', material: '1', A_start: '250', A_end: '', n: '2', delta_T: '' }],
      supports: [{ x: '0', type: 'fixed', value: '0', direction: '+x' }],
      point_loads: [{ x: '2', P: '4' }],
      distributed_loads: [{ x_start: '0', x_end: '2', q_start: '5', q_end: '' }],
    }),
  },
];

export const axialModule: ModuleDef = {
  kind: 'axial',
  title: 'Axial Bar',
  tagline: 'Stepped, tapered and thermal bars with gaps',
  scalars,
  tables,
  defaultModel: () => JSON.parse(JSON.stringify(examples[0].model)) as Model,
  examples,
  validate,
  buildRequest,
  mapIssue,
  scene,
  formulas,
};

export { totalLength };
