import { describe, expect, it } from 'vitest';
import { MODULES } from '../modules';
import { TEXT_EXAMPLES } from './examples';
import { generate } from './generate';
import { applyField, approve, blocking, derive, fields } from './missing';
import { interpretLocal } from './parser';
import { validateProblem, type AxialProblem, type BeamProblem, type TrussProblem } from './problem';
import { parseQuantity, scanQuantities } from './quantity';

const run = (t: string) => {
  const r = interpretLocal(t);
  return { ...r, problem: r.problem ? derive(r.problem) : null };
};
const close = (a: number, b: number, rel = 1e-9) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(b)));

describe('quantity', () => {
  it('converts units to SI and never mixes them up', () => {
    const q = (s: string, d: Parameters<typeof parseQuantity>[1]) => {
      const r = parseQuantity(s, d);
      if (!r.ok) throw new Error(r.error);
      return r.q.si;
    };
    close(q('10 kN', 'force'), 1e4);
    close(q('10 N', 'force'), 10);
    close(q('12 kN/m', 'dist'), 12e3);
    close(q('12 N/m', 'dist'), 12);
    close(q('5 N/mm', 'dist'), 5e3);
    close(q('500 mm', 'length'), 0.5);
    close(q('200 GPa', 'modulus'), 200e9);
    close(q('70000 MPa', 'modulus'), 70e9);
    close(q('250 Pa', 'modulus'), 250);
    close(q('8 × 10^6 mm4', 'inertia'), 8e-6);
    close(q('8×10⁶ mm⁴', 'inertia'), 8e-6);
    close(q('5000 cm⁴', 'inertia'), 5e-5);
    close(q('2 m4', 'inertia'), 2);
    close(q('400 mm²', 'area'), 4e-4);
    close(q('15 kN·m', 'moment'), 15e3);
    close(q('800 kN m2', 'EI'), 8e5);
    close(q('12e-6 /°C', 'alpha'), 12e-6);
    expect(parseQuantity('12 kN', 'dist').ok).toBe(false);
    expect(parseQuantity('200', 'modulus').ok).toBe(false);
  });
  it('keeps the original text for display', () => {
    const f = scanQuantities('I = 8 × 10^6 mm4 and E = 200 GPa');
    expect(f.map((x) => x.q?.text)).toEqual(['8 × 10^6 mm4', '200 GPa']);
  });
});

