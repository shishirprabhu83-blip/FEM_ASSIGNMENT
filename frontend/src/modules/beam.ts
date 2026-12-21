import { fmt } from '../lib/format';
import { DEFAULT_UNITS, dimLabel, requestUnits, smallToLength, type Units } from '../lib/units';
import { cellKey, directIssue, dimsAlong, loadLabel, mergePositions, nearestIndex, num, opt, solveOptions, validateCells } from './common';
import type { Errors, Example, Model, ModuleDef, Row, SceneModel, TableSpec } from './types';

const SETTLE = ['fixed', 'pinned', 'roller', 'settlement'];

const tables: TableSpec[] = [
  {
    key: 'sections',
    title: 'Elements & material (sections)',
    minRows: 1,
    note: 'Give E and I, or EI. I and y top/bottom give bending stress. Blank x end = beam end.',
    cols: [
      { key: 'x_start', label: 'x₁', dim: 'length', kind: 'num', rule: 'nonneg', optional: true },
      { key: 'x_end', label: 'x₂', dim: 'length', kind: 'num', rule: 'pos', optional: true },
      { key: 'E', label: 'E', dim: 'modulus', kind: 'num', rule: 'pos', optional: true },
      { key: 'I', label: 'I', dim: 'inertia', kind: 'num', rule: 'pos', optional: true },
      { key: 'EI', label: 'EI', dim: 'EI', kind: 'num', rule: 'pos', optional: true },
      { key: 'y_top', label: 'y top', dim: 'small', kind: 'num', rule: 'pos', optional: true },
      { key: 'y_bottom', label: 'y bot', dim: 'small', kind: 'num', rule: 'pos', optional: true },
    ],
    newRow: (rows) => ({ ...(rows.at(-1) ?? { E: '200', I: '1e8', EI: '', y_top: '', y_bottom: '' }), x_start: rows.at(-1)?.x_end ?? '0', x_end: '' }),
  },
  {
    key: 'supports',
    title: 'Supports',
    minRows: 1,
    cols: [
      { key: 'x', label: 'x', dim: 'length', kind: 'num', rule: 'nonneg' },
      { key: 'type', label: 'Type', kind: 'select', options: opt('fixed', 'pinned', 'roller', 'settlement', 'spring') },
      { key: 'settlement', label: 'Settle', dim: 'small', kind: 'num', rule: 'any', optional: true, enabledIf: (r) => SETTLE.includes(r.type) },
      { key: 'k_v', label: 'k_v', dim: 'kv', kind: 'num', rule: 'nonneg', optional: true, enabledIf: (r) => r.type === 'spring' },
      { key: 'k_theta', label: 'k_θ', dim: 'kt', kind: 'num', rule: 'nonneg', optional: true, enabledIf: (r) => r.type === 'spring' },
    ],
    newRow: () => ({ x: '0', type: 'pinned', settlement: '', k_v: '', k_theta: '' }),
  },
  {
    key: 'point_loads',
    title: 'Point loads',
    note: 'Upward positive: enter −10 for a 10-unit downward load.',
    cols: [
      { key: 'x', label: 'x', dim: 'length', kind: 'num', rule: 'nonneg' },
      { key: 'P', label: 'P (↑+)', dim: 'force', kind: 'num', rule: 'any' },
    ],
    newRow: () => ({ x: '0', P: '-10' }),
  },
  {
    key: 'point_moments',
    title: 'Point moments',
    cols: [
      { key: 'x', label: 'x', dim: 'length', kind: 'num', rule: 'nonneg' },
      { key: 'M', label: 'M (CCW+)', dim: 'moment', kind: 'num', rule: 'any' },
    ],
    newRow: () => ({ x: '0', M: '10' }),
  },
  {
    key: 'udls',
    title: 'UDL',
    cols: [
      { key: 'x_start', label: 'x₁', dim: 'length', kind: 'num', rule: 'nonneg' },
      { key: 'x_end', label: 'x₂', dim: 'length', kind: 'num', rule: 'pos' },
      { key: 'w', label: 'w (↑+)', dim: 'dist', kind: 'num', rule: 'any' },
    ],
    newRow: () => ({ x_start: '0', x_end: '1', w: '-10' }),
  },
  {
    key: 'uvls',
    title: 'UVL (linearly varying)',
    cols: [
      { key: 'x_start', label: 'x₁', dim: 'length', kind: 'num', rule: 'nonneg' },
      { key: 'x_end', label: 'x₂', dim: 'length', kind: 'num', rule: 'pos' },
      { key: 'w_start', label: 'w₁', dim: 'dist', kind: 'num', rule: 'any' },
      { key: 'w_end', label: 'w₂', dim: 'dist', kind: 'num', rule: 'any' },
    ],
    newRow: () => ({ x_start: '0', x_end: '1', w_start: '0', w_end: '-10' }),
  },
];

