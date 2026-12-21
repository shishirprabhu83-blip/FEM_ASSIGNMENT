/**
 * Parameter review: every value the solver needs, what was read for it, and what is still
 * missing. Each missing value is one of
 *   essential  – the problem cannot be solved without it; the user must give it,
 *   optional   – used for an extra output only,
 *   derived    – calculated from stated geometry (shown, editable),
 *   assumable  – a stated textbook value may be used, but only after the user approves it.
 * Nothing is filled in without the user seeing it.
 */
import { formatQ, parseQuantity, type QDim } from './quantity';
import {
  clone, resolvePos, v, type AxialProblem, type BeamProblem, type Pos, type Problem, type QV, type TrussProblem,
} from './problem';

export type Level = 'given' | 'essential' | 'optional' | 'derived' | 'assumable';

export interface Field {
  id: string;
  group: string;
  label: string;
  kind: 'quantity' | 'position' | 'select' | 'text';
  dim?: QDim;
  options?: { value: string; label: string }[];
  /** current text ('' when missing) */
  value: string;
  level: Level;
  origin?: QV['origin'];
  /** why the value matters (shown for missing values) */
  message?: string;
  /** for assumable values: the proposal, applied only on approval */
  suggestion?: { text: string; reason: string; apply: (p: Problem) => void };
  placeholder?: string;
  /** writes typed text into the problem; returns an error message or null */
  set: (p: Problem, text: string) => string | null;
}

/** Textbook moduli (GPa) and expansion coefficients (1/°C) offered for approval when a material is named. */
export const MATERIAL_PROPS: Record<string, { E: number; alpha: number }> = {
  steel: { E: 200, alpha: 12e-6 },
  'stainless steel': { E: 193, alpha: 17.3e-6 },
  aluminium: { E: 70, alpha: 23e-6 },
  copper: { E: 117, alpha: 17e-6 },
  brass: { E: 100, alpha: 19e-6 },
  bronze: { E: 110, alpha: 18e-6 },
  'cast iron': { E: 100, alpha: 10.8e-6 },
  titanium: { E: 110, alpha: 8.6e-6 },
  concrete: { E: 30, alpha: 10e-6 },
  timber: { E: 11, alpha: 5e-6 },
};

/** Marks a value that only scales displacements (results that depend on it are hidden). */
export const NOMINAL = 'nominal';
export const isNominal = (q: QV | null | undefined) => q?.origin === 'assumed' && q.note === NOMINAL;

const qText = (q: QV | null) => (q ? q.text : '');
const posText = (p: Pos | null) => (p ? p.text : '');

function setQ(dim: QDim, put: (p: Problem, q: QV) => void) {
  return (p: Problem, text: string) => {
    const r = parseQuantity(text, dim);
    if (!r.ok) return r.error;
    put(p, v(r.q.si, r.q.text, 'user'));
    return null;
  };
}

/** "midspan", "free end", "left end", "2 m", "L/2", "0.25L" */
export function parsePos(text: string, L: number | null, freeAtLeft = false): Pos | string {
  const t = text.trim().toLowerCase();
  if (!t) return 'required';
  if (/^(?:mid-?span|centre|center|middle|mid-?point|l\s*\/\s*2|0?\.5\s*l)$/.test(t)) return { frac: 0.5, text: 'midspan' };
  if (/^(?:free\s+end|tip)$/.test(t)) return freeAtLeft ? { frac: 0, text: 'free end' } : { frac: 1, text: 'free end' };
  if (/^(?:right(?:\s+end)?|end\s+b|l)$/.test(t)) return { frac: 1, text: 'right end' };
  if (/^(?:left(?:\s+end)?|end\s+a|0)$/.test(t)) return { frac: 0, text: 'left end' };
  const f = /^(\d*\.?\d+)\s*\*?\s*l$|^l\s*\/\s*(\d+(?:\.\d+)?)$/.exec(t);
  if (f) {
    const frac = f[1] !== undefined ? Number(f[1]) : 1 / Number(f[2]);
    if (frac < 0 || frac > 1) return 'a fraction of L between 0 and 1';
    return { frac, text: text.trim() };
  }
  const r = parseQuantity(text, 'length');
  if (!r.ok) return `${r.error} (or midspan, free end, left end, right end, L/3 …)`;
  if (r.q.si < 0) return 'positions are measured from the left end and cannot be negative';
  if (L !== null && r.q.si > L * (1 + 1e-9)) return `beyond the end of the member (length ${formatQ(L, 'length')})`;
  return { si: r.q.si, text: r.q.text };
}

/* ---------------------------------------------------------------- beam */

