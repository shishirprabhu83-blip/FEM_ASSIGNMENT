import { fmt } from '../lib/format';
import { DEFAULT_UNITS, requestUnits, type Units } from '../lib/units';
import { cellKey, directIssue, mergePositions, nextId, num, opt, solveOptions, validateCells } from './common';
import type { Errors, Example, Model, ModuleDef, Row, SceneDim, SceneModel, TableSpec } from './types';

const UX = ['pin', 'roller_y', 'displacement'];
const UY = ['pin', 'roller_x', 'displacement'];

const tables: TableSpec[] = [
  {
    key: 'materials',
    title: 'Materials',
    minRows: 1,
    cols: [
      { key: 'id', label: 'ID', kind: 'int', rule: 'pos', width: 44 },
      { key: 'E', label: 'E', dim: 'modulus', kind: 'num', rule: 'pos' },
      { key: 'alpha', label: 'α (1/°C)', kind: 'num', rule: 'any', optional: true },
    ],
    newRow: (rows) => ({ id: nextId(rows), E: '200', alpha: '' }),
  },
  {
    key: 'nodes',
    title: 'Nodes',
    minRows: 2,
    cols: [
      { key: 'id', label: 'ID', kind: 'int', rule: 'pos', width: 44 },
      { key: 'x', label: 'x', dim: 'length', kind: 'num', rule: 'any' },
      { key: 'y', label: 'y', dim: 'length', kind: 'num', rule: 'any' },
    ],
    newRow: (rows) => ({ id: nextId(rows), x: String((num(rows.at(-1) ?? {}, 'x') ?? -1) + 1), y: rows.at(-1)?.y ?? '0' }),
  },
  {
    key: 'members',
    title: 'Elements (members)',
    minRows: 1,
    cols: [
      { key: 'id', label: 'ID', kind: 'int', rule: 'pos', width: 44 },
      { key: 'start', label: 'i', kind: 'ref', refTable: 'nodes', width: 50 },
      { key: 'end', label: 'j', kind: 'ref', refTable: 'nodes', width: 50 },
      { key: 'material', label: 'Mat', kind: 'ref', refTable: 'materials', width: 50 },
      { key: 'A', label: 'A', dim: 'area', kind: 'num', rule: 'pos' },
      { key: 'delta_T', label: 'ΔT (°C)', kind: 'num', rule: 'any', optional: true },
    ],
    newRow: (rows, m) => ({
      id: nextId(rows),
      start: m.tables.nodes?.[0]?.id ?? '1',
      end: m.tables.nodes?.[1]?.id ?? '2',
      material: rows.at(-1)?.material ?? m.tables.materials?.[0]?.id ?? '1',
      A: rows.at(-1)?.A ?? '500',
      delta_T: '',
    }),
  },
  {
    key: 'supports',
    title: 'Supports',
    minRows: 1,
    note: 'roller_x rolls along x (uy = 0); roller_y rolls along y (ux = 0); angle = rolling surface from +x.',
    cols: [
      { key: 'node', label: 'Node', kind: 'ref', refTable: 'nodes', width: 54 },
      { key: 'type', label: 'Type', kind: 'select', options: opt('pin', 'roller_x', 'roller_y', 'inclined_roller', 'displacement') },
      { key: 'angle', label: 'Angle°', kind: 'num', rule: 'any', enabledIf: (r) => r.type === 'inclined_roller' },
      { key: 'ux', label: 'ux', dim: 'small', kind: 'num', rule: 'any', optional: true, enabledIf: (r) => UX.includes(r.type) },
      { key: 'uy', label: 'uy', dim: 'small', kind: 'num', rule: 'any', optional: true, enabledIf: (r) => UY.includes(r.type) },
    ],
    newRow: (_rows, m) => ({ node: m.tables.nodes?.[0]?.id ?? '1', type: 'pin', angle: '30', ux: '', uy: '' }),
  },
  {
    key: 'loads',
    title: 'Nodal loads',
    cols: [
      { key: 'node', label: 'Node', kind: 'ref', refTable: 'nodes', width: 54 },
      { key: 'Fx', label: 'Fx', dim: 'force', kind: 'num', rule: 'any', optional: true },
      { key: 'Fy', label: 'Fy', dim: 'force', kind: 'num', rule: 'any', optional: true },
    ],
    newRow: (_rows, m) => ({ node: m.tables.nodes?.at(-1)?.id ?? '1', Fx: '', Fy: '-10' }),
  },
];