describe('acceptance', () => {
  it('TEST 1: simply supported beam with UDL → BEAM with all parameters', () => {
    const r = run(TEXT_EXAMPLES.find((e) => e.title === 'Simply supported beam, UDL')!.text);
    expect(r.kind).toBe('beam');
    const p = r.problem as BeamProblem;
    expect(p.supportKind).toBe('simply_supported');
    close(p.length!.si, 5);
    close(p.E!.si, 200e9);
    close(p.I!.si, 8e-6);
    expect(p.material).toBe('steel');
    expect(p.udls).toHaveLength(1);
    close(p.udls[0].w.si, 12e3);
    expect(p.wants).toEqual(expect.arrayContaining(['reactions', 'moment', 'deflection']));
    expect(blocking(p)).toEqual([]);
  });

  it('TEST 2: stepped bar with multiple axial forces → AXIAL with the right geometry', () => {
    const r = run(TEXT_EXAMPLES.find((e) => e.title === 'Bar with multiple axial loads')!.text);
    expect(r.kind).toBe('axial');
    const p = r.problem as AxialProblem;
    expect(p.segments.map((s) => s.length!.si)).toEqual([0.5, 0.5, 0.4]);
    expect(p.segments.map((s) => Math.round(s.A!.si * 1e6))).toEqual([800, 600, 400]);
    expect(p.loads.map((l) => [l.x?.si, l.dir * l.P.si])).toEqual([[0.5, 60e3], [1, -20e3], [1.4, 30e3]]);
    const g = generate(p);
    expect(g.model.tables.segments).toHaveLength(3);
    expect(MODULES.axial.validate(g.model)).toEqual({});
  });

  it('TEST 3: triangular truss → TRUSS with nodes and members', () => {
    const r = run(TEXT_EXAMPLES.find((e) => e.title === 'Simple triangular truss')!.text);
    expect(r.kind).toBe('truss');
    const p = r.problem as TrussProblem;
    expect(p.nodes).toEqual([{ id: '1', x: 0, y: 0 }, { id: '2', x: 4, y: 0 }, { id: '3', x: 2, y: 3 }]);
    expect(p.members).toHaveLength(3);
    expect(p.supports).toEqual([{ node: '1', type: 'pin' }, { node: '2', type: 'roller_x' }]);
    expect(p.loads).toEqual([{ node: '3', Fx: 0, Fy: -20e3, text: '20 kN' }]);
    expect(MODULES.truss.validate(generate(p).model)).toEqual({});
  });

  it('TEST 4: beam without I asks for it when deflection is required', () => {
    const r = run('Calculate the deflection of a steel simply supported beam with a 5 m span and a UDL of 10 kN/m.');
    expect(r.kind).toBe('beam');
    const p = r.problem!;
    const I = fields(p).find((f) => f.id === 'I')!;
    expect(I.level).toBe('essential');
    expect(I.message).toMatch(/second moment of area \(I\) is required/);
    // E may be assumed for steel, but only after approval
    const E = fields(p).find((f) => f.id === 'E')!;
    expect(E.level).toBe('assumable');
    expect(blocking(p).map((f) => f.id).sort()).toEqual(['E', 'I']);
    let q = approve(p, 'E');
    q = applyField(q, 'I', '8 × 10^6 mm4').problem;
    expect(blocking(q)).toEqual([]);
    expect((q as BeamProblem).E!.origin).toBe('assumed');
  });

  it('TEST 4b: without supports and with only reactions wanted, nothing is invented', () => {
    const r = run('Find the reactions of a beam of span 6 m with a point load of 12 kN at 2 m from the left end.');
    const b = blocking(r.problem!).map((f) => f.id);
    expect(b).toContain('supports');
    expect(b).toContain('EI'); // nominal EI offered for approval, not applied
  });

  it('TEST 5: mixed units are converted to consistent SI', () => {
    const r = run('A simply supported beam of span 4000 mm carries a point load of 25000 N at 1.5 m from the left support. E = 200000 MPa and I = 5000 cm⁴. Find the deflection.');
    const p = r.problem as BeamProblem;
    close(p.length!.si, 4);
    close(p.pointLoads[0].P.si, 25e3);
    close(p.pointLoads[0].x!.si!, 1.5);
    close(p.E!.si, 200e9);
    close(p.I!.si, 5e-5);
    const m = generate(p).model;
    expect(m.scalars.length).toBe('4');
    expect(m.tables.point_loads[0]).toEqual({ x: '1.5', P: '-25' });
    expect(m.tables.sections[0].E).toBe('200');
    expect(m.tables.sections[0].I).toBe('50000000');
  });

  it('TEST 6: unsupported problems are explained', () => {
    for (const t of ['Find the natural frequency of a cantilever beam of length 2 m.', 'A portal frame of height 4 m carries a horizontal load of 10 kN.', 'A solid shaft transmits a torque of 2 kN·m.', 'Find the Euler buckling load of a column 3 m long.']) {
      const r = run(t);
      expect(r.kind).toBeNull();
      expect(r.unsupported).toBeTruthy();
    }
  });

  it('TEST 7: editing an extracted value updates the model', () => {
    const p = run(TEXT_EXAMPLES[4].text).problem!;
    const q = applyField(p, 'pl.0.P', '45 kN');
    expect(q.error).toBeNull();
    expect(generate(q.problem).model.tables.point_loads[0].P).toBe('-45');
    expect(applyField(p, 'length', '6 kN').error).toMatch(/not the right kind/);
  });
});

describe('examples', () => {
  it.each(TEXT_EXAMPLES.map((e) => [e.title, e] as const))('%s parses completely and builds a valid model', (_t, e) => {
    const r = run(e.text);
    expect(r.kind).toBe(e.kind);
    expect(validateProblem(r.problem)).toEqual([]);
    expect(blocking(r.problem!).map((f) => `${f.id}: ${f.message}`)).toEqual([]);
    const g = generate(r.problem!);
    expect(MODULES[e.kind].validate(g.model)).toEqual({});
  });

  it('cantilever free-end load sits at x = L', () => {
    const p = run(TEXT_EXAMPLES[6].text).problem as BeamProblem;
    expect(generate(p).model.tables.point_loads).toEqual([{ x: '3', P: '-10' }]);
    expect(generate(p).model.tables.supports[0].type).toBe('fixed');
  });

  it('Warren truss has 2n+1 nodes and 4n-1 members', () => {
    const p = run(TEXT_EXAMPLES[10].text).problem as TrussProblem;
    expect(p.nodes).toHaveLength(9);
    expect(p.members).toHaveLength(15);
    expect(p.loads.map((l) => l.node)).toEqual(['2', '3', '4']);
  });

  it('inclined load is resolved into components', () => {
    const p = run(TEXT_EXAMPLES[12].text).problem as TrussProblem;
    close(p.loads[0].Fx, 12e3 * Math.cos(Math.PI / 6), 1e-6);
    close(p.loads[0].Fy, -12e3 * Math.sin(Math.PI / 6), 1e-6);
    expect(p.supports).toEqual([{ node: 'A', type: 'pin' }, { node: 'B', type: 'roller_x' }]);
  });

  it('thermal bar reads ΔT and α', () => {
    const p = run(TEXT_EXAMPLES[3].text).problem as AxialProblem;
    expect(p.deltaT!.si).toBe(40);
    close(p.alpha!.si, 12e-6);
    expect(p.supports).toHaveLength(2);
  });

  it('rejects a malformed problem from a remote interpreter', () => {
    expect(validateProblem({ kind: 'beam', material: null, wants: [], length: { si: -1, text: 'x', origin: 'text' } }).length).toBeGreaterThan(0);
    expect(validateProblem({ kind: 'shell' })).toContain('kind: must be axial, beam or truss');
  });
});