function beamFields(p: BeamProblem): Field[] {
  const F: Field[] = [];
  const L = p.length?.si ?? null;
  const freeAtLeft = p.supportKind === 'cantilever' && p.supports[0]?.x.frac === 1;
  const B = (q: Problem) => q as BeamProblem;

  const SUP = [
    { value: 'simply_supported', label: 'Simply supported (pin + roller)' },
    { value: 'cantilever', label: 'Cantilever, fixed at the left' },
    { value: 'cantilever_right', label: 'Cantilever, fixed at the right' },
    { value: 'propped_cantilever', label: 'Propped cantilever (fixed + roller)' },
    { value: 'fixed_fixed', label: 'Fixed at both ends' },
  ];
  const supValue = p.supportKind === 'cantilever' && freeAtLeft ? 'cantilever_right' : p.supportKind ?? '';
  const supOptions = p.supportKind === 'explicit' || p.supportKind === 'overhanging'
    ? [{ value: p.supportKind, label: p.supports.map((s) => `${s.type} at ${s.x.text}`).join(', ') }, ...SUP]
    : SUP;
  F.push({
    id: 'supports', group: 'Supports', label: 'Support conditions', kind: 'select', options: supOptions, value: supValue,
    level: p.supports.length ? 'given' : 'essential',
    message: p.supports.length ? undefined : 'The support conditions are not stated. They decide the reactions and the whole solution.',
    set: (q, t) => {
      const b = B(q);
      if (t === b.supportKind || t === '') return null;
      const at = (frac: number, text: string): Pos => ({ frac, text });
      b.supportKind = t === 'cantilever_right' ? 'cantilever' : (t as BeamProblem['supportKind']);
      b.supports = t === 'simply_supported' ? [{ x: at(0, 'left end'), type: 'pinned' }, { x: at(1, 'right end'), type: 'roller' }]
        : t === 'cantilever' ? [{ x: at(0, 'left end'), type: 'fixed' }]
        : t === 'cantilever_right' ? [{ x: at(1, 'right end'), type: 'fixed' }]
        : t === 'propped_cantilever' ? [{ x: at(0, 'left end'), type: 'fixed' }, { x: at(1, 'right end'), type: 'roller' }]
        : [{ x: at(0, 'left end'), type: 'fixed' }, { x: at(1, 'right end'), type: 'fixed' }];
      return null;
    },
  });
  F.push({
    id: 'length', group: 'Geometry', label: 'Beam length L', kind: 'quantity', dim: 'length', value: qText(p.length), origin: p.length?.origin,
    level: p.length ? (p.length.origin === 'derived' ? 'derived' : 'given') : 'essential',
    message: p.length ? undefined : 'The span (length) of the beam is required.', placeholder: 'e.g. 5 m',
    set: setQ('length', (pp, q) => { B(pp).length = q; }),
  });

  p.pointLoads.forEach((l, i) => {
    const g = `Point load ${i + 1}`;
    F.push({ id: `pl.${i}.P`, group: g, label: 'Magnitude', kind: 'quantity', dim: 'force', value: l.P.text, origin: l.P.origin, level: 'given', set: setQ('force', (pp, q) => { B(pp).pointLoads[i].P = q; }) });
    F.push({
      id: `pl.${i}.x`, group: g, label: 'Position', kind: 'position', value: posText(l.x), level: l.x ? 'given' : 'essential',
      message: l.x ? undefined : `The position of the ${l.P.text} load is not stated.`, placeholder: 'midspan, free end, 2 m, L/3',
      set: (q, t) => { const r = parsePos(t, L, freeAtLeft); if (typeof r === 'string') return r; B(q).pointLoads[i].x = r; return null; },
    });
    F.push({ id: `pl.${i}.dir`, group: g, label: 'Direction', kind: 'select', options: [{ value: 'down', label: 'Downward' }, { value: 'up', label: 'Upward' }], value: l.down ? 'down' : 'up', level: 'given', set: (q, t) => { B(q).pointLoads[i].down = t === 'down'; return null; } });
  });
  p.moments.forEach((m, i) => {
    const g = `Applied moment ${i + 1}`;
    F.push({ id: `mo.${i}.M`, group: g, label: 'Magnitude', kind: 'quantity', dim: 'moment', value: m.M.text, level: 'given', set: setQ('moment', (pp, q) => { B(pp).moments[i].M = q; }) });
    F.push({ id: `mo.${i}.x`, group: g, label: 'Position', kind: 'position', value: posText(m.x), level: m.x ? 'given' : 'essential', message: m.x ? undefined : `The position of the ${m.M.text} moment is not stated.`, set: (q, t) => { const r = parsePos(t, L, freeAtLeft); if (typeof r === 'string') return r; B(q).moments[i].x = r; return null; } });
    F.push({
      id: `mo.${i}.ccw`, group: g, label: 'Sense', kind: 'select', options: [{ value: 'ccw', label: 'Anticlockwise' }, { value: 'cw', label: 'Clockwise' }],
      value: m.ccw === null ? '' : m.ccw ? 'ccw' : 'cw', level: m.ccw === null ? 'essential' : 'given', message: m.ccw === null ? 'Is the applied moment clockwise or anticlockwise?' : undefined,
      set: (q, t) => { B(q).moments[i].ccw = t === '' ? null : t === 'ccw'; return null; },
    });
  });
  p.udls.forEach((u, i) => {
    const g = `UDL ${i + 1}`;
    F.push({ id: `udl.${i}.w`, group: g, label: 'Intensity w', kind: 'quantity', dim: 'dist', value: u.w.text, origin: u.w.origin, level: u.w.origin === 'derived' ? 'derived' : 'given', set: setQ('dist', (pp, q) => { B(pp).udls[i].w = q; }) });
    F.push({ id: `udl.${i}.x1`, group: g, label: 'From', kind: 'position', value: u.x1.text, level: 'given', set: (q, t) => { const r = parsePos(t, L); if (typeof r === 'string') return r; B(q).udls[i].x1 = r; return null; } });
    F.push({ id: `udl.${i}.x2`, group: g, label: 'To', kind: 'position', value: u.x2.text, level: 'given', set: (q, t) => { const r = parsePos(t, L); if (typeof r === 'string') return r; B(q).udls[i].x2 = r; return null; } });
    F.push({ id: `udl.${i}.dir`, group: g, label: 'Direction', kind: 'select', options: [{ value: 'down', label: 'Downward' }, { value: 'up', label: 'Upward' }], value: u.down ? 'down' : 'up', level: 'given', set: (q, t) => { B(q).udls[i].down = t === 'down'; return null; } });
  });
  p.uvls.forEach((u, i) => {
    const g = `UVL ${i + 1}`;
    const setW = (k: 'w1' | 'w2') => (q: Problem, t: string) => { const r = parseQuantity(t, 'dist'); if (!r.ok) return r.error; B(q).uvls[i][k] = v(Math.abs(r.q.si), r.q.text, 'user'); return null; };
    F.push({ id: `uvl.${i}.w1`, group: g, label: 'Intensity at start', kind: 'quantity', dim: 'dist', value: u.w1.si === 0 ? '0 kN/m' : u.w1.text, level: 'given', set: setW('w1') });
    F.push({ id: `uvl.${i}.w2`, group: g, label: 'Intensity at end', kind: 'quantity', dim: 'dist', value: u.w2.si === 0 ? '0 kN/m' : u.w2.text, level: 'given', set: setW('w2') });
    F.push({ id: `uvl.${i}.x1`, group: g, label: 'From', kind: 'position', value: u.x1.text, level: 'given', set: (q, t) => { const r = parsePos(t, L); if (typeof r === 'string') return r; B(q).uvls[i].x1 = r; return null; } });
    F.push({ id: `uvl.${i}.x2`, group: g, label: 'To', kind: 'position', value: u.x2.text, level: 'given', set: (q, t) => { const r = parsePos(t, L); if (typeof r === 'string') return r; B(q).uvls[i].x2 = r; return null; } });
  });
  if (!p.pointLoads.length && !p.moments.length && !p.udls.length && !p.uvls.length) {
    F.push({ id: 'loads', group: 'Loading', label: 'Loads', kind: 'text', value: '', level: 'essential', message: 'No load was found in the description. Add the loads to the text (e.g. “a point load of 20 kN at midspan”) and interpret again, or add them with EDIT MODEL.', set: () => 'Add loads in the text or with EDIT MODEL.' });
  }

  // stiffness
  const needStiff = p.wants.length === 0 || p.wants.some((w) => w === 'deflection' || w === 'slope' || w === 'displacement');
  const stiffOK = !!p.EI || (!!p.E && !!p.I);
  const mat = p.material ? MATERIAL_PROPS[p.material] : undefined;
  if (p.EI) {
    F.push({ id: 'EI', group: 'Section and material', label: 'Flexural rigidity EI', kind: 'quantity', dim: 'EI', value: p.EI.text, origin: p.EI.origin, level: isNominal(p.EI) ? 'assumable' : 'given', set: setQ('EI', (pp, q) => { B(pp).EI = q; }) });
  }
  if (!p.EI || p.E || p.I) {
    if (!stiffOK && !needStiff && !p.E && !p.I) {
      F.push({
        id: 'EI', group: 'Section and material', label: 'Flexural rigidity EI', kind: 'quantity', dim: 'EI', value: '', level: 'assumable',
        message: 'E and I are not given. Reactions, shear force and bending moment of a uniform beam do not depend on EI, so the requested outputs can be found with a nominal EI; deflection and slope would then be meaningless and are hidden.',
        suggestion: { text: 'Use a nominal EI = 10 000 kN·m² (deflection and slope hidden)', reason: 'EI cancels out of the force results of a beam with constant section', apply: (q) => { B(q).EI = { si: 1e7, text: '10 000 kN·m² (nominal)', origin: 'assumed', note: NOMINAL }; } },
        set: setQ('EI', (pp, q) => { B(pp).EI = q; }),
      });
    } else {
      F.push({
        id: 'E', group: 'Section and material', label: "Young's modulus E", kind: 'quantity', dim: 'modulus', value: qText(p.E), origin: p.E?.origin,
        level: p.E ? (p.E.origin === 'assumed' ? 'assumable' : 'given') : p.EI ? 'optional' : mat ? 'assumable' : 'essential',
        message: p.E ? undefined : p.EI ? undefined : `Young's modulus E is required${needStiff ? ' to calculate the deflection' : ''}.`,
        suggestion: !p.E && !p.EI && mat ? { text: `Use E = ${mat.E} GPa for ${p.material}`, reason: `typical modulus of ${p.material}`, apply: (q) => { B(q).E = { si: mat.E * 1e9, text: `${mat.E} GPa`, origin: 'assumed', note: `typical value for ${p.material}` }; } } : undefined,
        placeholder: 'e.g. 200 GPa',
        set: setQ('modulus', (pp, q) => { B(pp).E = q; }),
      });
      F.push({
        id: 'I', group: 'Section and material', label: 'Second moment of area I', kind: 'quantity', dim: 'inertia', value: qText(p.I), origin: p.I?.origin,
        level: p.I ? (p.I.origin === 'derived' ? 'derived' : 'given') : p.EI ? 'optional' : 'essential',
        message: p.I || p.EI ? undefined : needStiff ? 'To calculate the beam deflection accurately, the second moment of area (I) is required.' : 'The second moment of area (I) is required by the solver.',
        placeholder: 'e.g. 8 × 10^6 mm4',
        set: setQ('inertia', (pp, q) => { B(pp).I = q; }),
      });
    }
  }
  const wantStress = p.wants.includes('stress');
  F.push({
    id: 'y', group: 'Section and material', label: 'Extreme-fibre distance y', kind: 'quantity', dim: 'length', value: qText(p.y), origin: p.y?.origin,
    level: p.y ? (p.y.origin === 'derived' ? 'derived' : 'given') : wantStress ? 'essential' : 'optional',
    message: p.y ? undefined : wantStress ? 'Bending stress σ = M·y/I needs the distance y from the neutral axis to the extreme fibre.' : 'Optional: only needed for bending stress.',
    placeholder: 'e.g. 150 mm',
    set: setQ('length', (pp, q) => { B(pp).y = q; }),
  });
  return F;
}

