import { useState, type ReactNode } from 'react';
import type { SolveResponse } from '../api/types';
import { keyResults } from '../ai/assistant';
import { fields, isNominal } from '../ai/missing';
import { WANT_LABEL, type Interpretation, type Problem } from '../ai/problem';
import { formatQ } from '../ai/quantity';
import { DiagramsTab, StepCard, Tex } from '../components/tabs';
import { fmt } from '../lib/format';
import { MODULES } from '../modules';
import type { Model } from '../modules/types';

const GOVERNING: Record<Problem['kind'], string[]> = {
  axial: ['\\dfrac{d}{dx}\\left(A(x)E\\,\\dfrac{du}{dx}\\right) + q(x) = 0', '\\varepsilon = \\dfrac{du}{dx} - \\alpha\\Delta T,\\qquad \\sigma = E\\varepsilon,\\qquad N = \\sigma A'],
  beam: ['EI\\,\\dfrac{d^4v}{dx^4} = w(x)', 'M = EI\\,\\dfrac{d^2v}{dx^2},\\qquad V = \\dfrac{dM}{dx},\\qquad \\sigma = -\\dfrac{M\\,y}{I}'],
  truss: ['N = \\dfrac{AE}{L}\\,\\Delta L,\\qquad \\Delta L = (u_j - u_i)\\cos\\theta + (v_j - v_i)\\sin\\theta', '\\textstyle\\sum F_x = 0,\\quad \\sum F_y = 0 \\text{ at every joint}'],
};

const ASSUME: Record<Problem['kind'], string[]> = {
  axial: ['Linear elastic, homogeneous, isotropic material.', 'Small displacements; plane sections remain plane.', 'Uniaxial stress: σ = N/A over each cross-section.', 'Loads act along the bar axis.'],
  beam: ['Euler–Bernoulli beam theory: plane sections remain plane and normal to the neutral axis; shear deformation neglected.', 'Linear elastic material, small deflections and slopes.', 'Loads act in the plane of bending, perpendicular to the beam axis.'],
  truss: ['Members are straight two-force members joined by frictionless pins.', 'Loads act only at the joints.', 'Linear elastic material, small displacements.'],
};

function Section({ letter, title, children, open: o = true, id }: { letter: string; title: string; children: ReactNode; open?: boolean; id?: string }) {
  const [open, setOpen] = useState(o);
  return (
    <section className="border-b border-ink-700" data-testid={id ?? `sol-${letter}`}>
      <button className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ink-900/60" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="num flex h-7 w-7 items-center justify-center rounded-sm border border-accent/50 text-[13px] text-accent">{letter}</span>
        <h3 className="flex-1 text-[14px] font-semibold tracking-[0.08em] uppercase">{title}</h3>
        <span className={`text-ink-400 ${open ? 'rotate-180' : ''}`}>▾</span>
      </button>
      {open && <div className="space-y-3 px-4 pb-4">{children}</div>}
    </section>
  );
}