const scalars = [{ key: 'length', label: 'Beam length L', kind: 'num' as const, dim: 'length' as const, rule: 'pos' as const }];

function validate(m: Model): Errors {
  const errs = validateCells(m, tables, scalars);
  const L = num(m.scalars, 'length') ?? 0;
  const tol = 1e-9 * Math.max(L, 1e-12);
  const inside = (t: string, c: string) =>
    (m.tables[t] ?? []).forEach((r, i) => {
      const v = num(r, c);
      if (v !== null && L > 0 && (v < -tol || v > L + tol)) errs[cellKey(t, i, c)] ??= `Outside beam (0–${fmt(L)})`;
    });
  ['supports', 'point_loads', 'point_moments'].forEach((t) => inside(t, 'x'));
  ['udls', 'uvls', 'sections'].forEach((t) => {
    inside(t, 'x_start');
    inside(t, 'x_end');
    (m.tables[t] ?? []).forEach((r, i) => {
      const a = num(r, 'x_start') ?? 0, b = num(r, 'x_end') ?? (t === 'sections' ? L : null);
      if (b !== null && b <= a) errs[cellKey(t, i, 'x_end')] ??= 'Must exceed x₁';
    });
  });
  (m.tables.sections ?? []).forEach((r, i) => {
    const hasEI = num(r, 'EI') !== null;
    const hasEandI = num(r, 'E') !== null && num(r, 'I') !== null;
    if (!hasEI && !hasEandI) {
      if (num(r, 'E') === null) errs[cellKey('sections', i, 'E')] ??= 'Give E and I, or EI';
      if (num(r, 'I') === null) errs[cellKey('sections', i, 'I')] ??= 'Give E and I, or EI';
    }
    if (num(r, 'y_bottom') !== null && num(r, 'y_top') === null) errs[cellKey('sections', i, 'y_top')] ??= 'Needed with y bot';
  });
  (m.tables.supports ?? []).forEach((r, i) => {
    if (r.type === 'spring' && !((num(r, 'k_v') ?? 0) > 0 || (num(r, 'k_theta') ?? 0) > 0))
      errs[cellKey('supports', i, 'k_v')] ??= 'Spring needs k_v or k_θ > 0';
  });
  const xs = (m.tables.supports ?? []).map((r) => num(r, 'x'));
  xs.forEach((x, i) => {
    if (x !== null && xs.findIndex((y) => y !== null && Math.abs(y - x) <= tol) !== i) errs[cellKey('supports', i, 'x')] ??= 'Two supports here';
  });
  return errs;
}

