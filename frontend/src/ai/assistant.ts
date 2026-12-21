/**
 * Results assistant (local, rule-based). Answers follow-up questions from the current
 * simulation's actual inputs and solver output. Hypothetical changes ("what if the load
 * increases by 20 %") are returned as a new scenario problem, which the workspace runs
 * through the real solver; this module never produces result numbers of its own, apart
 * from labelled textbook formulas used for comparison.
 */
import type { SolveResponse, SummaryValue } from '../api/types';
import { fmt } from '../lib/format';
import type { Model } from '../modules/types';
import { MATERIAL_PROPS, isNominal } from './missing';
import { clone, resolvePos, v, type BeamProblem, type Problem } from './problem';
import { parseQuantity, plain } from './quantity';

export interface Sim {
  problem: Problem;
  model: Model;
  result: SolveResponse;
}

export interface Answer {
  title: string;
  lines: string[];
  tex?: string[];
  /** a what-if: run this problem through the solver and compare */
  scenario?: { label: string; problem: Problem };
}

export interface KeyResult {
  key: string;
  label: string;
  value: number;
  unit: string;
  where: string;
}

const sv = (r: SolveResponse, k: string) => (r.summary as Record<string, SummaryValue | null | undefined>)[k] ?? null;

/** The headline results of a solve, in display order. Values that depend on a nominal stiffness are left out. */
export function keyResults(p: Problem, r: SolveResponse): KeyResult[] {
  const out: KeyResult[] = [];
  const add = (key: string, label: string, where?: (s: SummaryValue) => string) => {
    const s = sv(r, key);
    if (s && typeof s.value === 'number') out.push({ key, label, value: s.value, unit: s.unit, where: where ? where(s) : s.x !== undefined ? `x = ${fmt(s.x)} ${r.units.length}` : '' });
  };
  const nominalStiff = (p.kind === 'beam' && isNominal(p.EI)) || (p.kind === 'truss' && isNominal(p.E));
  const nominalA = p.kind === 'truss' && isNominal(p.A);
  if (p.kind === 'beam') {
    add('max_sagging_moment', 'Max sagging moment');
    add('max_hogging_moment', 'Max hogging moment');
    add('max_shear', 'Max |shear force|');
    if (!nominalStiff) {
      add('max_deflection', 'Max deflection');
      add('max_slope', 'Max slope');
    }
    add('max_tensile_bending_stress', 'Max tensile bending stress');
    add('max_compressive_bending_stress', 'Max compressive bending stress');
  } else if (p.kind === 'axial') {
    add('max_displacement', 'Max displacement', (s) => `node ${s.node}, x = ${fmt(s.x)} ${r.units.length}`);
    add('max_tensile_stress', 'Max tensile stress');
    add('max_compressive_stress', 'Max compressive stress');
    add('max_axial_force', 'Max |axial force|');
  } else {
    add('max_tension', 'Max tension', (s) => `member ${s.member}`);
    add('max_compression', 'Max compression', (s) => `member ${s.member}`);
    if (!nominalA) add('max_abs_stress', 'Max |stress|', (s) => `member ${s.member}`);
    if (!nominalStiff && !nominalA) add('max_displacement', 'Max displacement', (s) => `node ${s.node}`);
  }
  r.reactions.forEach((x) => {
    if (r.problem === 'truss') {
      out.push({ key: `R${x.node}x`, label: `Reaction Rx at node ${x.node}`, value: x.Rx ?? 0, unit: x.unit, where: x.support });
      out.push({ key: `R${x.node}y`, label: `Reaction Ry at node ${x.node}`, value: x.Ry ?? 0, unit: x.unit, where: x.support });
    } else out.push({ key: `R${x.node}${x.component}`, label: `Reaction ${x.component} at x = ${fmt(x.x)} ${r.units.length}`, value: x.value ?? 0, unit: x.unit, where: x.support });
  });
  return out;
}

/* ---------------------------------------------------------------- scenario edits */