/* ---------------------------------------------------------------- axial */

function axialFields(p: AxialProblem): Field[] {
  const F: Field[] = [];
  const A = (q: Problem) => q as AxialProblem;
  const L = p.segments.every((s) => s.length) ? p.segments.reduce((a, s) => a + s.length!.si, 0) : null;
  const val = p.supports.length === 2 ? 'both' : p.supports[0]?.at ?? '';
  F.push({
    id: 'supports', group: 'Supports', label: 'Fixed end(s)', kind: 'select', value: val,
    options: [{ value: 'left', label: 'Fixed at the left end' }, { value: 'right', label: 'Fixed at the right end' }, { value: 'both', label: 'Fixed at both ends' }],
    level: p.supports.length ? 'given' : 'essential', message: p.supports.length ? undefined : 'Which end of the bar is fixed is not stated.',
    set: (q, t) => {
      A(q).supports = t === 'both' ? [{ at: 'left', type: 'fixed' }, { at: 'right', type: 'fixed' }] : t ? [{ at: t as 'left' | 'right', type: 'fixed' }] : [];
      return null;
    },
  });
  p.segments.forEach((s, i) => {
    const g = p.segments.length > 1 ? `Segment ${s.label ?? i + 1}` : 'Bar';
    F.push({ id: `seg.${i}.L`, group: g, label: 'Length', kind: 'quantity', dim: 'length', value: qText(s.length), level: s.length ? 'given' : 'essential', message: s.length ? undefined : `The length of ${g.toLowerCase()} is required.`, placeholder: 'e.g. 300 mm', set: setQ('length', (pp, q) => { A(pp).segments[i].length = q; }) });
    F.push({ id: `seg.${i}.A`, group: g, label: s.A2 ? 'Area at the left end' : 'Cross-sectional area', kind: 'quantity', dim: 'area', value: qText(s.A), origin: s.A?.origin, level: s.A ? (s.A.origin === 'derived' ? 'derived' : 'given') : 'essential', message: s.A ? undefined : `The cross-sectional area of ${g.toLowerCase()} is required.`, placeholder: 'e.g. 400 mm2', set: setQ('area', (pp, q) => { A(pp).segments[i].A = q; }) });
    if (s.A2) F.push({ id: `seg.${i}.A2`, group: g, label: 'Area at the right end', kind: 'quantity', dim: 'area', value: s.A2.text, origin: s.A2.origin, level: s.A2.origin === 'derived' ? 'derived' : 'given', set: setQ('area', (pp, q) => { A(pp).segments[i].A2 = q; }) });
  });
  const mat = p.material ? MATERIAL_PROPS[p.material] : undefined;
  F.push({
    id: 'E', group: 'Material', label: "Young's modulus E", kind: 'quantity', dim: 'modulus', value: qText(p.E), origin: p.E?.origin,
    level: p.E ? (p.E.origin === 'assumed' ? 'assumable' : 'given') : mat ? 'assumable' : 'essential',
    message: p.E ? undefined : "Young's modulus E is required to calculate the deformation.",
    suggestion: !p.E && mat ? { text: `Use E = ${mat.E} GPa for ${p.material}`, reason: `typical modulus of ${p.material}`, apply: (q) => { A(q).E = { si: mat.E * 1e9, text: `${mat.E} GPa`, origin: 'assumed', note: `typical value for ${p.material}` }; } } : undefined,
    placeholder: 'e.g. 200 GPa', set: setQ('modulus', (pp, q) => { A(pp).E = q; }),
  });
  if (p.deltaT) {
    F.push({ id: 'dT', group: 'Thermal', label: 'Temperature change ΔT', kind: 'quantity', dim: 'temp', value: `${p.deltaT.si} °C`, level: 'given', set: (q, t) => { const r = parseQuantity(t, 'temp'); if (!r.ok) return r.error; A(q).deltaT = v(r.q.si, r.q.text, 'user'); return null; } });
    F.push({
      id: 'alpha', group: 'Thermal', label: 'Expansion coefficient α', kind: 'quantity', dim: 'alpha', value: p.alpha ? `${p.alpha.si} /°C` : '', origin: p.alpha?.origin,
      level: p.alpha ? (p.alpha.origin === 'assumed' ? 'assumable' : 'given') : mat ? 'assumable' : 'essential',
      message: p.alpha ? undefined : 'The coefficient of thermal expansion α is required for the temperature load.',
      suggestion: !p.alpha && mat ? { text: `Use α = ${mat.alpha} /°C for ${p.material}`, reason: `typical value for ${p.material}`, apply: (q) => { A(q).alpha = { si: mat.alpha, text: `${mat.alpha} /°C`, origin: 'assumed', note: `typical value for ${p.material}` }; } } : undefined,
      placeholder: 'e.g. 12e-6 /°C',
      set: (q, t) => { const r = parseQuantity(t, 'alpha'); if (!r.ok) return r.error; A(q).alpha = v(r.q.si, r.q.text, 'user'); return null; },
    });
  }
  if (p.gap) F.push({ id: 'gap', group: 'Supports', label: 'Gap at the right end', kind: 'quantity', dim: 'length', value: p.gap.text, level: 'given', set: setQ('length', (pp, q) => { A(pp).gap = q; }) });
  const freeEnd = p.supports.length === 1 ? (p.supports[0].at === 'left' ? 1 : 0) : null;
  p.loads.forEach((l, i) => {
    const g = `Axial load ${i + 1}`;
    F.push({ id: `ld.${i}.P`, group: g, label: 'Magnitude', kind: 'quantity', dim: 'force', value: l.P.text, level: 'given', set: setQ('force', (pp, q) => { A(pp).loads[i].P = q; }) });
    const canFree = !l.x && freeEnd !== null && p.loads.length === 1;
    F.push({
      id: `ld.${i}.x`, group: g, label: 'Position (from the left end)', kind: 'position', value: posText(l.x), level: l.x ? 'given' : canFree ? 'assumable' : 'essential',
      message: l.x ? undefined : `Where the ${l.P.text} load acts is not stated.`,
      suggestion: canFree ? { text: 'Apply it at the free end', reason: 'the usual reading of a single load on a bar fixed at one end', apply: (q) => { A(q).loads[i].x = { frac: freeEnd!, text: 'free end' }; } } : undefined,
      placeholder: 'free end, junction, 300 mm', set: (q, t) => {
        const tt = t.trim().toLowerCase();
        if (/^(?:free\s+end|tip)$/.test(tt) && freeEnd !== null) { A(q).loads[i].x = { frac: freeEnd, text: 'free end' }; return null; }
        const r = parsePos(t, L);
        if (typeof r === 'string') return r;
        A(q).loads[i].x = r;
        return null;
      },
    });
    F.push({
      id: `ld.${i}.dir`, group: g, label: 'Direction', kind: 'select', options: [{ value: '1', label: '→ +x (to the right)' }, { value: '-1', label: '← −x (to the left)' }],
      value: l.dir === 0 ? '' : String(l.dir), level: l.dir === 0 ? 'essential' : 'given', message: l.dir === 0 ? `The direction of the ${l.P.text} load is not stated (tensile/compressive, or left/right).` : undefined,
      set: (q, t) => { A(q).loads[i].dir = t === '1' ? 1 : t === '-1' ? -1 : 0; return null; },
    });
  });
  if (!p.loads.length && !p.deltaT) F.push({ id: 'loads', group: 'Loading', label: 'Loads', kind: 'text', value: '', level: 'essential', message: 'No axial load or temperature change was found. Add one to the text and interpret again, or use EDIT MODEL.', set: () => 'Add loads in the text or with EDIT MODEL.' });
  return F;
}

