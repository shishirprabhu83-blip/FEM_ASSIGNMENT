import type { ModuleKind, SolveResponse } from '../api/types';
import type { Fig } from '../components/Plot';
import type { Model } from '../modules/types';
import { fmt } from './format';
import { dimLabel } from './units';

const ACCENT = '#7c9cff';
const GRID = '#262b32';
const TXT = '#c4cad2';

export interface Panel {
  name: string;
  unit: string;
  x: number[];
  y: number[];
}

/** Max, min and zero-crossing labels for one diagram. */
export function markers(x: number[], y: number[]) {
  const out: { x: number; y: number; kind: 'max' | 'min' | 'zero' }[] = [];
  if (!y.length) return out;
  const scale = Math.max(...y.map(Math.abs));
  if (!(scale > 0)) return out;
  const tol = 1e-9 * scale;
  let iMax = 0, iMin = 0;
  y.forEach((v, i) => {
    if (v > y[iMax]) iMax = i;
    if (v < y[iMin]) iMin = i;
  });
  if (y[iMax] > tol) out.push({ x: x[iMax], y: y[iMax], kind: 'max' });
  if (y[iMin] < -tol) out.push({ x: x[iMin], y: y[iMin], kind: 'min' });
  const span = Math.max(...x) - Math.min(...x) || 1;
  const zeros: number[] = [];
  for (let i = 0; i < y.length - 1; i++) {
    const a = y[i], b = y[i + 1];
    if (Math.abs(a) <= tol || Math.abs(b) <= tol || a * b > 0) continue;
    const xc = x[i + 1] === x[i] ? x[i] : x[i] - (a * (x[i + 1] - x[i])) / (b - a);
    if (!zeros.some((z) => Math.abs(z - xc) < 1e-6 * span)) zeros.push(xc);
  }
  zeros.slice(0, 6).forEach((z) => out.push({ x: z, y: 0, kind: 'zero' }));
  return out;
}

function stacked(panels: Panel[], xUnit: string, extra?: { data: Record<string, unknown>[]; annotations: Record<string, unknown>[]; yRange?: number[] }): Fig {
  const n = panels.length + (extra ? 1 : 0);
  const gap = 0.045;
  const h = (1 - gap * (n - 1)) / n;
  const layout: Record<string, unknown> = {
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: '#111418',
    font: { family: 'Inter, system-ui, sans-serif', color: TXT, size: 12 },
    margin: { l: 92, r: 24, t: 14, b: 44 },
    hovermode: 'x unified',
    hoverlabel: { bgcolor: '#1c2025', bordercolor: '#4a525d', font: { family: 'JetBrains Mono, monospace', color: '#e6e9ed', size: 12 } },
    showlegend: false,
    xaxis: {
      anchor: `y${n > 1 ? n : ''}`, title: { text: `x (${xUnit})` }, gridcolor: GRID, zeroline: false,
      showspikes: true, spikemode: 'across', spikesnap: 'cursor', spikecolor: '#98a1ad', spikethickness: 1, spikedash: 'dot',
    },
  };
  const data: Record<string, unknown>[] = [];
  const annotations: Record<string, unknown>[] = [];
  const axis = (i: number) => (i === 0 ? '' : String(i + 1));
  let row = 0;
  if (extra) {
    layout.yaxis = { domain: [1 - h, 1], gridcolor: GRID, zerolinecolor: '#6b7480', title: { text: 'Loading' }, anchor: 'x', ...(extra.yRange ? { range: extra.yRange } : {}) };
    data.push(...extra.data);
    annotations.push(...extra.annotations);
    row = 1;
  }
  panels.forEach((p, k) => {
    const i = row + k;
    const top = 1 - i * (h + gap);
    const ya = `y${axis(i)}`;
    layout[`yaxis${axis(i)}`] = {
      domain: [Math.max(0, top - h), top], gridcolor: GRID, zerolinecolor: '#6b7480', zerolinewidth: 1.5, anchor: 'x',
      title: { text: `${p.name}<br><span style="font-size:11px">(${p.unit})</span>` },
    };
    data.push({
      x: p.x, y: p.y, type: 'scatter', mode: 'lines', xaxis: 'x', yaxis: ya, name: p.name,
      line: { color: ACCENT, width: 2.2 }, fill: 'tozeroy', fillcolor: 'rgba(124,156,255,0.13)',
      hovertemplate: `%{y:.5~g} ${p.unit === '-' ? '' : p.unit}`,
    });
    for (const mk of markers(p.x, p.y)) {
      const zero = mk.kind === 'zero';
      annotations.push({
        x: mk.x, y: mk.y, xref: 'x', yref: ya, showarrow: true, arrowhead: 0, arrowcolor: zero ? '#98a1ad' : ACCENT,
        ax: 0, ay: zero ? -16 : mk.kind === 'max' ? -20 : 20,
        text: zero ? `0 @ ${fmt(mk.x)}` : `${mk.kind} ${fmt(mk.y)} @ ${fmt(mk.x)}`,
        font: { family: 'JetBrains Mono, monospace', size: 11, color: zero ? '#c4cad2' : '#e6e9ed' },
        bgcolor: '#0d0f12cc', borderpad: 2,
      });
    }
  });
  layout.annotations = annotations;
  return { data, layout };
}