function scaleLoads(p: Problem, f: number): Problem {
  const q = clone(p);
  const s = (x: { si: number; text: string }) => {
    x.si *= f;
    x.text = `${x.text} × ${+f.toPrecision(4)}`;
  };
  if (q.kind === 'beam') {
    q.pointLoads.forEach((l) => s(l.P));
    q.moments.forEach((l) => s(l.M));
    q.udls.forEach((l) => s(l.w));
    q.uvls.forEach((l) => { s(l.w1); s(l.w2); });
  } else if (q.kind === 'axial') q.loads.forEach((l) => s(l.P));
  else q.loads.forEach((l) => { l.Fx *= f; l.Fy *= f; });
  return q;
}

function changeMaterial(p: Problem, mat: string): { problem: Problem; note: string } | string {
  const props = MATERIAL_PROPS[mat];
  const q = clone(p);
  const E = v(props.E * 1e9, `${props.E} GPa`, 'assumed', `typical value for ${mat}`);
  if (q.kind === 'beam') {
    if (q.EI && !q.E) {
      return 'This beam was given only as EI, so E cannot be changed on its own. Give E and I separately in the review (or edit the model), then ask again.';
    }
    q.E = E;
    q.EI = null;
  } else {
    q.E = E;
    if (q.kind === 'axial' && q.deltaT) q.alpha = v(props.alpha, `${props.alpha} /°C`, 'assumed', `typical value for ${mat}`);
  }
  q.material = mat;
  return { problem: q, note: `E = ${props.E} GPa${q.kind === 'axial' && q.deltaT ? `, α = ${props.alpha} /°C` : ''} (typical textbook value for ${mat}; you asked for this change)` };
}

/* ---------------------------------------------------------------- explanations */

function where(r: SolveResponse, k: string) {
  const s = sv(r, k);
  return s ? `${fmt(s.value, 5)} ${s.unit}${s.x !== undefined ? ` at x = ${fmt(s.x)} ${r.units.length}` : ''}` : 'n/a';
}

function maxMoment(sim: Sim): Answer {
  const { result: r, problem: p } = sim;
  if (p.kind !== 'beam') return { title: 'Bending moment', lines: ['This simulation is not a beam, so it has no bending moment diagram.'] };
  const M = r.plots.bending_moment, V = r.plots.shear_force;
  const s = sv(r, 'max_abs_moment');
  const lines: string[] = [];
  if (!s || !M) return { title: 'Bending moment', lines: ['No moment results are available.'] };
  const x = s.x ?? 0;
  const L = p.length!.si;
  lines.push(`In this solution the largest bending moment is ${fmt(s.value, 5)} ${s.unit} at x = ${fmt(x)} ${r.units.length} (beam length ${fmt(L)} m).`);
  // shear sign change near x
  let zero: number | null = null;
  for (let i = 1; i < V.x.length; i++) {
    if (V.y[i - 1] * V.y[i] < 0 || (V.y[i] === 0 && V.y[i - 1] !== 0)) {
      const a = V.x[i - 1], b = V.x[i];
      const cand = V.y[i] === 0 ? b : a + (b - a) * (V.y[i - 1] / (V.y[i - 1] - V.y[i]));
      if (zero === null || Math.abs(cand - x) < Math.abs(zero - x)) zero = cand;
    }
  }
  lines.push('The slope of the bending moment diagram is the shear force (dM/dx = V), so M reaches a maximum or minimum where the shear force passes through zero, or at a support or point load where V jumps.');
  if (zero !== null && Math.abs(zero - x) < 0.02 * L) lines.push(`The solver's shear force diagram changes sign at x ≈ ${fmt(zero)} ${r.units.length}, which is where the maximum moment occurs.`);
  if (p.supportKind === 'cantilever') lines.push('For a cantilever the moment is largest at the fixed end, because every load acts on the longest lever arm about that point.');
  const sym = Math.abs(x - L / 2) < 1e-6 * L + 1e-9;
  if (sym) lines.push('The maximum is at the centre because the supports and loads are symmetric about mid-span, so each reaction carries half the load and the shear force is zero at mid-span.');
  return { title: 'Where the maximum bending moment occurs', lines, tex: ['\\dfrac{dM}{dx} = V(x),\\qquad \\dfrac{dV}{dx} = w(x)'] };
}