function validate(m: Model): Errors {
  const errs = validateCells(m, tables, []);
  const dupes = (t: string, c: string, msg: string) => {
    const vals = (m.tables[t] ?? []).map((r) => r[c]);
    vals.forEach((v, i) => {
      if (v !== '' && vals.indexOf(v) !== i) errs[cellKey(t, i, c)] ??= msg;
    });
  };
  dupes('nodes', 'id', 'Duplicate ID');
  dupes('members', 'id', 'Duplicate ID');
  dupes('materials', 'id', 'Duplicate ID');
  dupes('supports', 'node', 'Node already supported');
  const nodes = m.tables.nodes ?? [];
  nodes.forEach((a, i) => {
    const j = nodes.findIndex((b, k) => k < i && num(a, 'x') !== null && num(a, 'x') === num(b, 'x') && num(a, 'y') === num(b, 'y'));
    if (j >= 0) errs[cellKey('nodes', i, 'x')] ??= `Same point as node ${nodes[j].id}`;
  });
  (m.tables.members ?? []).forEach((r, i) => {
    if (r.start && r.start === r.end) errs[cellKey('members', i, 'end')] ??= 'Zero length (i = j)';
  });
  (m.tables.supports ?? []).forEach((r, i) => {
    if (r.type === 'displacement' && num(r, 'ux') === null && num(r, 'uy') === null) errs[cellKey('supports', i, 'ux')] ??= 'Give ux and/or uy';
  });
  return errs;
}

function buildRequest(m: Model) {
  const mats = new Map((m.tables.materials ?? []).map((r) => [r.id, r]));
  return {
    ...requestUnits(m.units),
    options: solveOptions(m),
    nodes: (m.tables.nodes ?? []).map((r) => ({ id: num(r, 'id'), x: num(r, 'x'), y: num(r, 'y') })),
    members: (m.tables.members ?? []).map((r) => {
      const mat = mats.get(r.material) ?? {};
      return {
        id: num(r, 'id'), start: num(r, 'start'), end: num(r, 'end'), E: num(mat, 'E'), A: num(r, 'A'),
        alpha: num(mat, 'alpha') ?? 0, delta_T: num(r, 'delta_T') ?? 0,
      };
    }),
    loads: (m.tables.loads ?? []).map((r) => ({ node: num(r, 'node'), Fx: num(r, 'Fx') ?? 0, Fy: num(r, 'Fy') ?? 0 })),
    supports: (m.tables.supports ?? []).map((r) => {
      const s: Record<string, unknown> = { node: num(r, 'node'), type: r.type };
      if (r.type === 'inclined_roller') s.angle_deg = num(r, 'angle');
      if (UX.includes(r.type) && num(r, 'ux') !== null) s.ux = num(r, 'ux');
      if (UY.includes(r.type) && num(r, 'uy') !== null) s.uy = num(r, 'uy');
      return s;
    }),
  };
}

function mapIssue(field: string): string | null {
  const p = field.split('.');
  if (p[0] === 'members' && ['E', 'alpha'].includes(p[2])) return cellKey('members', Number(p[1]), 'material');
  return directIssue(field, tables, { 'supports.angle_deg': 'angle' });
}