function buildRequest(m: Model) {
  return {
    ...requestUnits(m.units),
    options: solveOptions(m),
    length: num(m.scalars, 'length'),
    sections: (m.tables.sections ?? []).map((r) => ({
      x_start: num(r, 'x_start') ?? 0,
      x_end: num(r, 'x_end'),
      E: num(r, 'E'),
      I: num(r, 'I'),
      EI: num(r, 'EI'),
      y_top: num(r, 'y_top'),
      y_bottom: num(r, 'y_bottom'),
    })),
    supports: (m.tables.supports ?? []).map((r) =>
      r.type === 'spring'
        ? { x: num(r, 'x'), type: 'spring', k_v: num(r, 'k_v'), k_theta: num(r, 'k_theta') }
        : { x: num(r, 'x'), type: r.type, settlement: num(r, 'settlement') ?? 0 },
    ),
    point_loads: (m.tables.point_loads ?? []).map((r) => ({ x: num(r, 'x'), P: num(r, 'P') })),
    point_moments: (m.tables.point_moments ?? []).map((r) => ({ x: num(r, 'x'), M: num(r, 'M') })),
    udls: (m.tables.udls ?? []).map((r) => ({ x_start: num(r, 'x_start'), x_end: num(r, 'x_end'), w: num(r, 'w') })),
    uvls: (m.tables.uvls ?? []).map((r) => ({
      x_start: num(r, 'x_start'), x_end: num(r, 'x_end'), w_start: num(r, 'w_start'), w_end: num(r, 'w_end'),
    })),
  };
}

function mapIssue(field: string): string | null {
  if (field === 'length') return 'scalar.length';
  return directIssue(field, tables);
}

function scene(m: Model): SceneModel {
  const L = num(m.scalars, 'length') ?? 0;
  const base: SceneModel = {
    kind: 'beam', nodes: [], elements: [], supports: [], pointLoads: [], moments: [], distLoads: [], dims: [],
    span: L > 0 ? L : 1, lengthUnit: m.units.length,
  };
  if (!(L > 0)) return base;
  const ok = (x: number | null): x is number => x !== null && x >= -1e-9 * L && x <= L * (1 + 1e-9);
  const s2l = smallToLength(m.units);
  const secs = (m.tables.sections ?? []).map((r) => ({
    a: num(r, 'x_start') ?? 0,
    b: num(r, 'x_end') ?? L,
    yt: num(r, 'y_top'),
    yb: num(r, 'y_bottom') ?? num(r, 'y_top'),
  }));
  const pts = [0, L];
  secs.forEach((s) => ok(s.a) && ok(s.b) && pts.push(s.a, s.b));
  ['supports', 'point_loads', 'point_moments'].forEach((t) => (m.tables[t] ?? []).forEach((r) => ok(num(r, 'x')) && pts.push(num(r, 'x')!)));
  ['udls', 'uvls'].forEach((t) =>
    (m.tables[t] ?? []).forEach((r) => {
      if (ok(num(r, 'x_start'))) pts.push(num(r, 'x_start')!);
      if (ok(num(r, 'x_end'))) pts.push(num(r, 'x_end')!);
    }),
  );
  const xs = mergePositions(pts, L);
  base.nodes = xs.map((x, i) => ({ label: String(i + 1), x, y: 0 }));
  for (let e = 0; e < xs.length - 1; e++) {
    const mid = (xs[e] + xs[e + 1]) / 2;
    const s = secs.find((q) => mid >= q.a && mid <= q.b);
    base.elements.push({
      id: e + 1, i: e, j: e + 1,
      yTop: s?.yt != null ? s.yt * s2l : null,
      yBot: s?.yb != null ? s.yb * s2l : null,
    });
  }
  const keyX = [0, L];
  (m.tables.supports ?? []).forEach((r) => {
    const x = num(r, 'x');
    if (!ok(x)) return;
    keyX.push(x);
    const node = nearestIndex(xs, x);
    const settle = num(r, 'settlement');
    const lab = settle ? `Δ = ${fmt(settle)} ${m.units.small}` : undefined;
    if (r.type === 'fixed') base.supports.push({ node, type: 'fixed', side: x <= 1e-9 * L ? -1 : x >= L * (1 - 1e-9) ? 1 : 0, label: lab });
    else if (r.type === 'spring')
      base.supports.push({ node, type: 'spring', label: [num(r, 'k_v') ? `k_v ${fmt(num(r, 'k_v')!)}` : '', num(r, 'k_theta') ? `k_θ ${fmt(num(r, 'k_theta')!)}` : ''].filter(Boolean).join(', ') });
    else base.supports.push({ node, type: r.type === 'roller' ? 'roller' : 'pin', label: lab });
  });
  (m.tables.point_loads ?? []).forEach((r) => {
    const x = num(r, 'x'), P = num(r, 'P');
    if (!ok(x) || !P) return;
    keyX.push(x);
    base.pointLoads.push({ node: nearestIndex(xs, x), fx: 0, fy: P, label: loadLabel(P, m.units.force) });
  });
  (m.tables.point_moments ?? []).forEach((r) => {
    const x = num(r, 'x'), M = num(r, 'M');
    if (!ok(x) || !M) return;
    keyX.push(x);
    base.moments.push({ node: nearestIndex(xs, x), m: M, label: `${fmt(Math.abs(M))} ${dimLabel('moment', m.units)} ${M > 0 ? '↺' : '↻'}` });
  });
  const du = dimLabel('dist', m.units);
  (m.tables.udls ?? []).forEach((r) => {
    const a = num(r, 'x_start'), b = num(r, 'x_end'), w = num(r, 'w');
    if (!ok(a) || !ok(b) || b <= a || !w) return;
    keyX.push(a, b);
    base.distLoads.push({ x1: a, x2: b, w1: w, w2: w, label: `${fmt(Math.abs(w))} ${du}` });
  });
  (m.tables.uvls ?? []).forEach((r) => {
    const a = num(r, 'x_start'), b = num(r, 'x_end'), w1 = num(r, 'w_start'), w2 = num(r, 'w_end');
    if (!ok(a) || !ok(b) || b <= a || w1 === null || w2 === null || (w1 === 0 && w2 === 0)) return;
    keyX.push(a, b);
    base.distLoads.push({ x1: a, x2: b, w1, w2, label: `${fmt(Math.abs(w1))} → ${fmt(Math.abs(w2))} ${du}` });
  });
  base.dims = dimsAlong(mergePositions(keyX, L), 0, -1, m.units.length);
  return base;
}

