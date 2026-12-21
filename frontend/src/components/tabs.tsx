import gsap from 'gsap';
import katex from 'katex';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ModuleKind, SolveResponse, Step, StepMatrix } from '../api/types';
import { prefersReducedMotion, useAnimUI } from '../lib/anim';
import { BANDS, rainbow, rgbCss, normalise } from '../lib/colormap';
import { diagramFigure, diagramHeight } from '../lib/diagrams';
import { fmt } from '../lib/format';
import { projectInfo, teamLine } from '../config/projectInfo';
import { MODULES } from '../modules';
import type { Model } from '../modules/types';
import { Plot, type Fig } from './Plot';
import { TrussDiagram } from './TrussDiagram';

/* ------------------------------------------------------------ diagrams */
export function DiagramsTab({ kind, res, model }: { kind: ModuleKind; res: SolveResponse; model: Model }) {
  const reveal = useAnimUI((s) => s.diagram);
  const fig = useMemo(() => diagramFigure(kind, res, model), [kind, res, model]);
  if (kind === 'truss') return <div className="h-full p-3"><TrussDiagram res={res} reveal={reveal} /></div>;
  if (!fig) return null;
  return (
    <div className="relative px-2" style={{ height: diagramHeight(kind) }} data-testid="diagrams">
      <Plot fig={fig} className="h-full w-full" testId="diagram-plot" />
      {reveal < 1 && (
        <div className="pointer-events-none absolute bottom-0 top-0 bg-ink-900" style={{ left: `calc(100px + (100% - 132px) * ${reveal})`, right: 8 }} />
      )}
      <div className="pointer-events-none absolute right-6 top-2 text-[11px] text-ink-400">hover to read all diagrams at one x</div>
    </div>
  );
}

/* ------------------------------------------------------------ contour data */
const discreteScale = () =>
  Array.from({ length: BANDS }, (_, i) => {
    const c = rgbCss(rainbow((i + 0.5) / BANDS, BANDS));
    return [[i / BANDS, c], [(i + 1) / BANDS, c]];
  }).flat();