export function SolutionReport({ text, interp, problem, model, res, onSimulate }: { text: string; interp: Interpretation; problem: Problem; model: Model; res: SolveResponse; onSimulate?: () => void }) {
  const k = problem.kind;
  const def = MODULES[k];
  const step = (n: number) => res.steps.find((s) => s.number === n);
  const card = (n: number) => {
    const s = step(n);
    return s ? <StepCard key={n} step={s} formulas={def.formulas[n] ?? []} still /> : null;
  };
  const fs = fields(problem).filter((f) => f.value);
  const assumed = fs.filter((f) => f.origin === 'assumed');
  const kr = keyResults(problem, res);
  const nominal = (k === 'beam' && isNominal(problem.EI)) || (k === 'truss' && (isNominal(problem.E) || isNominal(problem.A)));
  return (
    <div className="pb-8" data-testid="solution">
      <Section letter="A" title="Given data">
        <p className="text-[13px] italic leading-6 text-ink-300">“{text}”</p>
        <table className="w-full text-[13px]">
          <thead><tr className="text-left text-ink-400"><th className="py-1 pr-2 font-medium">Quantity</th><th className="pr-2 font-medium">Value</th><th className="font-medium">Source</th></tr></thead>
          <tbody>
            {fs.map((f) => (
              <tr key={f.id} className="border-t border-ink-800">
                <td className="py-1 pr-2 text-ink-300">{f.group === f.label ? f.label : `${f.group} · ${f.label}`}</td>
                <td className="num pr-2 text-ink-100">{f.kind === 'select' ? f.options?.find((o) => o.value === f.value)?.label ?? f.value : f.value}</td>
                <td className="text-ink-400">{f.origin === 'assumed' ? 'approved assumption' : f.origin === 'user' ? 'edited in review' : f.level === 'derived' ? 'calculated from geometry' : 'from the problem text'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="text-[12px] text-ink-400">Solver units: length {model.units.length}, force {model.units.force}, E {model.units.modulus}, area {model.units.area}, I {model.units.inertia}; displacements in {res.units.displacement}, stresses in {res.units.stress}.</div>
        {problem.wants.length > 0 && <div className="text-[13px] text-ink-300">Required: {problem.wants.map((w) => WANT_LABEL[w]).join(', ')}.</div>}
      </Section>
      <Section letter="B" title="Engineering assumptions">
        <ul className="space-y-1 text-[13px] text-ink-200">{ASSUME[k].map((a) => <li key={a}>• {a}</li>)}</ul>
        {interp.notes.length > 0 && <><div className="text-[11px] tracking-wider text-ink-400 uppercase">How the problem text was read</div><ul className="space-y-1 text-[13px] text-ink-200">{interp.notes.map((a) => <li key={a}>• {a}</li>)}</ul></>}
        {assumed.length > 0 && <><div className="text-[11px] tracking-wider text-warn uppercase">Assumptions you approved</div><ul className="space-y-1 text-[13px] text-ink-200">{assumed.map((f) => <li key={f.id}>• {f.label} = {f.value}</li>)}</ul></>}
        {nominal && <div className="rounded-sm border border-warn/40 bg-warn/10 p-2 text-[12.5px] text-warn">A nominal stiffness was approved, so displacement results have no physical meaning and are left out of the answers.</div>}
      </Section>
      <Section letter="C" title="Governing equations">
        {GOVERNING[k].map((t) => <Tex key={t} tex={t} />)}
      </Section>
      <Section letter="D" title="Formulation">{card(1)}{card(2)}</Section>
      <Section letter="E" title="Element stiffness matrices">{card(3)}</Section>
      <Section letter="F" title="Global stiffness matrix">{card(4)}</Section>
      <Section letter="G" title="Boundary conditions">{card(5)}{card(6)}</Section>
      <Section letter="H" title="Displacement calculations">{card(7)}</Section>
      <Section letter="I" title="Reaction forces">{card(9)}</Section>
      <Section letter="J" title="Internal forces">{card(8)}</Section>
      <Section letter="K" title="Stress and deformation">
        {k !== 'truss' && <div className="rounded-sm border border-ink-700"><DiagramsTab kind={k} res={res} model={model} /></div>}
        <ul className="space-y-1 text-[13px]">
          {kr.filter((x) => !x.key.startsWith('R')).map((x) => <li key={x.key}><span className="text-ink-400">{x.label}:</span> <span className="num text-ink-100">{fmt(x.value, 5)} {x.unit}</span> <span className="text-ink-500">{x.where}</span></li>)}
        </ul>
      </Section>
      <Section letter="L" title="Equilibrium verification">
        {card(10)}
        <div className={`rounded-sm border p-2 text-[13px] ${res.checks.passed ? 'border-ok/40 text-ok' : 'border-danger/40 text-danger'}`} data-testid="equilibrium-verdict">
          {res.checks.passed ? '✓ Equilibrium satisfied' : '✗ Equilibrium NOT satisfied'}: largest relative residual {res.checks.max_relative_residual.toExponential(2)}
        </div>
      </Section>
      <Section letter="M" title="Final answers" id="sol-M">
        <table className="w-full text-[14px]" data-testid="final-answers">
          <tbody>
            {kr.map((x) => (
              <tr key={x.key} className="border-t border-ink-800">
                <td className="py-1.5 pr-3 text-ink-300">{x.label}</td>
                <td className="num pr-3 text-right font-semibold text-ink-50">{fmt(x.value, 5)} {x.unit}</td>
                <td className="text-[12px] text-ink-500">{x.where}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {k === 'beam' && problem.length && <div className="text-[12px] text-ink-500">Beam length {formatQ(problem.length.si, 'length')}. Signs: upward force +, sagging moment +, upward deflection +.</div>}
        {k === 'truss' && <div className="text-[12px] text-ink-500">Member forces: tension +, compression −.</div>}
        <div className="text-[12px] text-ink-500">Every number above is the output of the FEM solver; none was produced by the interpreter.</div>
      </Section>
      {onSimulate && (
        <div className="m-4 flex flex-wrap items-center gap-4 rounded-sm border border-accent/50 bg-accent/5 p-4" data-testid="simulate-cta">
          <div className="min-w-[220px] flex-1">
            <div className="text-[13px] font-semibold tracking-[0.14em] text-accent uppercase">Simulate this structure</div>
            <p className="mt-1 text-[13px] text-ink-300">Open the full simulation: 3D model with contour plots, deformed shape, diagrams, result tables and all ten solution steps. Every input (lengths, sections, material, loads, supports, units, boundary-condition method) can be changed, and the solver re-runs on each change so you can see how the structure behaves.</p>
          </div>
          <button className="btn btn-accent h-11 px-6 text-[15px] font-semibold" onClick={onSimulate} data-testid="simulate">▶ Simulate</button>
        </div>
      )}
    </div>
  );
}