const formulas: Record<number, string[]> = {
  1: ['\\text{Euler–Bernoulli element, 2 DOF per node: } v_i,\\ \\theta_i'],
  3: [
    '[k] = \\dfrac{EI}{L^3}\\begin{bmatrix}12 & 6L & -12 & 6L\\\\ 6L & 4L^2 & -6L & 2L^2\\\\ -12 & -6L & 12 & -6L\\\\ 6L & 2L^2 & -6L & 4L^2\\end{bmatrix}',
    '\\{f_{eq}\\} = \\begin{Bmatrix}L(7w_i+3w_j)/20\\\\ L^2(3w_i+2w_j)/60\\\\ L(3w_i+7w_j)/20\\\\ -L^2(2w_i+3w_j)/60\\end{Bmatrix}',
  ],
  4: ['[K] = \\sum_e [k^{(e)}] \\;(+\\,k_{spring}),\\qquad \\{F\\} = \\{P, M\\} + \\sum_e \\{f_{eq}^{(e)}\\}'],
  5: ['v_p = \\Delta_p,\\quad \\theta_p = \\phi_p \\;\\text{(restrained DOFs)}'],
  6: ['[K_{ff}]\\{u_f\\} = \\{F_f\\} - [K_{fp}]\\{a\\}'],
  7: ['\\{u_f\\} = [K_{ff}]^{-1}\\left(\\{F_f\\} - [K_{fp}]\\{a\\}\\right)'],
  8: [
    '\\{f\\} = [k]\\{q\\} - \\{f_{eq}\\}',
    'V(s) = f_1 + \\int_0^s w\\,ds,\\quad M(s) = -f_2 + \\int_0^s V\\,ds,\\quad \\sigma = -\\dfrac{M\\,y}{I}',
  ],
  9: ['\\{R\\} = [K]\\{u\\} - \\{F\\},\\qquad R_{spring} = -k\\,u'],
  10: ['\\textstyle\\sum F_y = 0,\\qquad \\sum M_{x=0} = 0'],
};