/* ---------------------------------------------------------------- truss */

const fmtN = (x: number) => String(+x.toPrecision(6));

function trussFields(p: TrussProblem): Field[] {
  const F: Field[] = [];
  const T = (q: Problem) => q as TrussProblem;
  F.push({
    id: 'nodes', group: 'Geometry', label: 'Nodes  id (x, y)', kind: 'text', value: p.nodes.map((n) => `${n.id} (${fmtN(n.x)}, ${fmtN(n.y)})`).join('; '),
    level: p.nodes.length ? (p.template ? 'derived' : 'given') : 'essential',
    message: p.nodes.length ? undefined : 'The truss geometry could not be read. Give the joints with coordinates, e.g. 1 (0, 0); 2 (4, 0); 3 (2, 3).',
    placeholder: '1 (0, 0); 2 (4, 0); 3 (2, 3)',
    set: (q, t) => {
      const nodes = [...t.matchAll(/([A-Za-z]|\d+)\s*\(\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*\)/g)].map((m) => ({ id: m[1].toUpperCase(), x: Number(m[2]), y: Number(m[3]) }));
      if (nodes.length < 2) return 'give at least two nodes as id (x, y)';
      if (new Set(nodes.map((n) => n.id)).size !== nodes.length) return 'node ids must be unique';
      const tq = T(q);
      tq.nodes = nodes;
      const ids = new Set(nodes.map((n) => n.id));
      tq.members = tq.members.filter(([a, b]) => ids.has(a) && ids.has(b));
      tq.supports = tq.supports.filter((s) => ids.has(s.node));
      tq.loads = tq.loads.filter((l) => ids.has(l.node));
      tq.template = null;
      return null;
    },
  });
  if (p.nodes.length) {
    F.push({
      id: 'coordUnit', group: 'Geometry', label: 'Coordinates are in', kind: 'select', options: [{ value: 'm', label: 'metres (m)' }, { value: 'mm', label: 'millimetres (mm)' }],
      value: p.coordUnit ?? '', level: p.coordUnit ? 'given' : 'essential', message: p.coordUnit ? undefined : 'The unit of the node coordinates is not stated.',
      set: (q, t) => { T(q).coordUnit = t === 'm' || t === 'mm' ? t : null; return null; },
    });
  }
  F.push({
    id: 'members', group: 'Geometry', label: 'Members  i-j', kind: 'text', value: p.members.map(([a, b]) => `${a}-${b}`).join(', '),
    level: p.members.length ? (p.template ? 'derived' : 'given') : 'essential',
    message: p.members.length ? undefined : 'Which joints the members connect is not stated, e.g. members 1-2, 2-3, 1-3.',
    placeholder: '1-2, 2-3, 1-3',
    set: (q, t) => {
      const tq = T(q);
      const ids = new Set(tq.nodes.map((n) => n.id));
      const ms = [...t.matchAll(/([A-Za-z]|\d+)\s*-\s*([A-Za-z]|\d+)/g)].map((m) => [m[1].toUpperCase(), m[2].toUpperCase()] as [string, string]);
      const bad = ms.find(([a, b]) => !ids.has(a) || !ids.has(b) || a === b);
      if (bad) return `member ${bad[0]}-${bad[1]} does not join two different known nodes`;
      if (!ms.length) return 'give members as i-j, e.g. 1-2, 2-3';
      tq.members = ms;
      return null;
    },
  });
  F.push({
    id: 'supports', group: 'Supports', label: 'Supports  node type', kind: 'text', value: p.supports.map((s) => `${s.node} ${s.type === 'pin' ? 'pin' : s.type === 'roller_x' ? 'roller' : 'roller-y'}`).join(', '),
    level: p.supports.length ? 'given' : 'essential',
    message: p.supports.length ? undefined : 'The supports are not stated, e.g. “pin at node 1 and roller at node 2”.',
    placeholder: '1 pin, 2 roller',
    set: (q, t) => {
      const tq = T(q);
      const ids = new Set(tq.nodes.map((n) => n.id));
      const ss = [...t.matchAll(/([A-Za-z]|\d+)\s*[:=]?\s*(pin(?:ned)?|roller(?:[-_ ]?[xy])?)/gi)].map((m) => ({ node: m[1].toUpperCase(), type: (/pin/i.test(m[2]) ? 'pin' : /y$/i.test(m[2]) ? 'roller_y' : 'roller_x') as TrussProblem['supports'][number]['type'] }));
      const bad = ss.find((s) => !ids.has(s.node));
      if (bad) return `node ${bad.node} does not exist`;
      if (!ss.length) return 'give supports as “1 pin, 3 roller” (roller-y rolls vertically)';
      tq.supports = ss;
      return null;
    },
  });
  F.push({
    id: 'loads', group: 'Loading', label: 'Loads  node (Fx, Fy) in kN', kind: 'text', value: p.loads.map((l) => `${l.node} (${fmtN(l.Fx / 1e3)}, ${fmtN(l.Fy / 1e3)})`).join('; '),
    level: p.loads.length ? 'given' : 'essential', message: p.loads.length ? undefined : 'No joint load could be placed. Give loads as node (Fx, Fy) in kN, e.g. 3 (0, -10).',
    placeholder: '3 (0, -10)',
    set: (q, t) => {
      const tq = T(q);
      const ids = new Set(tq.nodes.map((n) => n.id));
      const ls = [...t.matchAll(/([A-Za-z]|\d+)\s*\(\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*\)/g)].map((m) => ({ node: m[1].toUpperCase(), Fx: Number(m[2]) * 1e3, Fy: Number(m[3]) * 1e3, text: `(${m[2]}, ${m[3]}) kN` }));
      const bad = ls.find((l) => !ids.has(l.node));
      if (bad) return `node ${bad.node} does not exist`;
      if (!ls.length) return 'give loads as node (Fx, Fy) in kN';
      tq.loads = ls;
      return null;
    },
  });
  const needDisp = p.wants.length === 0 || p.wants.includes('displacement') || p.wants.includes('deflection') || p.wants.includes('elongation');
  const mat = p.material ? MATERIAL_PROPS[p.material] : undefined;
  F.push({
    id: 'E', group: 'Members', label: "Young's modulus E", kind: 'quantity', dim: 'modulus', value: qText(p.E), origin: p.E?.origin,
    level: p.E ? (p.E.origin === 'assumed' ? 'assumable' : 'given') : mat || !needDisp ? 'assumable' : 'essential',
    message: p.E ? undefined : needDisp ? "Young's modulus E is required for the joint displacements." : "E is not given. Member forces of a truss with the same E in every member do not depend on its value, so a nominal E may be used; displacements are then hidden.",
    suggestion: p.E ? undefined : mat ? { text: `Use E = ${mat.E} GPa for ${p.material}`, reason: `typical modulus of ${p.material}`, apply: (q) => { T(q).E = { si: mat.E * 1e9, text: `${mat.E} GPa`, origin: 'assumed', note: `typical value for ${p.material}` }; } }
      : !needDisp ? { text: 'Use a nominal E = 200 GPa (displacements hidden)', reason: 'member forces do not depend on a common E', apply: (q) => { T(q).E = { si: 200e9, text: '200 GPa (nominal)', origin: 'assumed', note: NOMINAL }; } } : undefined,
    placeholder: 'e.g. 200 GPa', set: setQ('modulus', (pp, q) => { T(pp).E = q; }),
  });
  F.push({
    id: 'A', group: 'Members', label: 'Cross-sectional area A (all members)', kind: 'quantity', dim: 'area', value: qText(p.A), origin: p.A?.origin,
    level: p.A ? (p.A.origin === 'derived' ? 'derived' : p.A.origin === 'assumed' ? 'assumable' : 'given') : needDisp || p.wants.includes('stress') ? 'essential' : 'assumable',
    message: p.A ? undefined : needDisp || p.wants.includes('stress') ? 'The member area A is required for stresses and displacements.' : 'A is not given. Member forces of a truss with the same A in every member do not depend on it; a nominal A may be used, with stresses and displacements hidden.',
    suggestion: !p.A && !(needDisp || p.wants.includes('stress')) ? { text: 'Use a nominal A = 1000 mm² (stresses and displacements hidden)', reason: 'member forces do not depend on a common A', apply: (q) => { T(q).A = { si: 1e-3, text: '1000 mm² (nominal)', origin: 'assumed', note: NOMINAL }; } } : undefined,
    placeholder: 'e.g. 500 mm2', set: setQ('area', (pp, q) => { T(pp).A = q; }),
  });
  return F;
}

