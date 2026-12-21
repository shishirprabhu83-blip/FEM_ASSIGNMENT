/**
 * Structural model generator: turns a reviewed Problem into the module input tables the
 * existing solvers take (the same Model the full editor uses). Pure data mapping; units
 * are m, kN, GPa, mm², mm⁴ and mm for small lengths.
 */
import { DEFAULT_UNITS } from '../lib/units';
import type { Model, Row } from '../modules/types';
import { blocking } from './missing';
import { resolvePos, type AxialProblem, type BeamProblem, type Problem, type TrussProblem } from './problem';

const n = (x: number) => String(Number(x.toPrecision(10)));

/**
 * Boundary-condition method. The penalty method uses the textbook factor: C = 10⁴ × max|K_ij|.
 * Returns the Model fields to spread in (bcMethod, and scalars.penaltyFactor is added by withPenalty).
 */
export const PENALTY_FACTOR = '10000';
const bc = (p: Problem): { bcMethod: 'elimination' | 'penalty' } => ({ bcMethod: p.bcMethod === 'penalty' ? 'penalty' : 'elimination' });
function withPenalty(g: Generated): Generated {
  if (g.model.bcMethod !== 'penalty') return g;
  g.model.scalars = { ...g.model.scalars, penaltyFactor: PENALTY_FACTOR };
  const s = g.stages.find((st) => st.n === 4);
  if (s) s.detail += '; penalty method, C = 10⁴ × max|Kij|';
  return g;
}

export interface Stage {
  /** 1..6: interpretation, geometry, material, boundary conditions, loads, mesh */
  n: number;
  title: string;
  detail: string;
}

export interface Generated {
  model: Model;
  stages: Stage[];
}

export class NotReady extends Error {}

function beamModel(p: BeamProblem): Generated {
  const L = p.length!.si;
  const at = (x: Parameters<typeof resolvePos>[0]) => resolvePos(x, L)!;
  const sec: Row = { x_start: '0', x_end: '', E: '', I: '', EI: '', y_top: '', y_bottom: '' };
  if (p.EI) sec.EI = n(p.EI.si / 1e3);
  else {
    sec.E = n(p.E!.si / 1e9);
    sec.I = n(p.I!.si * 1e12);
  }
  if (p.y) sec.y_top = sec.y_bottom = n(p.y.si * 1e3);
  const supports = p.supports.map((s) => ({ x: n(at(s.x)), type: s.type, settlement: '', k_v: '', k_theta: '' }));
  const point_loads = p.pointLoads.map((l) => ({ x: n(at(l.x!)), P: n(((l.down ? -1 : 1) * l.P.si) / 1e3) }));
  const point_moments = p.moments.map((m) => ({ x: n(at(m.x!)), M: n(((m.ccw ? 1 : -1) * m.M.si) / 1e3) }));
  const udls = p.udls.map((u) => ({ x_start: n(at(u.x1)), x_end: n(at(u.x2)), w: n(((u.down ? -1 : 1) * u.w.si) / 1e3) }));
  const uvls = p.uvls.map((u) => ({ x_start: n(at(u.x1)), x_end: n(at(u.x2)), w_start: n(((u.down ? -1 : 1) * u.w1.si) / 1e3), w_end: n(((u.down ? -1 : 1) * u.w2.si) / 1e3) }));
  const model: Model = {
    units: { ...DEFAULT_UNITS, length: 'm', force: 'kN', modulus: 'GPa', inertia: 'mm4', small: 'mm' },
    ...bc(p),
    scalars: { length: n(L) },
    tables: { sections: [sec], supports, point_loads, point_moments, udls, uvls },
  };
  const xs = new Set([0, L, ...supports.map((s) => +s.x), ...point_loads.map((s) => +s.x), ...point_moments.map((s) => +s.x), ...udls.flatMap((u) => [+u.x_start, +u.x_end]), ...uvls.flatMap((u) => [+u.x_start, +u.x_end])]);
  const nl = point_loads.length + point_moments.length + udls.length + uvls.length;
  return {
    model,
    stages: [
      { n: 2, title: 'Geometry generation', detail: `Straight beam, L = ${n(L)} m` },
      { n: 3, title: 'Material definition', detail: p.EI ? `EI = ${sec.EI} kN·m²` : `E = ${sec.E} GPa, I = ${sec.I} mm⁴${p.y ? `, y = ${sec.y_top} mm` : ''}` },
      { n: 4, title: 'Boundary conditions', detail: supports.map((s) => `${s.type} at x = ${s.x} m`).join(', ') },
      { n: 5, title: 'Load application', detail: `${nl} load${nl === 1 ? '' : 's'}` },
      { n: 6, title: 'Mesh / element discretisation', detail: `${xs.size - 1} Euler–Bernoulli beam elements (nodes at supports, loads and load ends)` },
    ],
  };
}