export function ContourTab({ kind, res }: { kind: ModuleKind; res: SolveResponse }) {
  const c = res.contour;
  const fig = useMemo<Fig>(() => {
    const base = {
      paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: '#111418', font: { color: '#c4cad2', family: 'Inter, sans-serif' },
      margin: { l: 70, r: 20, t: 30, b: 46 }, showlegend: false,
      title: { text: `${c.quantity} (${c.unit}) from the solver`, font: { size: 13 } },
      yaxis: { gridcolor: '#262b32', zerolinecolor: '#6b7480', title: { text: c.unit } },
    };
    const marker = (vals: number[]) => ({ color: vals, colorscale: discreteScale(), cmin: c.min, cmax: c.max === c.min ? c.min + 1 : c.max, size: 7,
      colorbar: { thickness: 12, tickfont: { family: 'JetBrains Mono, monospace', size: 11 } } });
    if (kind === 'truss') {
      const vals = c.elements.map((e) => e.values[0]);
      return { data: [{ type: 'bar', x: c.elements.map((e) => `M${e.element}`), y: vals, marker: { ...marker(vals), size: undefined }, hovertemplate: `%{x}: %{y:.4~g} ${c.unit}<extra></extra>` }],
        layout: { ...base, xaxis: { title: { text: 'Member' }, gridcolor: '#262b32' } } };
    }
    const xs = c.elements.flatMap((e) => e.x), vs = c.elements.flatMap((e) => e.values);
    return {
      data: [{ type: 'scatter', mode: 'markers', x: xs, y: vs, marker: marker(vs), hovertemplate: `x %{x:.4~g}: %{y:.4~g} ${c.unit}<extra></extra>` }],
      layout: { ...base, xaxis: { title: { text: `x (${res.units.length})` }, gridcolor: '#262b32' } },
    };
  }, [c, kind, res.units.length]);
  return (
    <div className="grid h-full grid-cols-[1fr_340px] gap-3 p-3" data-testid="contour-tab">
      <div className="min-h-[280px]"><Plot fig={fig} className="h-full w-full" /></div>
      <div className="scroll-thin overflow-y-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-ink-900 text-left text-xs text-ink-300">
            <tr><th className="py-1">{kind === 'truss' ? 'Member' : 'Element'}</th><th>Min ({c.unit})</th><th>Max ({c.unit})</th></tr>
          </thead>
          <tbody>
            {c.elements.map((e) => (
              <tr key={e.element} className="border-t border-ink-700">
                <td className="py-1">{e.element}</td>
                {[e.min, e.max].map((v, i) => (
                  <td key={i} className="num">
                    <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: rgbCss(rainbow(normalise(v, c.min, c.max), BANDS)) }} />
                    {fmt(v)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-ink-400">Colours use the same 9-band scale as the 3D legend: global min {fmt(c.min)}, max {fmt(c.max)} {c.unit}.</p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ steps */
function texNum(v: number): string {
  const s = fmt(v, 4);
  const m = /^(-?[\d.]+)e(-?\d+)$/.exec(s);
  return m ? `${m[1]}{\\times}10^{${m[2]}}` : s;
}
function texLabel(l: string): string {
  const m = /^([a-zA-Zθ]+?)(\d+)([a-z]?)$/.exec(l);
  if (!m) return `\\text{${l.replace(/_/g, ' ')}}`;
  const base = m[1] === 'θ' ? '\\theta' : m[1];
  return `${base}_{${m[2]}${m[3] ? `${m[3]}` : ''}}`;
}
function texName(name: string, vector: boolean): string {
  const [head, ...rest] = name.split('_');
  const sub = rest.length ? `_{\\text{${rest.join(' ')}}}` : '';
  const m = /^([a-zA-Z]+)(\d+)$/.exec(head);
  const core = m ? `${m[1]}_{${m[2]}}${sub}` : `${head}${sub}`;
  return vector ? `\\{${core}\\}` : `[${core}]`;
}
export function matrixTex(M: StepMatrix): string {
  const vector = M.kind === 'vector';
  const exp = Math.round(Math.log10(M.scale));
  const sc = M.scale !== 1 ? `10^{${exp}}\\times ` : '';
  const body = M.scaled.map((r) => r.map(texNum).join(' & ')).join(' \\\\ ');
  const env = vector ? 'Bmatrix' : 'bmatrix';
  const labels = M.row_labels ? `\\;\\begin{matrix}${M.row_labels.map(texLabel).join(' \\\\ ')}\\end{matrix}` : '';
  const unit = M.unit ? `\\quad \\text{(${M.unit.replace(/·/g, '\\cdot ')})}` : '';
  return `${texName(M.name, vector)} = ${sc}\\begin{${env}}${body}\\end{${env}}${labels}${unit}`;
}

export function Tex({ tex, small }: { tex: string; small?: boolean }) {
  const html = useMemo(() => katex.renderToString(tex, { displayMode: true, throwOnError: false, strict: false }), [tex]);
  return <div className={`overflow-x-auto ${small ? 'text-[0.78em]' : ''}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function StepCard({ step, formulas, still = false }: { step: Step; formulas: string[]; still?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [allMats, setAllMats] = useState(false);
  useEffect(() => {
    if (!ref.current || still || prefersReducedMotion()) return;
    gsap.fromTo(ref.current, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.45, ease: 'power2.out' });
  }, []);
  const [open, setOpen] = useState(true);
  const mats = allMats ? step.matrices : step.matrices.slice(0, 8);
  return (
    <div ref={ref} className="panel relative overflow-hidden rounded-sm p-4 pl-5" data-testid="step-card">
      <span className="absolute inset-y-0 left-0 w-0.5 bg-gradient-to-b from-accent to-cyan" />
      <button className={`flex w-full items-center gap-3 text-left ${open ? 'mb-2' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="num text-[11px] tracking-[0.2em] text-accent">STEP {String(step.number).padStart(2, '0')}</span>
        <h3 className="flex-1 text-base font-semibold">{step.title}</h3>
        <span className={`text-ink-400 transition-transform ${open ? 'rotate-180' : ''}`}>▾</span>
      </button>
      {open && <>
      {formulas.length > 0 && (
        <div className="mb-2 rounded-md border border-ink-700 bg-ink-950/60 px-3">
          <div className="pt-2 text-[11px] uppercase tracking-wider text-ink-400">Formula</div>
          {formulas.map((f, i) => <Tex key={i} tex={f} />)}
        </div>
      )}
      {step.text.filter(Boolean).map((t, i) => <p key={i} className="mb-1 text-[13.5px] leading-6 text-ink-200">{t}</p>)}
      {step.equations.length > 0 && (
        <div className="my-2">
          <div className="text-[11px] uppercase tracking-wider text-ink-400">Substitution</div>
          {step.equations.map((e, i) => <div key={i} className="num whitespace-pre-wrap text-[13px] leading-6 text-ink-100">{e}</div>)}
        </div>
      )}
      {mats.map((m, i) => (
        <div key={i} className="my-1">
          <Tex tex={matrixTex(m)} small={m.shape[0] > 8} />
        </div>
      ))}
      {step.matrices.length > 8 && (
        <button className="btn btn-sm my-1" onClick={() => setAllMats(!allMats)}>
          {allMats ? 'Show fewer matrices' : `Show all ${step.matrices.length} matrices`}
        </button>
      )}
      {step.tables.map((t, i) => (
        <div key={i} className="my-2 overflow-x-auto">
          <div className="mb-1 text-[11px] uppercase tracking-wider text-ink-400">{t.title}</div>
          <table className="text-[13px]">
            <thead><tr>{t.columns.map((c) => <th key={c} className="border-b border-ink-600 px-2 py-1 text-left font-medium text-ink-300">{c}</th>)}</tr></thead>
            <tbody>{t.rows.map((r, j) => <tr key={j}>{r.map((v, k) => <td key={k} className="num border-b border-ink-800 px-2 py-0.5">{String(v)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ))}
      </>}
    </div>
  );
}

/** Plain-text / Markdown rendering of the solver's steps (for copy and export). */
export function stepsMarkdown(kind: ModuleKind, res: SolveResponse): string {
  const out: string[] = [`# ${projectInfo.title}: ${MODULES[kind].title} solution`, '', `${projectInfo.university} · ${teamLine()} · Guide: ${projectInfo.guide.name}`, ''];
  for (const st of res.steps) {
    out.push(`## Step ${String(st.number).padStart(2, '0')}: ${st.title}`, '');
    st.text.filter(Boolean).forEach((t) => out.push(t, ''));
    if (st.equations.length) out.push('```', ...st.equations, '```', '');
    for (const m of st.matrices) out.push(`${m.name}${m.unit ? ` (${m.unit})` : ''}:`, '```', m.text, '```', '');
    for (const t of st.tables) {
      out.push(`**${t.title}**`, '', `| ${t.columns.join(' | ')} |`, `|${t.columns.map(() => '---').join('|')}|`);
      t.rows.forEach((r) => out.push(`| ${r.map(String).join(' | ')} |`));
      out.push('');
    }
  }
  return out.join('\n');
}

export function StepsTab({ kind, res, startAll }: { kind: ModuleKind; res: SolveResponse; startAll?: boolean }) {
  const [shown, setShown] = useState(startAll ? res.steps.length : 1);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setShown(startAll ? res.steps.length : 1);
  }, [res, startAll]);
  const f = MODULES[kind].formulas;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(stepsMarkdown(kind, res));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([stepsMarkdown(kind, res)], { type: 'text/markdown' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `fem-studio-${kind}-solution.md`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="space-y-3 p-3" data-testid="steps-tab">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 bg-ink-900/95 py-1 backdrop-blur">
        <span className="text-sm text-ink-300">Showing {shown} of {res.steps.length} steps</span>
        <div className="mx-1 h-1 w-24 overflow-hidden rounded-full bg-ink-700"><div className="h-full bg-accent transition-[width] duration-300" style={{ width: `${(100 * shown) / res.steps.length}%` }} /></div>
        <button className="btn btn-sm btn-accent" disabled={shown >= res.steps.length} onClick={() => setShown((n) => n + 1)} data-testid="next-step">Next step →</button>
        <button className="btn btn-sm" disabled={shown >= res.steps.length} onClick={() => setShown(res.steps.length)} data-testid="show-all">Expand all</button>
        <button className="btn btn-sm" disabled={shown <= 1} onClick={() => setShown(1)}>Collapse</button>
        <div className="flex-1" />
        <button className="btn btn-sm" onClick={() => void copy()} data-testid="copy-steps">{copied ? 'Copied ✓' : 'Copy'}</button>
        <button className="btn btn-sm" onClick={download} data-testid="export-steps">Export .md</button>
      </div>
      {res.steps.slice(0, shown).map((s) => <StepCard key={`${s.number}`} step={s} formulas={f[s.number] ?? []} />)}
    </div>
  );
}

/* ------------------------------------------------------------ tables */
function flatten(rec: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v)) out[`${k}.${k2}`] = v2;
    else out[k] = v;
  }
  return out;
}
function unitFor(key: string, U: Record<string, string>): string {
  const k = key.toLowerCase();
  if (/^(u|v|ux|uy|elongation)$/.test(key)) return U.displacement;
  if (k === 'theta') return 'rad';
  if (/stress|^e$/.test(k)) return U.stress;
  if (/moment|^m_/.test(k) || key.endsWith('.M_i') || key.endsWith('.M_j')) return U.moment;
  if (/force|shear|^rx$|^ry$|^rn$|resultant|^value$|^fx$|^fy$|^load$|\.v_/.test(k)) return U.force;
  if (/^(x|y|x_start|x_end|length)$/.test(k)) return U.length;
  return '';
}
function DataTable({ title, rows, U }: { title: string; rows: Record<string, unknown>[]; U: Record<string, string> }) {
  const flat = rows.map(flatten);
  const cols = [...new Set(flat.flatMap((r) => Object.keys(r)))];
  return (
    <div className="min-w-0">
      <h4 className="mb-1 text-sm font-semibold text-ink-200">{title}</h4>
      <div className="scroll-thin overflow-x-auto">
        <table className="text-[13px]">
          <thead><tr>{cols.map((c) => {
            const u = c === 'value' ? '' : unitFor(c, U);
            return <th key={c} className="whitespace-nowrap border-b border-ink-600 px-2 py-1 text-left font-medium text-ink-300">{c}{u ? ` (${u})` : ''}</th>;
          })}</tr></thead>
          <tbody>
            {flat.map((r, i) => (
              <tr key={i} className="hover:bg-ink-800">
                {cols.map((c) => {
                  const v = r[c];
                  const t = typeof v === 'number' ? fmt(v, 5) : Array.isArray(v) ? v.map((x) => (typeof x === 'number' ? fmt(x) : String(x))).join(', ') : v === undefined || v === null ? '' : String(v);
                  return <td key={c} className="num whitespace-nowrap border-b border-ink-800 px-2 py-0.5">{t}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
export function TablesTab({ res }: { res: SolveResponse }) {
  return (
    <div className="space-y-4 p-3" data-testid="tables-tab">
      <DataTable title="Nodes" rows={res.nodes} U={res.units} />
      <DataTable title="Elements" rows={res.elements} U={res.units} />
      <DataTable title="Reactions" rows={res.reactions as unknown as Record<string, unknown>[]} U={res.units} />
      <DataTable title="Equilibrium check" rows={res.checks.equilibrium as unknown as Record<string, unknown>[]} U={{ ...res.units, force: '' }} />
    </div>
  );
}