/* ---------------------------------------------------------------- entry */

/** Values calculated from stated geometry (I and y of a rectangle or circle). */
export function derive(p: Problem): Problem {
  const q = clone(p);
  if (q.kind === 'beam' && q.section) {
    const s = q.section;
    if (s.shape === 'rect' && s.b && s.h) {
      const b = s.b.si, h = s.h.si;
      if (!q.I || q.I.origin === 'derived') q.I = v((b * h ** 3) / 12, `b·h³/12 = ${formatQ((b * h ** 3) / 12, 'inertia')}`, 'derived', `rectangle ${s.b.text} × ${s.h.text}`);
      if (!q.y || q.y.origin === 'derived') q.y = v(h / 2, `h/2 = ${formatQ(h / 2, 'length')}`, 'derived', 'half the depth');
    } else if (s.shape === 'circle' && s.d) {
      const d = s.d.si;
      if (!q.I || q.I.origin === 'derived') q.I = v((Math.PI * d ** 4) / 64, `πd⁴/64 = ${formatQ((Math.PI * d ** 4) / 64, 'inertia')}`, 'derived', `circle d = ${s.d.text}`);
      if (!q.y || q.y.origin === 'derived') q.y = v(d / 2, `d/2 = ${formatQ(d / 2, 'length')}`, 'derived', 'radius');
    }
  }
  return q;
}