function beamLoading(model: Model) {
  const u = model.units;
  const L = Number(model.scalars.length);
  const data: Record<string, unknown>[] = [];
  const annotations: Record<string, unknown>[] = [];
  const dl = [
    ...(model.tables.udls ?? []).map((r) => [Number(r.x_start), Number(r.x_end), Number(r.w), Number(r.w)]),
    ...(model.tables.uvls ?? []).map((r) => [Number(r.x_start), Number(r.x_end), Number(r.w_start), Number(r.w_end)]),
  ];
  const wMax = Math.max(...dl.flatMap((d) => [Math.abs(d[2]), Math.abs(d[3])]), 0);
  const ext = wMax > 0 ? wMax * 1.6 : 1;
  data.push({ x: [0, L], y: [0, 0], xaxis: 'x', yaxis: 'y', mode: 'lines', line: { color: '#e6e9ed', width: 5 }, hoverinfo: 'skip' });
  dl.forEach(([a, b, w1, w2]) => {
    data.push({
      x: [a, a, b, b, a], y: [0, w1, w2, 0, 0], xaxis: 'x', yaxis: 'y', mode: 'lines', fill: 'toself',
      fillcolor: 'rgba(124,156,255,0.22)', line: { color: ACCENT, width: 1.5 }, name: 'w',
      hovertemplate: `w %{y:.4~g} ${dimLabel('dist', u)}`,
    });
  });
  for (const r of model.tables.point_loads ?? []) {
    const P = Number(r.P);
    annotations.push({
      x: Number(r.x), y: 0, xref: 'x', yref: 'y', showarrow: true, arrowhead: 2, arrowsize: 1.3, arrowwidth: 2.2, arrowcolor: ACCENT,
      ax: 0, ay: P < 0 ? -46 : 46, text: `${fmt(Math.abs(P))} ${u.force}`,
      font: { family: 'JetBrains Mono, monospace', size: 11, color: ACCENT },
    });
  }
  for (const r of model.tables.point_moments ?? []) {
    const M = Number(r.M);
    annotations.push({ x: Number(r.x), y: ext * 0.45, xref: 'x', yref: 'y', showarrow: false,
      text: `${M > 0 ? '↺' : '↻'} ${fmt(Math.abs(M))} ${dimLabel('moment', u)}`, font: { family: 'JetBrains Mono, monospace', size: 12, color: ACCENT } });
  }
  const sx: number[] = [], sy: number[] = [], sym: string[] = [], txt: string[] = [];
  for (const r of model.tables.supports ?? []) {
    sx.push(Number(r.x));
    sy.push(-ext * 0.12);
    sym.push(r.type === 'fixed' ? 'square' : r.type === 'spring' ? 'diamond' : r.type === 'roller' ? 'circle' : 'triangle-up');
    txt.push(r.type);
  }
  data.push({ x: sx, y: sy, xaxis: 'x', yaxis: 'y', mode: 'markers', marker: { symbol: sym, size: 13, color: '#b9c1cc' }, text: txt, hovertemplate: '%{text}' });
  return { data, annotations, yRange: [-ext, ext] };
}

/** Stacked diagrams sharing one x axis. Returns null for the truss (drawn as SVG). */
export function diagramFigure(kind: ModuleKind, res: SolveResponse, model: Model): Fig | null {
  const P = res.plots;
  const U = res.units;
  if (kind === 'axial') {
    return stacked([
      { name: 'Axial force N', unit: U.force, x: P.axial_force.x, y: P.axial_force.y },
      { name: 'Displacement u', unit: U.displacement, x: P.displacement.x, y: P.displacement.y },
      { name: 'Stress σ', unit: U.stress, x: P.stress.x, y: P.stress.y },
    ], U.length);
  }
  if (kind === 'beam') {
    return stacked([
      { name: 'Shear force V', unit: U.force, x: P.shear_force.x, y: P.shear_force.y },
      { name: 'Bending moment M', unit: U.moment, x: P.bending_moment.x, y: P.bending_moment.y },
      { name: 'Slope θ', unit: 'rad', x: P.slope.x, y: P.slope.y },
      { name: 'Deflection v', unit: U.displacement, x: P.deflection.x, y: P.deflection.y },
    ], U.length, beamLoading(model));
  }
  return null;
}

export const diagramHeight = (kind: ModuleKind) => (kind === 'beam' ? 5 * 150 + 60 : 3 * 170 + 60);