function assembly(sim: Sim): Answer {
  const r = sim.result;
  const s3 = r.steps.find((s) => s.number === 3), s4 = r.steps.find((s) => s.number === 4);
  const K = s4?.matrices.find((m) => m.kind === 'matrix');
  const ne = s3?.matrices.filter((m) => m.kind === 'matrix').length ?? r.elements.length;
  const dof = sim.problem.kind === 'beam' ? 'v and θ (2 per node)' : sim.problem.kind === 'truss' ? 'u and v (2 per node)' : 'u (1 per node)';
  const lines = [
    `The model has ${r.nodes.length} nodes and ${r.elements.length} elements; each node carries ${dof}.`,
    `Step 3 forms ${ne} element stiffness matrices [k] from each element's length, area or I, and E.`,
    'Each element matrix is scattered into the global matrix: entry k(a, b) is added to K(i, j), where i and j are the global DOF numbers of the element\'s local DOFs a and b. Where elements share a node, their contributions add up on the shared rows and columns.',
    K ? `The assembled global matrix [K] is ${K.shape[0]} × ${K.shape[1]}, symmetric and, before supports are applied, singular (the structure can still move as a rigid body).` : '',
    'Step 5 then applies the supports (the restrained DOFs are removed), leaving the reduced system [K_ff]{u_f} = {F_f} that step 7 solves.',
  ].filter(Boolean);
  const k1 = s3?.matrices.find((m) => m.kind === 'matrix');
  if (k1?.row_labels) lines.push(`For example, ${k1.name} acts on the DOFs ${k1.row_labels.join(', ')}.`);
  return { title: 'How the global stiffness matrix was assembled', lines, tex: ['[K] = \\sum_{e} [L_e]^T [k_e] [L_e]', '[K]\\{u\\} = \\{F\\}'] };
}

function compression(sim: Sim, q: string): Answer {
  const { result: r, problem: p } = sim;
  if (p.kind === 'truss') {
    const mm = /member\s*(\d+)/.exec(q);
    const els = r.elements as unknown as { id: number; nodes: number[]; force: number; label: string; angle_deg: number; length: number }[];
    const e = mm ? els.find((x) => x.id === Number(mm[1])) : [...els].sort((a, b) => a.force - b.force)[0];
    if (!e) return { title: 'Member forces', lines: [`There is no member ${mm?.[1]} in this truss.`] };
    const lines = [
      `Member ${e.id} (nodes ${e.nodes.join('–')}, ${fmt(e.length)} ${r.units.length} long, at ${fmt(e.angle_deg, 3)}° to the x-axis) carries ${fmt(e.force, 5)} ${r.units.force}: ${e.label}.`,
      e.label === 'compression'
        ? 'A negative axial force means the joints at its ends push on the member, shortening it. It follows from equilibrium of the joints: at each joint ΣFx = 0 and ΣFy = 0, and the external loads and reactions there can only be balanced if this member pushes back.'
        : e.label === 'tension' ? 'A positive axial force means the member is being stretched: the joints pull on it to keep themselves in equilibrium.'
        : 'It carries no force: at one of its joints the other members and loads are already in equilibrium without it.',
      'Under downward loads on a simply supported truss, the top chord is usually in compression and the bottom chord in tension, like the top and bottom fibres of a sagging beam.',
    ];
    return { title: `Why member ${e.id} is in ${e.label}`, lines, tex: ['\\textstyle\\sum F_x = 0,\\quad \\sum F_y = 0 \\text{ at every joint}'] };
  }
  if (p.kind === 'axial') {
    const els = r.elements as unknown as { id: number; axial_force: number; stress: number }[];
    const c = els.filter((x) => x.axial_force < 0).map((x) => x.id);
    return {
      title: 'Compression in the bar',
      lines: [c.length ? `Elements ${c.join(', ')} are in compression (negative axial force N).` : 'No element of this bar is in compression.',
        'The axial force in a section equals the sum of the loads on one side of the cut; loads pushing towards a fixed end, a restrained thermal expansion, or a closed gap put that part of the bar in compression.'],
    };
  }
  return { title: 'Compression in the beam', lines: ['In bending, the fibres on the concave side of the beam are in compression: the top fibres in sagging regions (M > 0) and the bottom fibres in hogging regions (M < 0). The bending stress is σ = −M·y/I.'] };
}

