import { describe, expect, it } from 'vitest';
import { MODULES } from '../modules';
import { bandEdges, normalise, rainbow } from './colormap';
import { markers } from './diagrams';
import { fmt } from './format';
import { convertText, DEFAULT_UNITS } from './units';

describe('colour map', () => {
  it('runs blue → cyan → green → yellow → red in 9 bands', () => {
    expect(rainbow(0, 9)).toEqual([0, 0, 1]);
    expect(rainbow(1, 9)).toEqual([1, 0, 0]);
    const mid = rainbow(0.5, 9);
    expect(mid).toEqual([0, 1, 0]);
    expect(rainbow(3 / 9 + 0.01, 9)[1]).toBeCloseTo(1); // cyan/green region
    const distinct = new Set(Array.from({ length: 9 }, (_, i) => rainbow((i + 0.5) / 9, 9).join()));
    expect(distinct.size).toBe(9);
  });
  it('gives 10 legend edges and maps a constant field to the middle', () => {
    const e = bandEdges(-90, 90);
    expect(e).toHaveLength(10);
    expect(e[0]).toBe(-90);
    expect(e[9]).toBe(90);
    expect(normalise(5, 5, 5)).toBe(0.5);
  });
});

describe('units', () => {
  it('keeps the physical value when a unit changes', () => {
    expect(convertText('500', 'length', DEFAULT_UNITS, { ...DEFAULT_UNITS, length: 'mm' })).toBe('500000');
    expect(convertText('200', 'modulus', DEFAULT_UNITS, { ...DEFAULT_UNITS, modulus: 'MPa' })).toBe('200000');
    expect(convertText('12', 'dist', DEFAULT_UNITS, { ...DEFAULT_UNITS, force: 'N', length: 'mm' })).toBe('12');
    expect(convertText('', 'force', DEFAULT_UNITS, DEFAULT_UNITS)).toBe('');
  });
  it('formats numbers compactly', () => {
    expect(fmt(0.125)).toBe('0.125');
    expect(fmt(1.6e8)).toBe('1.6e8');
    expect(fmt(-33.33333)).toBe('-33.33');
  });
});

describe('modules', () => {
  it('every example validates cleanly', () => {
    for (const def of Object.values(MODULES))
      for (const ex of def.examples) expect(def.validate(ex.model), `${def.kind}: ${ex.name}`).toEqual({});
  });
  it('flags bad cells beside the field', () => {
    const m = MODULES.axial.examples[0].model;
    const bad = JSON.parse(JSON.stringify(m));
    bad.tables.materials[0].E = '-5';
    bad.tables.segments[1].A_start = 'abc';
    const errs = MODULES.axial.validate(bad);
    expect(errs['materials.0.E']).toMatch(/> 0/);
    expect(errs['segments.1.A_start']).toBe('Not a number');
  });
  it('maps backend issue paths onto cells', () => {
    const m = MODULES.axial.examples[0].model;
    expect(MODULES.axial.mapIssue('segments.0.E', m)).toBe('segments.0.material');
    expect(MODULES.truss.mapIssue('supports.1.angle_deg', m)).toBe('supports.1.angle');
    expect(MODULES.beam.mapIssue('length', m)).toBe('scalar.length');
  });
  it('builds the Test A request in the chosen units', () => {
    const req = MODULES.axial.buildRequest(MODULES.axial.examples[0].model) as Record<string, unknown>;
    expect(req.units).toMatchObject({ length: 'mm', force: 'kN', modulus: 'GPa', area: 'mm2' });
    expect(req.segments).toEqual([
      expect.objectContaining({ length: 500, E: 200, A: 400 }),
      expect.objectContaining({ length: 500, E: 200, A: 200 }),
    ]);
  });
  it('creates beam nodes at loads, supports and load ends', () => {
    const m = JSON.parse(JSON.stringify(MODULES.beam.examples[2].model)); // overhang
    const s = MODULES.beam.scene(m);
    expect(s.nodes.map((n) => n.x)).toEqual([0, 6, 8]);
    expect(s.supports.map((x) => x.type)).toEqual(['pin', 'roller']);
  });
});

describe('diagram markers', () => {
  it('labels max, min and zero crossings', () => {
    const x = [0, 1, 2, 3, 4];
    const y = [24, 12, 0.0, -12, -24];
    const m = markers(x, y);
    expect(m.find((k) => k.kind === 'max')).toMatchObject({ x: 0, y: 24 });
    expect(m.find((k) => k.kind === 'min')).toMatchObject({ x: 4, y: -24 });
  });
  it('finds a crossing between samples', () => {
    const m = markers([0, 1, 2], [10, -10, -20]);
    expect(m.filter((k) => k.kind === 'zero').map((k) => k.x)).toEqual([0.5]);
  });
});