describe('axial bar with a gap, penalty method', () => {
  const Q = (P: string, extra = '') => `Consider a bar shown in the figure. An axial load P = ${P} is applied at its midpoint. Using the penalty method of handling boundary conditions, determine the support reactions.${extra}

Figure, in words

A horizontal bar is fixed to a rigid wall at its left end. The axial load P acts at the midpoint, pointing right. The bar is 300 mm long, with 150 mm on each side of the load. A gap of 0.12 mm separates the right end from a second rigid wall.`;

  it('reads one 300 mm segment, a fixed left end, a midpoint load to the right, the gap and the method', () => {
    const r = run(Q('16 kN'));
    expect(r.kind).toBe('axial');
    const p = r.problem as AxialProblem;
    expect(p.segments).toHaveLength(1);
    close(p.segments[0].length!.si, 0.3);
    expect(p.supports).toEqual([{ at: 'left', type: 'fixed' }]);
    close(p.gap!.si, 0.12e-3);
    expect(p.loads).toHaveLength(1);
    expect(p.loads[0].x).toEqual({ frac: 0.5, text: 'midspan' });
    expect(p.loads[0].dir).toBe(1);
    close(p.loads[0].P.si, 16e3);
    expect(p.bcMethod).toBe('penalty');
    // A and E are not in this text: the app must ask for them, and only them
    expect(blocking(p).map((f) => f.label)).toEqual(['Cross-sectional area', "Young's modulus E"]);
  });

  it('builds a penalty model with C = 10⁴ × max K, and follows changed values', () => {
    const p = run(Q('60 kN', ' Take A = 250 mm² and E = 200 GPa.')).problem!;
    const req = MODULES.axial.buildRequest(generate(p).model) as Record<string, any>;
    expect(req.options).toEqual({ bc_method: 'penalty', penalty_factor: 10000 });
    expect(req.point_loads).toEqual([{ x: 0.15, P: 60 }]);
    expect(req.segments).toHaveLength(1);
    expect(req.segments[0].A).toBe(250);
    expect(req.supports).toEqual([{ x: 0, type: 'fixed' }, { x: 0.3, type: 'gap', gap: 0.12, direction: '+x' }]);
  });

  it('reads position and direction from a clause of a longer sentence', () => {
    const p = run('An axial load P = 60 kN is applied to a bar as shown. The bar has A = 250 mm2, E = 20 GPa and is 300 mm long, fixed at its left end, with P at its midpoint acting to the right. A gap of 1.2 mm exists between the right end and a rigid wall. Using the penalty approach, find the displacements and support reactions.').problem as AxialProblem;
    expect(p.loads[0].x?.frac).toBe(0.5);
    expect(p.loads[0].dir).toBe(1);
    expect(p.supports).toEqual([{ at: 'left', type: 'fixed' }]);
    expect(blocking(p)).toEqual([]);
  });

  it('reads the method for beams and trusses too, and defaults to elimination', () => {
    const b = run('A simply supported beam of span 6 m carries a point load of 20 kN at midspan. E = 200 GPa, I = 8e7 mm4. Use the penalty approach to find the reactions.').problem!;
    expect(b.bcMethod).toBe('penalty');
    expect(generate(b).model.bcMethod).toBe('penalty');
    const e = run('A simply supported beam of span 6 m carries a point load of 20 kN at midspan. E = 200 GPa, I = 8e7 mm4.').problem!;
    expect(e.bcMethod).toBeUndefined();
    expect(generate(e).model.bcMethod).toBe('elimination');
    expect(MODULES.beam.buildRequest(generate(e).model)).toMatchObject({ options: { bc_method: 'elimination' } });
  });
});