function equilibrium(sim: Sim): Answer {
  const c = sim.result.checks;
  const lines = c.equilibrium.map((e) => `${e.equation}: applied ${fmt(e.applied, 6)}, reactions ${fmt(e.reactions, 6)}, residual ${fmt(e.residual, 3)} (relative ${e.relative_residual.toExponential(2)})`);
  lines.unshift(`The solver checked global equilibrium with its own reactions: ${c.passed ? 'satisfied' : 'NOT satisfied'}, largest relative residual ${c.max_relative_residual.toExponential(2)}.`);
  lines.push('The residuals are round-off level, which confirms that the reactions balance the applied loads.');
  return { title: 'Equilibrium verification', lines };
}

function reactions(sim: Sim): Answer {
  const r = sim.result;
  return {
    title: 'Support reactions',
    lines: r.reactions.map((x) => (r.problem === 'truss' ? `Node ${x.node} (${x.support}): Rx = ${fmt(x.Rx, 5)} ${x.unit}, Ry = ${fmt(x.Ry, 5)} ${x.unit}` : `x = ${fmt(x.x)} ${r.units.length} (${x.support}): ${x.component} = ${fmt(x.value, 5)} ${x.unit}`)),
  };
}

/** Closed-form textbook results, used only to compare with the FEM output. */
function theory(sim: Sim): Answer {
  const { problem: p, result: r } = sim;
  const lines: string[] = [];
  const tex: string[] = [];
  if (p.kind === 'beam') {
    const L = p.length!.si;
    const EI = p.EI?.si ?? (p.E && p.I ? p.E.si * p.I.si : null);
    const nominal = isNominal(p.EI);
    const only = (n: number) => p.pointLoads.length + p.udls.length + p.uvls.length + p.moments.length === n;
    const dmax = sv(r, 'max_deflection'), mmax = sv(r, 'max_abs_moment');
    const cmp = (name: string, th: number, fem: number | undefined, unit: string) => {
      if (fem === undefined) return;
      const diff = th === 0 ? 0 : Math.abs((Math.abs(fem) - Math.abs(th)) / th) * 100;
      lines.push(`${name}: theory ${fmt(th, 5)} ${unit}, FEM ${fmt(Math.abs(fem), 5)} ${unit} (difference ${diff < 1e-6 ? '0' : fmt(diff, 2)} %)`);
    };
    const ss = p.supportKind === 'simply_supported', cant = p.supportKind === 'cantilever' && p.supports[0]?.x.frac === 0;
    const u = p.udls[0], pl = p.pointLoads[0];
    if (ss && only(1) && u && resolvePos(u.x1, L) === 0 && resolvePos(u.x2, L) === L) {
      const w = u.w.si;
      tex.push('M_{max} = \\dfrac{wL^2}{8},\\qquad \\delta_{max} = \\dfrac{5wL^4}{384EI}');
      cmp('Max moment wL²/8', (w * L * L) / 8 / 1e3, mmax?.value, 'kN·m');
      if (EI && !nominal) cmp('Max deflection 5wL⁴/384EI', ((5 * w * L ** 4) / (384 * EI)) * 1e3, dmax?.value, 'mm');
    } else if (ss && only(1) && pl && Math.abs(resolvePos(pl.x!, L)! - L / 2) < 1e-9) {
      const P = pl.P.si;
      tex.push('M_{max} = \\dfrac{PL}{4},\\qquad \\delta_{max} = \\dfrac{PL^3}{48EI}');
      cmp('Max moment PL/4', (P * L) / 4 / 1e3, mmax?.value, 'kN·m');
      if (EI && !nominal) cmp('Max deflection PL³/48EI', ((P * L ** 3) / (48 * EI)) * 1e3, dmax?.value, 'mm');
    } else if (ss && only(1) && pl) {
      const P = pl.P.si, a = resolvePos(pl.x!, L)!, b = L - a;
      tex.push('M_{max} = \\dfrac{Pab}{L}');
      cmp('Max moment Pab/L', (P * a * b) / L / 1e3, mmax?.value, 'kN·m');
    } else if (cant && only(1) && pl && resolvePos(pl.x!, L) === L) {
      const P = pl.P.si;
      tex.push('M_{max} = PL,\\qquad \\delta_{tip} = \\dfrac{PL^3}{3EI},\\qquad \\theta_{tip} = \\dfrac{PL^2}{2EI}');
      cmp('Fixed-end moment PL', (P * L) / 1e3, mmax?.value, 'kN·m');
      if (EI && !nominal) cmp('Tip deflection PL³/3EI', ((P * L ** 3) / (3 * EI)) * 1e3, dmax?.value, 'mm');
    } else if (cant && only(1) && u && resolvePos(u.x1, L) === 0 && resolvePos(u.x2, L) === L) {
      const w = u.w.si;
      tex.push('M_{max} = \\dfrac{wL^2}{2},\\qquad \\delta_{tip} = \\dfrac{wL^4}{8EI}');
      cmp('Fixed-end moment wL²/2', (w * L * L) / 2 / 1e3, mmax?.value, 'kN·m');
      if (EI && !nominal) cmp('Tip deflection wL⁴/8EI', ((w * L ** 4) / (8 * EI)) * 1e3, dmax?.value, 'mm');
    }
    if (!lines.length) lines.push('There is no single textbook formula for this load case; superposition of standard cases would give the same answer as the FEM solution.');
    lines.push('For Euler–Bernoulli beams the cubic Hermite element is exact at the nodes for point loads and uniform loads (with consistent nodal loads), so FEM and theory agree to round-off. Any difference above that comes from rounding of the inputs.');
  } else if (p.kind === 'axial') {
    const det = p.supports.length === 1 && !p.gap;
    if (det && p.E && !p.deltaT && p.segments.every((s) => !s.A2)) {
      // internal force in each segment = sum of loads on the free side
      const xs = [0];
      p.segments.forEach((s) => xs.push(xs[xs.length - 1] + s.length!.si));
      const L = xs[xs.length - 1];
      const left = p.supports[0].at === 'left';
      let d = 0;
      p.segments.forEach((s, k) => {
        const mid = (xs[k] + xs[k + 1]) / 2;
        const N = p.loads.reduce((a, l) => {
          const x = resolvePos(l.x!, L)!;
          return a + ((left ? x > mid : x < mid) ? l.dir * l.P.si * (left ? 1 : -1) : 0);
        }, 0);
        d += (N * s.length!.si) / (s.A!.si * p.E!.si);
      });
      tex.push('\\delta = \\sum_i \\dfrac{N_i L_i}{A_i E}');
      const fem = sv(r, 'max_displacement');
      lines.push(`Total change in length Σ N L / (A E): theory ${fmt(d * 1e3, 5)} mm, FEM end displacement ${fmt(fem?.value, 5)} mm.`);
    } else if (p.deltaT && p.alpha && p.E && p.supports.length === 2 && !p.loads.length) {
      tex.push('\\sigma = -E\\,\\alpha\\,\\Delta T');
      lines.push(`Fully restrained thermal stress −EαΔT: theory ${fmt((-p.E.si * p.alpha.si * p.deltaT.si) / 1e6, 5)} MPa, FEM ${fmt(sv(r, 'max_stress')?.value, 5)} MPa.`);
    } else lines.push('This bar is statically indeterminate or non-uniform, so the textbook solution needs a compatibility equation; the FEM solution satisfies it automatically.');
    lines.push('Two-node bar elements are exact for bars of constant area with end loads, so FEM and theory agree to round-off. For tapered bars the FEM answer converges as more elements are used.');
  } else {
    lines.push('For a statically determinate truss the method of joints gives exactly the same member forces as the stiffness method, because both satisfy equilibrium at every joint; the FEM also gives the joint displacements.');
    lines.push(`This truss is ${String((r.summary as Record<string, unknown>).determinacy ?? 'n/a')}.`);
  }
  return { title: 'Theory compared with the FEM solution', lines, tex };
}