function scene(m: Model): SceneModel {
  const nodes = (m.tables.nodes ?? [])
    .map((r) => ({ id: r.id, x: num(r, 'x'), y: num(r, 'y') }))
    .filter((n): n is { id: string; x: number; y: number } => n.x !== null && n.y !== null && n.id !== '');
  const idx = new Map(nodes.map((n, i) => [n.id, i]));
  const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y);
  const w = xs.length ? Math.max(...xs) - Math.min(...xs) : 0;
  const h = ys.length ? Math.max(...ys) - Math.min(...ys) : 0;
  const base: SceneModel = {
    kind: 'truss',
    nodes: nodes.map((n) => ({ label: n.id, x: n.x, y: n.y })),
    elements: [], supports: [], pointLoads: [], moments: [], distLoads: [], dims: [],
    span: Math.max(w, h) || 1, lengthUnit: m.units.length,
  };
  (m.tables.members ?? []).forEach((r, k) => {
    const i = idx.get(r.start), j = idx.get(r.end);
    if (i === undefined || j === undefined || i === j) return;
    base.elements.push({ id: num(r, 'id') ?? k + 1, i, j, area: num(r, 'A') ?? 0 });
  });
  (m.tables.supports ?? []).forEach((r) => {
    const node = idx.get(r.node);
    if (node === undefined) return;
    const dx = num(r, 'ux'), dy = num(r, 'uy');
    const lab = [dx ? `ux = ${fmt(dx)}` : '', dy ? `uy = ${fmt(dy)}` : ''].filter(Boolean).join(', ');
    if (r.type === 'pin' || r.type === 'displacement') base.supports.push({ node, type: 'pin', label: lab ? `${lab} ${m.units.small}` : undefined });
    else if (r.type === 'roller_x') base.supports.push({ node, type: 'roller', angle: 0 });
    else if (r.type === 'roller_y') base.supports.push({ node, type: 'roller', angle: -90 });
    else base.supports.push({ node, type: 'roller', angle: num(r, 'angle') ?? 0, label: `${fmt(num(r, 'angle') ?? 0)}°` });
  });
  (m.tables.loads ?? []).forEach((r) => {
    const node = idx.get(r.node);
    const fx = num(r, 'Fx') ?? 0, fy = num(r, 'Fy') ?? 0;
    if (node === undefined || (fx === 0 && fy === 0)) return;
    const parts = [fx ? `Fx ${fmt(fx)}` : '', fy ? `Fy ${fmt(fy)}` : ''].filter(Boolean).join(', ');
    base.pointLoads.push({ node, fx, fy, label: `${parts} ${m.units.force}` });
  });
  if (nodes.length >= 2) {
    const ux = mergePositions(xs, w || 1);
    const uy = mergePositions(ys, h || 1);
    const yMin = Math.min(...ys), xMin = Math.min(...xs);
    const dims: SceneDim[] = [];
    for (let i = 0; i < ux.length - 1; i++)
      dims.push({ a: [ux[i], yMin], b: [ux[i + 1], yMin], offset: -1, label: `${fmt(ux[i + 1] - ux[i])} ${m.units.length}` });
    for (let i = 0; i < uy.length - 1; i++)
      dims.push({ a: [xMin, uy[i]], b: [xMin, uy[i + 1]], offset: 1, label: `${fmt(uy[i + 1] - uy[i])} ${m.units.length}` });
    base.dims = dims;
  }
  return base;
}

const formulas: Record<number, string[]> = {
  1: ['\\text{2-node truss element, 2 DOF per node: } u_x,\\ u_y'],
  2: ['l = \\dfrac{x_j - x_i}{L},\\quad m = \\dfrac{y_j - y_i}{L},\\quad L = \\sqrt{(x_j-x_i)^2 + (y_j-y_i)^2}'],
  3: [
    '[k] = \\dfrac{AE}{L}\\begin{bmatrix}l^2 & lm & -l^2 & -lm\\\\ lm & m^2 & -lm & -m^2\\\\ -l^2 & -lm & l^2 & lm\\\\ -lm & -m^2 & lm & m^2\\end{bmatrix}',
    '\\{f_T\\} = EA\\alpha\\Delta T\\begin{Bmatrix}-l & -m & l & m\\end{Bmatrix}^T',
  ],
  4: ['[K] = \\sum_e [k^{(e)}],\\qquad \\{F\\} = \\{F_{nodal}\\} + \\sum_e \\{f_T^{(e)}\\}'],
  5: ['u_p = a_p;\\quad \\text{inclined roller: } [K\'] = [T][K][T]^T,\\ u\'_n = 0'],
  6: ['[K_{ff}]\\{u_f\\} = \\{F_f\\} - [K_{fp}]\\{a\\}'],
  7: ['\\{u_f\\} = [K_{ff}]^{-1}\\left(\\{F_f\\} - [K_{fp}]\\{a\\}\\right)'],
  8: ['N = \\dfrac{AE}{L}\\begin{bmatrix}-l & -m & l & m\\end{bmatrix}\\{d\\} - EA\\alpha\\Delta T,\\quad \\sigma = \\dfrac{N}{A},\\quad \\varepsilon = \\dfrac{\\Delta L}{L}'],
  9: ['\\{R\\} = [K]\\{u\\} - \\{F\\}'],
  10: ['\\textstyle\\sum F_x = 0,\\quad \\sum F_y = 0,\\quad \\sum M_O = 0'],
};