function axialModel(p: AxialProblem): Generated {
  const xs = [0];
  p.segments.forEach((s) => xs.push(xs[xs.length - 1] + s.length!.si));
  const L = xs[xs.length - 1];
  const materials = [{ id: '1', E: n(p.E!.si / 1e9), alpha: p.alpha ? n(p.alpha.si) : '', density: '' }];
  const segments = p.segments.map((s) => ({
    length: n(s.length!.si), material: '1', A_start: n(s.A!.si * 1e6), A_end: s.A2 ? n(s.A2.si * 1e6) : '', n: s.A2 ? '10' : '1', delta_T: p.deltaT ? n(p.deltaT.si) : '',
  }));
  const supports: Row[] = p.supports.map((s) => ({ x: s.at === 'left' ? '0' : n(L), type: 'fixed', value: '0', direction: '+x' }));
  if (p.gap) supports.push({ x: n(L), type: 'gap', value: n(p.gap.si * 1e3), direction: '+x' });
  const point_loads = p.loads.map((l) => ({ x: n(resolvePos(l.x!, L)!), P: n((l.dir * l.P.si) / 1e3) }));
  const model: Model = {
    units: { ...DEFAULT_UNITS, length: 'm', force: 'kN', modulus: 'GPa', area: 'mm2', small: 'mm' },
    ...bc(p),
    scalars: { selfWeight: '0', gravity: '+x' },
    tables: { materials, segments, supports, point_loads, distributed_loads: [] },
  };
  const ne = new Set([...xs, ...point_loads.map((l) => +l.x)]).size - 1 + segments.reduce((a, s) => a + (Number(s.n) - 1), 0);
  return {
    model,
    stages: [
      { n: 2, title: 'Geometry generation', detail: `${segments.length} segment${segments.length > 1 ? 's' : ''}, total length ${n(L)} m${p.segments.some((s) => s.A2) ? ' (tapered)' : ''}` },
      { n: 3, title: 'Material definition', detail: `E = ${materials[0].E} GPa${p.alpha ? `, α = ${materials[0].alpha} /°C` : ''}` },
      { n: 4, title: 'Boundary conditions', detail: supports.map((s) => `${s.type} at x = ${s.x} m${s.type === 'gap' ? ` (gap ${s.value} mm)` : ''}`).join(', ') },
      { n: 5, title: 'Load application', detail: [point_loads.length ? `${point_loads.length} axial load${point_loads.length > 1 ? 's' : ''}` : '', p.deltaT ? `ΔT = ${n(p.deltaT.si)} °C` : ''].filter(Boolean).join(', ') },
      { n: 6, title: 'Mesh / element discretisation', detail: `${ne} two-node bar element${ne > 1 ? 's' : ''}` },
    ],
  };
}

function trussModel(p: TrussProblem): Generated {
  const f = p.coordUnit === 'mm' ? 1e-3 : 1;
  const nodes = p.nodes.map((nd) => ({ id: nd.id, x: n(nd.x * f), y: n(nd.y * f) }));
  // the solver wants integer ids: map letters to 1..n
  const idMap = new Map(p.nodes.map((nd, i) => [nd.id, /^\d+$/.test(nd.id) ? nd.id : String(i + 1)]));
  if (new Set(idMap.values()).size !== idMap.size) p.nodes.forEach((nd, i) => idMap.set(nd.id, String(i + 1)));
  const id = (s: string) => idMap.get(s)!;
  const model: Model = {
    units: { ...DEFAULT_UNITS, length: 'm', force: 'kN', modulus: 'GPa', area: 'mm2', small: 'mm' },
    ...bc(p),
    scalars: {},
    tables: {
      materials: [{ id: '1', E: n(p.E!.si / 1e9), alpha: '' }],
      nodes: nodes.map((nd) => ({ ...nd, id: id(nd.id) })),
      members: p.members.map(([a, b], k) => ({ id: String(k + 1), start: id(a), end: id(b), material: '1', A: n(p.A!.si * 1e6), delta_T: '' })),
      supports: p.supports.map((s) => ({ node: id(s.node), type: s.type, angle: '', ux: '', uy: '' })),
      loads: p.loads.map((l) => ({ node: id(l.node), Fx: n(l.Fx / 1e3), Fy: n(l.Fy / 1e3) })),
    },
  };
  const letters = p.nodes.some((nd) => !/^\d+$/.test(nd.id));
  return {
    model,
    stages: [
      { n: 2, title: 'Geometry generation', detail: `${nodes.length} nodes, ${p.members.length} members${p.template ? ` (${p.template})` : ''}${letters ? `; joints ${p.nodes.map((nd) => `${nd.id}→${id(nd.id)}`).join(', ')}` : ''}` },
      { n: 3, title: 'Material definition', detail: `E = ${n(p.E!.si / 1e9)} GPa, A = ${n(p.A!.si * 1e6)} mm² for every member` },
      { n: 4, title: 'Boundary conditions', detail: p.supports.map((s) => `${s.type.replace('_x', '').replace('_y', ' (vertical)')} at node ${id(s.node)}`).join(', ') },
      { n: 5, title: 'Load application', detail: `${p.loads.length} joint load${p.loads.length === 1 ? '' : 's'}` },
      { n: 6, title: 'Mesh / element discretisation', detail: `${p.members.length} two-node bar elements, ${2 * nodes.length} DOF` },
    ],
  };
}

/** Builds the solver model. Throws NotReady if a required value is still missing. */
export function generate(p: Problem): Generated {
  const b = blocking(p);
  if (b.length) throw new NotReady(`Still needed: ${b.map((f) => f.label).join(', ')}`);
  return withPenalty(p.kind === 'beam' ? beamModel(p) : p.kind === 'axial' ? axialModel(p) : trussModel(p));
}