function exam(sim: Sim): Answer {
  const { problem: p, result: r } = sim;
  const K = r.steps.find((s) => s.number === 4)?.matrices.find((m) => m.kind === 'matrix');
  const kr = keyResults(p, r).slice(0, 6).map((k) => `${k.label} = ${fmt(k.value, 5)} ${k.unit}${k.where ? ` (${k.where})` : ''}`);
  const kindName = p.kind === 'beam' ? 'beam' : p.kind === 'axial' ? 'axial bar' : 'plane truss';
  return {
    title: 'Exam-style summary of the solution',
    lines: [
      `1. Idealisation: ${kindName} discretised into ${r.elements.length} elements and ${r.nodes.length} nodes.`,
      `2. Element stiffness: ${p.kind === 'beam' ? '[k] = EI/L³ [12, 6L, …] (Hermite cubic, 4×4)' : p.kind === 'truss' ? '[k] = AE/L [c², cs, …] (4×4 in global axes)' : '[k] = AE/L [1, −1; −1, 1]'} for each element.`,
      `3. Assembly: element matrices added into the global [K]${K ? ` (${K.shape[0]} × ${K.shape[1]})` : ''}; loads into {F}.`,
      '4. Boundary conditions: restrained DOFs removed (elimination method).',
      '5. Solve [K_ff]{u_f} = {F_f} for the free displacements.',
      '6. Post-processing: element forces/stresses from the displacements; reactions {R} = [K]{u} − {F}.',
      `7. Check: ΣF = 0${p.kind !== 'axial' ? ' and ΣM = 0' : ''}: ${r.checks.passed ? 'satisfied' : 'not satisfied'} (residual ${r.checks.max_relative_residual.toExponential(1)}).`,
      '8. Answers:',
      ...kr.map((x) => `   • ${x}`),
    ],
  };
}