function model(units: Partial<Units>, t: Record<string, Row[]>): Model {
  return {
    units: { ...DEFAULT_UNITS, ...units },
    bcMethod: 'elimination',
    scalars: {},
    tables: { materials: [{ id: '1', E: '200', alpha: '' }], nodes: [], members: [], supports: [], loads: [], ...t },
  };
}
const N = (id: number, x: number, y: number): Row => ({ id: String(id), x: String(x), y: String(y) });
const M = (id: number, a: number, b: number, A = '500', o: Partial<Row> = {}): Row =>
  ({ id: String(id), start: String(a), end: String(b), material: '1', A, delta_T: '', ...o });
const S = (node: number, type: string, o: Partial<Row> = {}): Row => ({ node: String(node), type, angle: '', ux: '', uy: '', ...o });
const L = (node: number, Fx: string, Fy: string): Row => ({ node: String(node), Fx, Fy });
const U = { length: 'm' as const, force: 'kN' as const, modulus: 'GPa' as const, area: 'mm2' as const, small: 'mm' as const };

const pratt = () => {
  const nodes = [N(1, 0, 0), N(2, 3, 0), N(3, 6, 0), N(4, 9, 0), N(5, 12, 0), N(6, 3, 3), N(7, 6, 3), N(8, 9, 3)];
  const pairs = [[1, 2], [2, 3], [3, 4], [4, 5], [6, 7], [7, 8], [1, 6], [8, 5], [2, 6], [3, 7], [4, 8], [6, 3], [8, 3]];
  return model(U, {
    nodes,
    members: pairs.map(([a, b], k) => M(k + 1, a, b, k < 6 ? '1200' : '800')),
    supports: [S(1, 'pin'), S(5, 'roller_x')],
    loads: [L(2, '', '-20'), L(3, '', '-30'), L(4, '', '-20')],
  });
};

const examples: Example[] = [
  {
    name: 'Two-bar truss (Test D)',
    description: 'Nodes 1 and 2 pinned, 30 kN down at node 3',
    model: model(U, {
      nodes: [N(1, 0, 0), N(2, 0, 3), N(3, 4, 0)],
      members: [M(1, 1, 3), M(2, 2, 3)],
      supports: [S(1, 'pin'), S(2, 'pin')],
      loads: [L(3, '', '-30')],
    }),
  },
  { name: 'Pratt bridge truss', description: '4 panels × 3 m, pin + roller, three deck loads', model: pratt() },
  {
    name: 'Roof truss on inclined roller',
    description: 'Right support rolls on a 30° surface; wind and gravity loads',
    model: model(U, {
      nodes: [N(1, 0, 0), N(2, 4, 0), N(3, 8, 0), N(4, 2, 1.5), N(5, 4, 3), N(6, 6, 1.5)],
      members: [M(1, 1, 2), M(2, 2, 3), M(3, 1, 4), M(4, 4, 5), M(5, 5, 6), M(6, 6, 3), M(7, 2, 4), M(8, 2, 5), M(9, 2, 6)],
      supports: [S(1, 'pin'), S(3, 'inclined_roller', { angle: '30' })],
      loads: [L(4, '4', '-10'), L(5, '0', '-15'), L(6, '0', '-10')],
    }),
  },
  {
    name: 'Zero-force members',
    description: 'Unloaded joint with two non-collinear members',
    model: model(U, {
      nodes: [N(1, 0, 0), N(2, 4, 0), N(3, 4, 3), N(4, 8, 0)],
      members: [M(1, 1, 2), M(2, 2, 3), M(3, 1, 3), M(4, 2, 4), M(5, 3, 4)],
      supports: [S(1, 'pin'), S(4, 'roller_x')],
      loads: [L(2, '', '-40')],
    }),
  },
  {
    name: 'Heated member (indeterminate)',
    description: 'Three bars meeting at one joint; the middle bar is heated 50 °C',
    model: model(U, {
      materials: [{ id: '1', E: '200', alpha: '12e-6' }],
      nodes: [N(1, 0, 3), N(2, 2, 3), N(3, 4, 3), N(4, 2, 0)],
      members: [M(1, 1, 4, '400'), M(2, 2, 4, '400', { delta_T: '50' }), M(3, 3, 4, '400')],
      supports: [S(1, 'pin'), S(2, 'pin'), S(3, 'pin')],
      loads: [L(4, '', '-25')],
    }),
  },
];

export const trussModule: ModuleDef = {
  kind: 'truss',
  title: 'Truss',
  tagline: '2D pin-jointed trusses, inclined rollers and temperature',
  scalars: [],
  tables,
  defaultModel: () => JSON.parse(JSON.stringify(examples[0].model)) as Model,
  examples,
  validate,
  buildRequest,
  mapIssue,
  scene,
  formulas,
};