function model(units: Partial<Units>, L: string, t: Record<string, Row[]>): Model {
  return {
    units: { ...DEFAULT_UNITS, ...units },
    bcMethod: 'elimination',
    scalars: { length: L },
    tables: { sections: [], supports: [], point_loads: [], point_moments: [], udls: [], uvls: [], ...t },
  };
}
const sec = (o: Partial<Row>): Row => ({ x_start: '0', x_end: '', E: '', I: '', EI: '', y_top: '', y_bottom: '', ...o });
const sup = (x: string, type: string, o: Partial<Row> = {}): Row => ({ x, type, settlement: '', k_v: '', k_theta: '', ...o });
const kNm = { force: 'kN' as const, length: 'm' as const, modulus: 'GPa' as const, inertia: 'mm4' as const, small: 'mm' as const };

const examples: Example[] = [
  {
    name: 'Cantilever, tip load (Test B)',
    description: 'L = 2 m, EI = 800 kN·m², 10 kN down at the tip',
    model: model(kNm, '2', { sections: [sec({ EI: '800' })], supports: [sup('0', 'fixed')], point_loads: [{ x: '2', P: '-10' }] }),
  },
  {
    name: 'Simply supported, UDL (Test C)',
    description: 'L = 4 m, EI = 800 kN·m², w = 12 kN/m',
    model: model(kNm, '4', {
      sections: [sec({ EI: '800' })],
      supports: [sup('0', 'pinned'), sup('4', 'roller')],
      udls: [{ x_start: '0', x_end: '4', w: '-12' }],
    }),
  },
  {
    name: 'Overhanging I-beam',
    description: 'UDL on the span, point load on the overhang; E, I and y given for bending stress',
    model: model(kNm, '8', {
      sections: [sec({ E: '200', I: '8e7', y_top: '150', y_bottom: '150' })],
      supports: [sup('0', 'pinned'), sup('6', 'roller')],
      udls: [{ x_start: '0', x_end: '6', w: '-10' }],
      point_loads: [{ x: '8', P: '-20' }],
    }),
  },
  {
    name: 'Continuous beam, two spans',
    description: 'Three supports, UDL plus a point load in the second span',
    model: model(kNm, '10', {
      sections: [sec({ E: '200', I: '1.2e8', y_top: '175', y_bottom: '175' })],
      supports: [sup('0', 'pinned'), sup('5', 'roller'), sup('10', 'roller')],
      udls: [{ x_start: '0', x_end: '10', w: '-15' }],
      point_loads: [{ x: '7.5', P: '-30' }],
    }),
  },
  {
    name: 'Propped cantilever, UVL',
    description: 'Triangular load rising to 20 kN/m at the propped end',
    model: model(kNm, '6', {
      sections: [sec({ E: '200', I: '6e7', y_top: '125', y_bottom: '125' })],
      supports: [sup('0', 'fixed'), sup('6', 'roller')],
      uvls: [{ x_start: '0', x_end: '6', w_start: '0', w_end: '-20' }],
    }),
  },
  {
    name: 'Spring support and point moment',
    description: 'Cantilever propped by a spring, with a couple and a partial UDL',
    model: model(kNm, '4', {
      sections: [sec({ E: '200', I: '5e7', y_top: '100', y_bottom: '100' })],
      supports: [sup('0', 'fixed'), sup('4', 'spring', { k_v: '2000' })],
      point_moments: [{ x: '2', M: '10' }],
      udls: [{ x_start: '2', x_end: '4', w: '-5' }],
    }),
  },
  {
    name: 'Support settlement',
    description: 'Two-span beam whose middle support settles 10 mm',
    model: model(kNm, '12', {
      sections: [sec({ E: '200', I: '2e8', y_top: '200', y_bottom: '200' })],
      supports: [sup('0', 'pinned'), sup('6', 'settlement', { settlement: '-10' }), sup('12', 'roller')],
      udls: [{ x_start: '0', x_end: '12', w: '-8' }],
    }),
  },
];

export const beamModule: ModuleDef = {
  kind: 'beam',
  title: 'Beam',
  tagline: 'SFD, BMD, slope and deflection with exact in-span recovery',
  scalars,
  tables,
  defaultModel: () => JSON.parse(JSON.stringify(examples[1].model)) as Model,
  examples,
  validate,
  buildRequest,
  mapIssue,
  scene,
  formulas,
};