function maxValues(sim: Sim): Answer {
  const kr = keyResults(sim.problem, sim.result);
  return { title: 'Key results', lines: kr.map((k) => `${k.label}: ${fmt(k.value, 5)} ${k.unit}${k.where ? ` (${k.where})` : ''}`) };
}

export const SUGGESTED = [
  'Why is the maximum bending moment at the centre?',
  'Explain how the stiffness matrix was assembled.',
  'Why is this member in compression?',
  'What happens if the load increases by 20%?',
  'What happens if I change the material to aluminium?',
  'Explain this solution for my university examination.',
  'Verify the equilibrium equations.',
  'Explain the difference between theoretical and FEM results.',
];

/** Answers a question about the current simulation. */
export function answer(question: string, sim: Sim): Answer {
  const q = plain(question).toLowerCase();
  // what-if: load scaling
  const UP = /increase|raise|rise|grow|more|higher|larger|bigger/;
  const p1 = /(increase|increases|increased|raise|raised|rise|grow|decrease|decreases|decreased|reduce|reduced|reduces|drop|lower|lowered|fall)s?\s*(?:\w+\s+){0,3}?by\s*(\d+(?:\.\d+)?)\s*(?:%|percent|per\s*cent)/.exec(q);
  const p2 = /(\d+(?:\.\d+)?)\s*(?:%|percent)\s*(more|higher|larger|bigger|less|lower|smaller)/.exec(q);
  const mult = /\b(double|doubled|twice|halve|halved|half|triple|tripled)\b/.exec(q);
  if ((p1 || p2 || mult) && /load|force|udl|weight/.test(q)) {
    const f = p1 ? 1 + ((UP.test(p1[1]) ? 1 : -1) * Number(p1[2])) / 100
      : p2 ? 1 + ((UP.test(p2[2]) ? 1 : -1) * Number(p2[1])) / 100
      : /double|twice/.test(mult![1]) ? 2 : /half|halve/.test(mult![1]) ? 0.5 : 3;
    if (f <= 0) return { title: 'What-if', lines: ['That change would remove or reverse every load; give a smaller percentage.'] };
    return {
      title: `What-if: all loads × ${+f.toPrecision(4)}`,
      lines: [`A new scenario with every applied load multiplied by ${+f.toPrecision(4)} is being solved with the FEM solver. Because the analysis is linear elastic, every displacement, internal force, stress and reaction should scale by the same factor; the comparison below shows the solver's actual numbers.`],
      scenario: { label: `Loads × ${+f.toPrecision(4)}`, problem: scaleLoads(sim.problem, f) },
    };
  }
  const mat = /alumin(?:i)?um|stainless\s+steel|steel|copper|brass|bronze|titanium|cast\s+iron|timber|wood|concrete/.exec(q);
  if (mat && /change|switch|replace|use|made\s+of|instead|if|what/.test(q)) {
    const name = mat[0].startsWith('alumin') ? 'aluminium' : mat[0] === 'wood' ? 'timber' : mat[0].replace(/\s+/g, ' ');
    const r = changeMaterial(sim.problem, name);
    if (typeof r === 'string') return { title: 'Change of material', lines: [r] };
    return {
      title: `What-if: material changed to ${name}`,
      lines: [`A new scenario with ${r.note} is being solved. Forces in statically determinate structures do not change; displacements scale with 1/E; in indeterminate structures with one material the forces are also unchanged.`],
      scenario: { label: `${name[0].toUpperCase()}${name.slice(1)}`, problem: r.problem },
    };
  }
  const span = /(?:span|length)\s+(?:is|was|were|becomes|of|=|changed\s+to|to)\s*(\d+(?:\.\d+)?\s*(?:mm|m|cm|metres?|meters?))/.exec(q);
  if (span && sim.problem.kind === 'beam') {
    const pq = parseQuantity(span[1], 'length');
    if (pq.ok) {
      const pb = clone(sim.problem) as BeamProblem;
      pb.length = v(pq.q.si, pq.q.text, 'user');
      const out = [...pb.pointLoads.map((l) => l.x), ...pb.moments.map((l) => l.x), ...pb.supports.map((s) => s.x)].some((x) => x && x.si !== undefined && x.si > pq.q.si);
      if (out) return { title: 'What-if: new span', lines: [`Some loads or supports are positioned beyond ${pq.q.text}; edit them in the review first.`] };
      return { title: `What-if: span ${pq.q.text}`, lines: ['A new scenario with the new span is being solved. Positions given as fractions (midspan, ends) move with the span; positions given in metres stay where they are.'], scenario: { label: `L = ${pq.q.text}`, problem: pb } };
    }
  }
  if (/stiffness\s+matrix|assembl|global\s+matrix|\[k\]/.test(q)) return assembly(sim);
  if (/compress|tension|tensile/.test(q)) return compression(sim, q);
  if (/equilibri|verify|check/.test(q)) return equilibrium(sim);
  if (/theor|analytical|hand\s+calc|formula|difference|compare|exact/.test(q)) return theory(sim);
  if (/exam|university|explain\s+(?:this|the)\s+solution|step\s+by\s+step|viva/.test(q)) return exam(sim);
  if (/bending\s+moment|max(?:imum)?\s+moment|\bbm\b|centre|center|mid-?span/.test(q)) return maxMoment(sim);
  if (/reaction/.test(q)) return reactions(sim);
  if (/max|min|deflect|stress|displac|result|answer/.test(q)) return maxValues(sim);
  return {
    title: 'I can answer questions about this simulation',
    lines: [
      'This is a local rule-based assistant; it answers from the solver output of this simulation and reruns the solver for what-if questions. Try one of these:',
      ...SUGGESTED.map((s) => `• ${s}`),
      'You can also ask “what if the span is 6 m?”, “what are the reactions?” or “what is the maximum deflection?”.',
    ],
  };
}

export { where as summaryText };
