/*
 * Solves every built-in example on the running backend (FEM_API, default
 * http://127.0.0.1:8000) and checks that the 3D contour data is taken from
 * the backend's own numbers. Skipped when the backend is not running.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ModuleKind, SolveResponse } from '../api/types';
import { MODULES } from '../modules';
import { buildField, fieldOptions, makeXf } from './fields';
import { diagramFigure } from './diagrams';

const API = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.FEM_API ?? 'http://127.0.0.1:8000';
let up = false;

beforeAll(async () => {
  try {
    const r = await fetch(`${API}/health`);
    up = r.ok;
  } catch {
    up = false;
  }
});

async function post(kind: ModuleKind, body: unknown): Promise<SolveResponse> {
  const r = await fetch(`${API}/solve/${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(JSON.stringify(j));
  return j as SolveResponse;
}

const cases = (Object.keys(MODULES) as ModuleKind[]).flatMap((k) => MODULES[k].examples.map((ex, i) => [k, i, ex.name] as const));

describe.each(cases)('%s example %i: %s', (kind, i) => {
  it('solves and every result field is built from backend values', async (ctx) => {
    if (!up) ctx.skip();
    const def = MODULES[kind];
    const model = def.examples[i].model;
    const res = await post(kind, def.buildRequest(model));
    expect(res.checks.passed).toBe(true);
    expect(res.steps).toHaveLength(10);
    const scene = def.scene(model);
    // the frontend's automatic nodes match the backend's
    if (kind !== 'truss') expect(scene.nodes.length).toBe(res.nodes.length);
    const xf = makeXf(scene);
    for (const opt of fieldOptions(kind, res)) {
      const f = buildField(kind, opt.key, res, scene, model.units, xf);
      expect(f.parts.length).toBe(res.elements.length);
      expect(Number.isFinite(f.min) && Number.isFinite(f.max)).toBe(true);
      if (kind !== 'beam' && opt.key === 'stress') {
        expect(f.min).toBeCloseTo(res.contour.min, 9);
        expect(f.max).toBeCloseTo(res.contour.max, 9);
      }
      if (kind === 'beam' && opt.key === 'bstress') {
        const all = [...res.plots.bending_stress_top.y, ...res.plots.bending_stress_bottom.y];
        expect(f.max).toBeCloseTo(Math.max(...all), 9);
        expect(f.min).toBeCloseTo(Math.min(...all), 9);
      }
      if (opt.key === 'dirX' && kind === 'truss') {
        const ux = res.nodes.map((n) => Number(n.ux));
        expect(f.max).toBeCloseTo(Math.max(...ux), 9);
        expect(f.min).toBeCloseTo(Math.min(...ux), 9);
      }
    }
    const fig = diagramFigure(kind, res, model);
    if (kind === 'truss') expect(fig).toBeNull();
    else expect(fig!.data.length).toBeGreaterThan(2);
  });
});

describe('required cases through the frontend request builder', () => {
  it('Test A/B/C/D values', async (ctx) => {
    if (!up) ctx.skip();
    const a = await post('axial', MODULES.axial.buildRequest(MODULES.axial.examples[0].model));
    expect(a.nodes.map((n) => n.u)).toEqual([0, 0.125, 0.375]);
    const b = await post('beam', MODULES.beam.buildRequest(MODULES.beam.examples[0].model));
    expect(b.summary.max_deflection).toMatchObject({ value: expect.closeTo(-33.3333, 3) });
    const c = await post('beam', MODULES.beam.buildRequest(MODULES.beam.examples[1].model));
    expect((c.summary.max_sagging_moment as { value: number }).value).toBeCloseTo(24, 6);
    const d = await post('truss', MODULES.truss.buildRequest(MODULES.truss.examples[0].model));
    expect(d.elements.map((e) => e.force)).toEqual([-40, 50]);
  });
});