export function fields(p: Problem): Field[] {
  const list = p.kind === 'beam' ? beamFields(p) : p.kind === 'axial' ? axialFields(p) : trussFields(p);
  return list;
}

/** Applies typed text to one field. Returns the new problem, or an error. */
export function applyField(p: Problem, id: string, text: string): { problem: Problem; error: string | null } {
  const f = fields(p).find((x) => x.id === id);
  if (!f) return { problem: p, error: 'unknown field' };
  const q = clone(p);
  const error = f.set(q, text);
  return error ? { problem: p, error } : { problem: derive(q), error: null };
}

/** Applies an approved assumption. */
export function approve(p: Problem, id: string): Problem {
  const f = fields(p).find((x) => x.id === id);
  if (!f?.suggestion) return p;
  const q = clone(p);
  f.suggestion.apply(q);
  return derive(q);
}

/** Values that still stop the solve: essential ones and unapproved assumptions. */
export function blocking(p: Problem): Field[] {
  return fields(p).filter((f) => (f.level === 'essential' && !f.value) || (f.level === 'assumable' && !f.value));
}

/** Positions that fall outside the member once everything is known. */
export function consistency(p: Problem): string[] {
  const out: string[] = [];
  if (p.kind === 'beam' && p.length) {
    const L = p.length.si;
    const chk = (x: Pos | null, what: string) => {
      const r = x ? resolvePos(x, L) : null;
      if (r !== null && (r < -1e-9 || r > L * (1 + 1e-9))) out.push(`${what} at ${x!.text} lies outside the beam (L = ${formatQ(L, 'length')}).`);
    };
    p.supports.forEach((s, i) => chk(s.x, `Support ${i + 1}`));
    p.pointLoads.forEach((l, i) => chk(l.x, `Point load ${i + 1}`));
    p.moments.forEach((l, i) => chk(l.x, `Moment ${i + 1}`));
    p.udls.forEach((l, i) => {
      chk(l.x1, `UDL ${i + 1} start`);
      chk(l.x2, `UDL ${i + 1} end`);
      const a = resolvePos(l.x1, L), b = resolvePos(l.x2, L);
      if (a !== null && b !== null && b <= a) out.push(`UDL ${i + 1} ends before it starts.`);
    });
    if (p.supports.length === 1 && p.supports[0].type !== 'fixed') out.push('A single pin or roller cannot hold the beam; the structure is a mechanism.');
  }
  if (p.kind === 'truss' && p.nodes.length && p.members.length) {
    const used = new Set(p.members.flat());
    const free = p.nodes.filter((n) => !used.has(n.id)).map((n) => n.id);
    if (free.length) out.push(`Node${free.length > 1 ? 's' : ''} ${free.join(', ')} ${free.length > 1 ? 'are' : 'is'} not connected to any member.`);
    const r = p.supports.reduce((a, s) => a + (s.type === 'pin' ? 2 : 1), 0);
    if (p.supports.length && p.members.length + r < 2 * p.nodes.length) out.push(`m + r = ${p.members.length + r} < 2j = ${2 * p.nodes.length}: the truss is unstable (a mechanism).`);
  }
  return out;
}
