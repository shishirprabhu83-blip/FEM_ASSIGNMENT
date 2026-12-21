/**
 * LOCAL PROBLEM PARSER — rule-based, runs in the browser, no AI model involved.
 *
 * Reads plain-English statements of the problem types FEM Studio can solve (axial bars,
 * beams, 2D pin-jointed trusses) into the structured Problem of problem.ts. It extracts
 * only what the text states; anything it cannot read is left null for missing.ts to ask
 * for. Every reading that involved interpretation is recorded in `notes`.
 */
import { plain, scanQuantities, type Found, type QDim } from './quantity';
import {
  v, type AxialProblem, type AxialSegment, type BeamProblem, type Interpretation, type Kind, type Pos, type QV,
  type TrussProblem, type Want,
} from './problem';

/* ---------------------------------------------------------------- tokenised text */

/** The text with every number (and its unit) replaced by ⟦i⟧, lower-cased: rules match on this. */
interface Ctx {
  low: string;
  toks: Found[];
  /** start index of each token in `low` */
  at: number[];
  notes: string[];
}

const T = '⟦(\\d+)⟧';

function tokenize(text: string): Ctx {
  const s = plain(text);
  const toks = scanQuantities(s);
  let low = '';
  let last = 0;
  const at: number[] = [];
  toks.forEach((t, i) => {
    low += s.slice(last, t.index).toLowerCase();
    at.push(low.length);
    low += `⟦${i}⟧`;
    last = t.end;
  });
  low += s.slice(last).toLowerCase();
  low = low.replace(/[’‘`]/g, "'");
  return { low, toks, at, notes: [] };
}

const tk = (c: Ctx, i: string | number) => c.toks[Number(i)];
const dimOf = (c: Ctx, i: string | number): QDim | null => tk(c, i)?.q?.dim ?? null;
const isDim = (c: Ctx, i: string | number, d: QDim) => dimOf(c, i) === d;
const qvOf = (c: Ctx, i: string | number): QV => {
  const t = tk(c, i);
  return v(Math.abs(t.q!.si), t.q!.text);
};
const tokLen = (i: number) => `⟦${i}⟧`.length;

/** all regex matches */
function all(re: RegExp, s: string): RegExpExecArray[] {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  const out: RegExpExecArray[] = [];
  let m: RegExpExecArray | null;
  while ((m = g.exec(s))) {
    out.push(m);
    if (m[0] === '') g.lastIndex++;
  }
  return out;
}

/** first token of a dimension matched by one of the patterns (each pattern's group 1 is a token index) */
function pick(c: Ctx, dim: QDim, patterns: RegExp[]): number | null {
  for (const re of patterns) {
    for (const m of all(re, c.low)) if (isDim(c, m[1], dim)) return Number(m[1]);
  }
  return null;
}

/** tokens of a dimension, in order */
const ofDim = (c: Ctx, dim: QDim) => c.toks.map((t, i) => (t.q?.dim === dim ? i : -1)).filter((i) => i >= 0);

/** The clause around a token: bounded by sentence punctuation. */
function clauseBounds(c: Ctx, i: number): [number, number] {
  const p = c.at[i];
  const before = c.low.slice(0, p);
  const s = Math.max(before.lastIndexOf('.'), before.lastIndexOf(';'), before.lastIndexOf('\n'), before.lastIndexOf('?')) + 1;
  const rest = c.low.slice(p);
  const e = rest.search(/[.;\n?]/);
  return [s, e < 0 ? c.low.length : p + e];
}

/**
 * Text after token i up to the end of its clause or the next "load-like" token, and the
 * text before it back to the clause start or the previous such token.
 */
function around(c: Ctx, i: number, stops: QDim[]): { before: string; after: string } {
  const [s, e] = clauseBounds(c, i);
  const a = c.at[i] + tokLen(i);
  let end = e;
  for (let j = i + 1; j < c.toks.length; j++) {
    if (c.at[j] >= e) break;
    if (stops.includes(dimOf(c, j) as QDim)) {
      end = c.at[j];
      break;
    }
  }
  let start = s;
  for (let j = i - 1; j >= 0; j--) {
    if (c.at[j] < s) break;
    if (stops.includes(dimOf(c, j) as QDim)) {
      start = c.at[j] + tokLen(j);
      break;
    }
  }
  // a following "and a ..." starts the next item
  let after = c.low.slice(a, end);
  const cut = after.search(/\b(?:and|while|with)\s+(?:a|an|another|the)\s+(?:point|concentrated|udl|uniformly|distributed|moment|couple|load|force)/);
  if (cut > 0) after = after.slice(0, cut);
  return { before: c.low.slice(start, c.at[i]), after };
}

const WORDNUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, single: 1 };
function countBefore(c: Ctx, re: RegExp): number | null {
  const m = new RegExp(`(?:${T}|\\b(one|two|three|four|five|six|seven|eight|nine|ten)\\b)\\s*(?:equal\\s+)?${re.source}`).exec(c.low);
  if (!m) return null;
  if (m[1] !== undefined) {
    const t = tk(c, m[1]);
    return t.q ? null : Math.round(t.value);
  }
  return WORDNUM[m[2]];
}

/* ---------------------------------------------------------------- shared readings */

const MATERIALS: [RegExp, string][] = [
  [/\bstainless\s+steel\b/, 'stainless steel'],
  [/\bmild\s+steel\b|\bsteel\b/, 'steel'],
  [/\balumini?um\b/, 'aluminium'],
  [/\bcopper\b/, 'copper'],
  [/\bbrass\b/, 'brass'],
  [/\bbronze\b/, 'bronze'],
  [/\bcast\s+iron\b/, 'cast iron'],
  [/\btitanium\b/, 'titanium'],
  [/\bconcrete\b/, 'concrete'],
  [/\btimber\b|\bwood(?:en)?\b/, 'timber'],
];
export function readMaterial(low: string): string | null {
  for (const [re, name] of MATERIALS) if (re.test(low)) return name;
  return null;
}

function readE(c: Ctx): QV | null {
  const i = pick(c, 'modulus', [
    new RegExp(`\\be\\s*(?:=|:|is|of)\\s*${T}`),
    new RegExp(`(?:young'?s\\s+modulus|modulus\\s+of\\s+elasticity|elastic\\s+modulus|young'?s\\s+modulus\\s+of\\s+elasticity)\\s*(?:\\(e\\)\\s*)?(?:=|:|is|of|as)?\\s*(?:\\w+\\s+){0,2}?${T}`),
  ]);
  if (i !== null) return qvOf(c, i);
  // a lone modulus-type value that is not a stress
  const cands = ofDim(c, 'modulus').filter((j) => {
    const b = c.low.slice(Math.max(0, c.at[j] - 40), c.at[j]);
    return !/stress|strength|yield|allowable|permissible|pressure|ultimate/.test(b);
  });
  return cands.length === 1 ? qvOf(c, cands[0]) : null;
}

function readWants(low: string, kind: Kind): Want[] {
  const w = new Set<Want>();
  if (/reaction/.test(low)) w.add('reactions');
  if (/bending\s+moment|\bbm\b|\bbmd\b|moment\s+diagram|maximum\s+moment/.test(low)) w.add('moment');
  if (/shear/.test(low)) w.add('shear');
  if (/deflect|\bsag\b/.test(low)) w.add('deflection');
  if (/\bslope|rotation/.test(low)) w.add('slope');
  if (/stress/.test(low)) w.add('stress');
  if (/displacement|deformation|movement/.test(low)) w.add(kind === 'beam' ? 'deflection' : 'displacement');
  if (/elongation|extension|shortening|change\s+in\s+length|total\s+deformation|contraction/.test(low)) w.add('elongation');
  if (/member\s+forces?|force\s+in\s+(?:each|all|the)\s+members?|forces?\s+in\s+(?:each|all|the)\s+members?|axial\s+forces?|internal\s+forces?|tension\s+or\s+compression|nature\s+of\s+forces/.test(low)) w.add('forces');
  return [...w];
}

/* ---------------------------------------------------------------- classification */

const UNSUPPORTED: [RegExp, string][] = [
  [/\b(?:portal\s+)?frames?\b|\brigid[- ]jointed\b|\bportal\b/, 'Rigid frames carry bending and axial force in connected members. FEM Studio solves single straight beams and pin-jointed trusses, not frames.'],
  [/\bplates?\b|\bshells?\b|\bslabs?\b|\bmembrane\b/, 'Plates, slabs and shells need 2D surface elements. FEM Studio has 1D elements only (bars, beams, truss members).'],
  [/\bshafts?\b|\btorsion|\btorque|\btwist/, 'Torsion of shafts is not one of the modules. FEM Studio solves axial bars, beams and 2D trusses.'],
  [/buckl|\beuler\b|critical\s+load|crippling|slenderness/, 'Buckling is a stability (eigenvalue) problem. FEM Studio solves linear static problems only.'],
  [/vibrat|natural\s+frequenc|\bdynamic|\bmodal\b|\bimpact\b|harmonic|transient|mode\s+shapes?/, 'Dynamic and vibration analysis is not supported. FEM Studio solves static problems only.'],
  [/\b3[- ]?d\b|three[- ]dimensional|space\s+(?:truss|frame)/, 'Three-dimensional structures are not supported. The truss module is planar (2D).'],
  [/heat\s+(?:conduction|transfer|flow)|\bconduction\b|\bfluid\b|\bseepage\b|electrostatic/, 'Field problems (heat conduction, fluid flow) are not supported. FEM Studio solves structural problems.'],
  [/pressure\s+vessel|thin\s+cylinder|thick\s+cylinder|\bpipe\s+under\s+pressure/, 'Pressure vessels and cylinders are not supported.'],
  [/curved\s+beam|\barch(?:es)?\b|\bcables?\b|\bropes?\b/, 'Curved members, arches and cables are not supported.'],
  [/plastic\s+(?:analysis|hinge|collapse)|non-?linear|large\s+deflection|fatigue|creep/, 'Nonlinear, plastic, fatigue and creep analysis are not supported. FEM Studio solves linear elastic problems.'],
  [/composite\s+(?:bar|section|column)|bars?\s+in\s+parallel|compound\s+bar|concentric/, 'Composite bars made of parts side by side (in parallel) are not supported. The axial module solves bars made of segments in series.'],
  [/elastic\s+foundation|winkler/, 'Beams on elastic foundations are not supported.'],
];

const KEYWORDS: Record<Kind, [RegExp, number, string][]> = {
  beam: [
    [/\bbeams?\b/, 4, 'beam'], [/\bcantilever/, 4, 'cantilever'], [/simply[- ]supported/, 2, 'simply supported'],
    [/\budl\b|uniformly\s+distributed/, 2, 'UDL'], [/\buvl\b|uniformly\s+varying|triangular(?:ly)?\s+(?:distributed\s+)?load/, 2, 'UVL'],
    [/bending\s+moment|\bbmd\b/, 2, 'bending moment'], [/shear\s+force|\bsfd\b/, 2, 'shear force'], [/deflection/, 1, 'deflection'],
    [/\bslope/, 1, 'slope'], [/overhang/, 2, 'overhang'], [/propped/, 2, 'propped'], [/\bspan\b/, 1, 'span'], [/sagging|hogging/, 1, 'sagging/hogging'],
  ],
  axial: [
    [/\bbars?\b/, 3, 'bar'], [/\brods?\b/, 3, 'rod'], [/\baxial(?:ly)?\b/, 2, 'axial'], [/\bstepped\b/, 3, 'stepped'], [/\btaper/, 3, 'tapered'],
    [/elongation|extension|shortening|change\s+in\s+length/, 2, 'elongation'], [/thermal|temperature|expansion/, 1, 'thermal'],
    [/\bsegments?\b|\bportions?\b/, 1, 'segments'], [/rigid\s+(?:wall|support)s?/, 1, 'rigid wall'], [/\bgap\b/, 1, 'gap'],
  ],
  truss: [
    [/\btruss(?:es)?\b/, 6, 'truss'], [/pin[- ]?jointed|pin[- ]?connected/, 5, 'pin-jointed'], [/\bjoints?\b/, 1, 'joints'],
    [/\bmembers?\b/, 1, 'members'], [/\bnodes?\b/, 1, 'nodes'], [/\bwarren\b|\bpratt\b|\bhowe\b/, 4, 'truss type'],
    [/tension\s+or\s+compression|nature\s+of\s+(?:the\s+)?forces?/, 2, 'tension/compression'],
  ],
};

export function classify(text: string): { kind: Kind | null; unsupported: string | null; evidence: string[]; ambiguous: boolean } {
  const low = plain(text).toLowerCase();
  const score: Record<Kind, number> = { axial: 0, beam: 0, truss: 0 };
  const ev: Record<Kind, string[]> = { axial: [], beam: [], truss: [] };
  for (const k of Object.keys(KEYWORDS) as Kind[]) {
    for (const [re, w, label] of KEYWORDS[k]) {
      if (re.test(low)) {
        score[k] += w;
        ev[k].push(label);
      }
    }
  }
  // "two-bar truss": bar describes the truss
  if (score.truss >= 6) score.axial = Math.min(score.axial, 2);
  for (const [re, msg] of UNSUPPORTED) {
    const m = re.exec(low);
    if (m) return { kind: null, unsupported: msg, evidence: [`“${m[0]}”`], ambiguous: false };
  }
  const ranked = (Object.keys(score) as Kind[]).sort((a, b) => score[b] - score[a]);
  const [top, second] = ranked;
  if (score[top] < 2) return { kind: null, unsupported: null, evidence: [], ambiguous: false };
  if (score[top] === score[second]) return { kind: null, unsupported: null, evidence: [...ev[top], ...ev[second]], ambiguous: true };
  return { kind: top, unsupported: null, evidence: ev[top], ambiguous: false };
}

/* ---------------------------------------------------------------- positions */

interface PosCtx {
  L: number | null;
  /** cantilever fixed at the right: the "free end" is x = 0 */
  freeAtLeft?: boolean;
  /** axial: named points (A, B, C …) → x */
  points?: Record<string, number>;
  /** axial: x of each change of section */
  junctions?: number[];
}

/** Positions stated in a piece of text ("at midspan", "at 2 m from the left", "at 1 m and 3 m"). */
function readPositions(c: Ctx, seg: string, pc: PosCtx): Pos[] {
  const out: Pos[] = [];
  if (/\bat\s+(?:the\s+|its\s+)?(?:mid-?\s?span|mid-?\s?point|middle|cent(?:re|er)|mid-?\s?length|half\s+(?:the\s+|its\s+)?(?:span|length))/.test(seg)) return [{ frac: 0.5, text: 'midspan' }];
  if (/\bat\s+(?:its\s+|the\s+)?(?:free\s+end|tip|free\s+edge)/.test(seg)) return [pc.freeAtLeft ? { frac: 0, text: 'free end' } : { frac: 1, text: 'free end' }];
  if (/\bat\s+(?:the\s+|its\s+)?(?:right(?:-hand)?\s+end|far\s+end|other\s+end|end\s+b\b|extreme\s+right|lower\s+end|bottom\s+end)/.test(seg)) return [{ frac: 1, text: 'right end' }];
  if (/\bat\s+(?:the\s+|its\s+)?(?:left(?:-hand)?\s+end|end\s+a\b|upper\s+end|top\s+end)/.test(seg)) return [{ frac: 0, text: 'left end' }];
  if (/\bat\s+(?:the\s+)?(?:quarter|one[- ]quarter)[- ]?(?:span|point|length)?/.test(seg)) return [{ frac: 0.25, text: 'quarter span' }];
  if (/\bat\s+(?:the\s+)?(?:one[- ])?third[- ]?(?:span|point)?/.test(seg)) return [{ frac: 1 / 3, text: 'one-third span' }];
  if (/\bat\s+(?:the\s+)?two[- ]thirds?/.test(seg)) return [{ frac: 2 / 3, text: 'two-thirds span' }];
  if (pc.junctions?.length) {
    const j = /\bat\s+(?:the\s+)?(first|second|third)?\s*(?:junction|step|shoulder|change\s+(?:of|in)\s+(?:section|cross[- ]section|area)|interface)/.exec(seg);
    if (j) {
      const n = j[1] === 'second' ? 1 : j[1] === 'third' ? 2 : 0;
      if (!j[1] && pc.junctions.length > 1) return [];
      if (pc.junctions[n] !== undefined) return [{ si: pc.junctions[n], text: `junction ${n + 1}` }];
    }
  }
  if (pc.points) {
    const p = /\bat\s+(?:the\s+)?(?:point|section|end|joint|node)?\s*\b([a-e])\b(?!\s*=)/.exec(seg);
    if (p && pc.points[p[1].toUpperCase()] !== undefined) return [{ si: pc.points[p[1].toUpperCase()], text: `point ${p[1].toUpperCase()}` }];
  }
  const m = new RegExp(`\\bat\\s+(?:a\\s+)?(?:distance\\s+(?:of\\s+)?)?(?:x\\s*=\\s*)?${T}((?:\\s*(?:,|and|&)\\s*(?:x\\s*=\\s*)?${T})*)(?:\\s+(?:from|measured\\s+from)\\s+(?:the\\s+)?(left|right|fixed|free|support\\s+a|support\\s+b|end\\s+a|end\\s+b|a\\b|b\\b|wall|support))?`).exec(seg);
  if (m) {
    const ids = [m[1], ...all(new RegExp(T), m[2] ?? '').map((x) => x[1])].filter((i) => isDim(c, i, 'length'));
    const ref = m[m.length - 1];
    const mirror = ref && (/right|support\s+b|end\s+b|^b$/.test(ref) || (ref === 'free' && !pc.freeAtLeft) || (ref === 'fixed' && pc.freeAtLeft));
    for (const i of ids) {
      const d = Math.abs(tk(c, i).q!.si);
      const t = `${tk(c, i).q!.text}${ref ? ` from ${ref}` : ''}`;
      if (!mirror) out.push({ si: d, text: t });
      else if (pc.L !== null) out.push({ si: Math.max(0, pc.L - d), text: t });
    }
  }
  return out;
}

/* ---------------------------------------------------------------- beam */

function parseBeam(c: Ctx): BeamProblem {
  const low = c.low;
  const p: BeamProblem = {
    kind: 'beam', material: readMaterial(low), length: null, supportKind: null, supports: [], pointLoads: [], moments: [], udls: [], uvls: [],
    E: readE(c), I: null, EI: null, y: null, section: null, wants: readWants(low, 'beam'),
  };

  // overhang and span
  const ov = pick(c, 'length', [new RegExp(`overhang(?:s|ing)?\\s*(?:of|=|:|by|is)?\\s*(?:a\\s+length\\s+of\\s+)?${T}`), new RegExp(`${T}\\s*(?:long\\s+)?overhang`)]);
  const span = pick(c, 'length', [
    new RegExp(`\\bspan\\s*(?:\\(l\\)\\s*)?(?:of|=|:|is|being)?\\s*(?:about\\s+)?${T}`),
    new RegExp(`${T}\\s*(?:long\\s+)?span`),
    new RegExp(`\\bspan\\w*\\s+${T}`),
  ]);
  const len = pick(c, 'length', [
    new RegExp(`(?:total\\s+|overall\\s+)?length\\s*(?:\\(l\\)\\s*)?(?:of|=|:|is)?\\s*${T}`),
    new RegExp(`${T}\\s*(?:long|in\\s+length)`),
    new RegExp(`\\bl\\s*=\\s*${T}`),
    new RegExp(`beam\\s+(?:\\w+\\s+){0,3}?of\\s+${T}`),
    new RegExp(`${T}\\s+(?:\\w+\\s+)?(?:steel\\s+|timber\\s+|concrete\\s+)?beam`),
  ]);
  let spanSi: number | null = null;
  if (ov !== null) {
    const a = Math.abs(tk(c, ov).q!.si);
    if (span !== null) {
      spanSi = Math.abs(tk(c, span).q!.si);
      p.length = v(spanSi + a, `${tk(c, span).q!.text} + ${tk(c, ov).q!.text}`, 'derived', 'span between supports plus overhang');
      c.notes.push(`Total length = span between supports (${tk(c, span).q!.text}) + overhang (${tk(c, ov).q!.text}).`);
    } else if (len !== null) {
      p.length = qvOf(c, len);
      spanSi = p.length.si - a;
    }
  } else if (span !== null) p.length = qvOf(c, span);
  else if (len !== null) p.length = qvOf(c, len);
  const L = p.length?.si ?? null;

  // supports
  const fixedRight = /fixed\s+at\s+(?:the\s+)?right|right[- ]hand\s+end\s+(?:is\s+)?fixed|right\s+end\s+(?:is\s+)?(?:fixed|built[- ]in)|built[- ]in\s+at\s+(?:the\s+)?right/.test(low);
  const explicit = all(new RegExp(`(pin(?:ned)?|hinged?|roller|fixed|simple)\\s+(?:support\\s+)?(?:is\\s+)?(?:at|@)\\s+(?:x\\s*=\\s*)?(?:${T}|(?:the\\s+)?(left|right)(?:[- ]hand)?\\s+end|([ab])\\b)`), low);
  if (/propped\s+cantilever/.test(low)) {
    p.supportKind = 'propped_cantilever';
    p.supports = fixedRight
      ? [{ x: { frac: 0, text: 'left end' }, type: 'roller' }, { x: { frac: 1, text: 'right end' }, type: 'fixed' }]
      : [{ x: { frac: 0, text: 'left end' }, type: 'fixed' }, { x: { frac: 1, text: 'right end' }, type: 'roller' }];
  } else if (/fixed\s+at\s+both\s+ends|both\s+ends\s+(?:are\s+)?(?:fixed|built[- ]in|clamped)|fixed[- ]fixed|built[- ]in\s+at\s+both|encastr|fixed[- ]ended|clamped\s+at\s+both/.test(low)) {
    p.supportKind = 'fixed_fixed';
    p.supports = [{ x: { frac: 0, text: 'left end' }, type: 'fixed' }, { x: { frac: 1, text: 'right end' }, type: 'fixed' }];
  } else if (/cantilever/.test(low)) {
    p.supportKind = 'cantilever';
    p.supports = [fixedRight ? { x: { frac: 1, text: 'right end' }, type: 'fixed' } : { x: { frac: 0, text: 'left end' }, type: 'fixed' }];
    if (!fixedRight) c.notes.push('Cantilever: fixed end taken at the left (x = 0), free end at the right.');
  } else if (/simply[- ]supported|simple\s+supports|\bs\.?s\.?\s+beam|supported\s+at\s+(?:its|both|the)\s+(?:two\s+)?ends|freely\s+supported/.test(low) || (ov !== null && explicit.length === 0)) {
    p.supportKind = ov !== null ? 'overhanging' : 'simply_supported';
    const b = spanSi ?? L;
    p.supports = [{ x: { frac: 0, text: 'left end' }, type: 'pinned' }, ov !== null && b !== null ? { x: { si: b, text: `${(b).toPrecision(4).replace(/\.?0+$/, '')} m` }, type: 'roller' } : { x: { frac: 1, text: 'right end' }, type: 'roller' }];
    c.notes.push(`Simple supports modelled as a pin at the left${ov !== null ? '' : ' end'} and a roller at the ${ov !== null ? 'second support' : 'right end'}.`);
  } else if (explicit.length) {
    p.supportKind = 'explicit';
    for (const m of explicit) {
      const type = /fixed/.test(m[1]) ? 'fixed' : /roller/.test(m[1]) ? 'roller' : 'pinned';
      let x: Pos | null = null;
      if (m[2] !== undefined && isDim(c, m[2], 'length')) x = { si: Math.abs(tk(c, m[2]).q!.si), text: tk(c, m[2]).q!.text };
      else if (m[3] === 'left' || m[4] === 'a') x = { frac: 0, text: 'left end' };
      else if (m[3] === 'right' || m[4] === 'b') x = { frac: 1, text: 'right end' };
      if (x) p.supports.push({ x, type });
    }
  } else {
    const sup = new RegExp(`supported\\s+(?:on\\s+\\w+\\s+)?at\\s+(?:x\\s*=\\s*)?${T}((?:\\s*(?:,|and)\\s*(?:x\\s*=\\s*)?${T})+)`).exec(low);
    if (sup) {
      const ids = [sup[1], ...all(new RegExp(T), sup[2]).map((x) => x[1])].filter((i) => isDim(c, i, 'length'));
      p.supportKind = 'explicit';
      ids.forEach((i, k) => p.supports.push({ x: { si: Math.abs(tk(c, i).q!.si), text: tk(c, i).q!.text }, type: k === 0 ? 'pinned' : 'roller' }));
      c.notes.push('Supports read as a pin at the first position and rollers at the others.');
    }
  }
  const pc: PosCtx = { L, freeAtLeft: p.supportKind === 'cantilever' && fixedRight };

  // section and properties
  p.I = (() => {
    const i = pick(c, 'inertia', [
      new RegExp(`\\bi(?:xx|zz)?\\s*(?:=|:|is|of)\\s*${T}`),
      new RegExp(`(?:moment\\s+of\\s+inertia|second\\s+moment\\s+of\\s+(?:the\\s+)?area|second\\s+moment|area\\s+moment\\s+of\\s+inertia)\\s*(?:\\(i\\)\\s*)?(?:=|:|is|of|as)?\\s*(?:\\w+\\s+){0,2}?${T}`),
    ]);
    if (i !== null) return qvOf(c, i);
    const all4 = ofDim(c, 'inertia');
    return all4.length === 1 ? qvOf(c, all4[0]) : null;
  })();
  const ei = ofDim(c, 'EI')[0];
  if (ei !== undefined) p.EI = qvOf(c, ei);
  const yTok = pick(c, 'length', [new RegExp(`\\by(?:max|_max| max)?\\s*=\\s*${T}`), new RegExp(`extreme\\s+fib(?:re|er)\\s*(?:distance)?\\s*(?:of|=|is|at)?\\s*${T}`)]);
  if (yTok !== null) p.y = qvOf(c, yTok);
  const rect = new RegExp(`(?:${T}|(\\d+(?:\\.\\d+)?))\\s*(?:wide|width|broad)?\\s*(?:x|×|by|\\*)\\s*${T}\\s*(?:deep|depth|high)?`).exec(low);
  const bTok = pick(c, 'length', [new RegExp(`(?:width|breadth)\\s*(?:\\(b\\)\\s*)?(?:of|=|:|is)?\\s*${T}`), new RegExp(`\\bb\\s*=\\s*${T}`), new RegExp(`${T}\\s*(?:wide|broad)`)]);
  const hTok = pick(c, 'length', [new RegExp(`(?:depth|height)\\s*(?:\\(h\\)\\s*)?(?:of|=|:|is)?\\s*${T}`), new RegExp(`\\b[hd]\\s*=\\s*${T}`), new RegExp(`${T}\\s*(?:deep|high)`)]);
  const dTok = pick(c, 'length', [new RegExp(`(?:diameter|dia\\.?)\\s*(?:\\(d\\)\\s*)?(?:of|=|:|is)?\\s*${T}`), new RegExp(`${T}\\s*(?:diameter|dia\\b)`), new RegExp(`\\bø\\s*${T}`)]);
  if (/circular|round|solid\s+(?:circular|round)|\brod\b/.test(low) && dTok !== null) p.section = { shape: 'circle', d: qvOf(c, dTok) };
  else if (bTok !== null && hTok !== null) p.section = { shape: 'rect', b: qvOf(c, bTok), h: qvOf(c, hTok) };
  else if (rect && /rectang|section|cross/.test(low) && isDim(c, rect[3], 'length')) {
    const h = tk(c, rect[3]).q!;
    let b: QV | null = null;
    if (rect[1] !== undefined && isDim(c, rect[1], 'length')) b = qvOf(c, rect[1]);
    else if (rect[1] !== undefined && !tk(c, rect[1]).q) b = v(tk(c, rect[1]).value * (Math.abs(h.si) / Number(/^-?[\d.]+/.exec(h.text.replace(/,/g, ''))?.[0] ?? 1)), `${tk(c, rect[1]).value} ${h.unit}`);
    if (b) p.section = { shape: 'rect', b, h: v(Math.abs(h.si), h.text) };
  }
  if (p.section && hTok !== null && p.I && !p.section.b) p.section = null;
  if (!p.section && hTok !== null && p.I && !p.y) {
    p.y = v(Math.abs(tk(c, hTok).q!.si) / 2, `${tk(c, hTok).q!.text} / 2`, 'derived', 'half the depth (symmetric section)');
    c.notes.push('Extreme-fibre distance y taken as half the stated depth (symmetric section).');
  }

  // loads
  const stops: QDim[] = ['force', 'dist', 'moment'];
  const dir = (s: string) => !/\bupward|\bupwards|acting\s+up|\bup\b|uplift/.test(s);
  ofDim(c, 'force').forEach((i) => {
    const { before, after } = around(c, i, stops);
    if (/reaction|capacity|limit|allowable|maximum\s+shear/.test(before.slice(-30))) return;
    // a total UDL given as a force
    if (/(?:udl|uniformly\s+distributed\s+load|distributed\s+load|uniform\s+load)\s*(?:of|=|:)?\s*(?:a\s+)?(?:total\s+(?:of\s+)?)?$/.test(before) || /^\s*(?:uniformly\s+distributed|distributed|udl)/.test(after)) {
      if (L === null) return;
      const [x1, x2] = readExtent(c, after, pc, spanSi);
      const a = x1.si ?? (x1.frac ?? 0) * L, b = x2.si ?? (x2.frac ?? 1) * L;
      const W = Math.abs(tk(c, i).q!.si);
      p.udls.push({ x1, x2, w: v(W / Math.max(b - a, 1e-9), `${tk(c, i).q!.text} total`, 'derived', 'total load ÷ loaded length'), down: dir(before + after) });
      c.notes.push(`A total distributed load of ${tk(c, i).q!.text} was converted to an intensity (total ÷ loaded length).`);
      return;
    }
    let poss = readPositions(c, after, pc);
    if (!poss.length) poss = readPositions(c, before, pc);
    const P = qvOf(c, i);
    const down = dir(before + after);
    if (tk(c, i).q!.si < 0) c.notes.push(`A negative load (${tk(c, i).q!.text}) was read as a magnitude; check its direction.`);
    if (!poss.length) p.pointLoads.push({ x: null, P, down });
    else poss.forEach((x) => p.pointLoads.push({ x, P: { ...P }, down }));
  });
  // "two point loads of 10 kN each at 2 m and 4 m" is handled by multiple positions above

  ofDim(c, 'dist').forEach((i) => {
    const { before, after } = around(c, i, stops);
    const ctxt = before + ' ' + after;
    if (/varying|triangular|\buvl\b|linearly|increasing|decreasing|trapez/.test(ctxt)) {
      // UVL: one or two intensities
      const already = p.uvls.some((u) => u.w2.text === tk(c, i).q!.text && u.w2.origin === 'text');
      if (already) return;
      const two = new RegExp(`from\\s+${T}\\s*(?:\\w+\\s+){0,5}?to\\s+${T}`).exec(c.low.slice(c.at[i], clauseBounds(c, i)[1]));
      const [x1, x2] = readExtent(c, after, pc, spanSi);
      let w1: QV, w2: QV;
      if (two && Number(two[1]) === i && isDim(c, two[2], 'dist')) {
        w1 = qvOf(c, two[1]);
        w2 = qvOf(c, two[2]);
      } else {
        const zeroRight = /zero\s+at\s+(?:the\s+)?(?:right|free\s+end|end\s+b|support\s+b)|maximum\s+at\s+(?:the\s+)?(?:left|fixed\s+end|support\s+a|end\s+a)|decreasing/.test(ctxt) && !(pc.freeAtLeft && /free\s+end/.test(ctxt));
        const zeroLeftExplicit = /zero\s+at\s+(?:the\s+)?(?:left|end\s+a|support\s+a)|maximum\s+at\s+(?:the\s+)?(?:right|end\s+b|support\s+b)|from\s+zero/.test(ctxt);
        const W = qvOf(c, i);
        const zero = v(0, '0', 'text');
        if (zeroRight) [w1, w2] = [W, zero];
        else [w1, w2] = [zero, W];
        if (!zeroRight && !zeroLeftExplicit) c.notes.push('Triangular load read as zero at the left, rising to its peak at the right. Change it in the review if the text meant otherwise.');
      }
      p.uvls.push({ x1, x2, w1, w2, down: dir(ctxt) });
      return;
    }
    const [x1, x2] = readExtent(c, after, pc, spanSi);
    p.udls.push({ x1, x2, w: qvOf(c, i), down: dir(ctxt) });
  });

  ofDim(c, 'moment').forEach((i) => {
    const { before, after } = around(c, i, stops);
    if (/maximum|max\.?|bending\s+moment\s+(?:of|is)|capacity|resisting/.test(before.slice(-30))) return;
    const ctxt = before + ' ' + after;
    const ccw = /anti-?\s?clockwise|counter-?\s?clockwise|\bccw\b/.test(ctxt) ? true : /clockwise|\bcw\b/.test(ctxt) ? false : null;
    let poss = readPositions(c, after, pc);
    if (!poss.length) poss = readPositions(c, before, pc);
    const M = qvOf(c, i);
    if (!poss.length) p.moments.push({ x: null, M, ccw });
    else poss.forEach((x) => p.moments.push({ x, M: { ...M }, ccw }));
  });

  if (p.pointLoads.some((l) => l.down) || p.udls.some((l) => l.down) || p.uvls.some((l) => l.down)) {
    if (!/downward|vertically\s+down|gravity|acting\s+down/.test(low)) c.notes.push('Loads with no stated direction act downward (gravity loads).');
  }
  return p;
}

/** Extent of a distributed load from the text after it. */
function readExtent(c: Ctx, after: string, pc: PosCtx, spanSi: number | null): [Pos, Pos] {
  const full: [Pos, Pos] = [{ frac: 0, text: 'left end' }, { frac: 1, text: 'right end' }];
  if (/over\s+(?:the\s+|its\s+)?(?:entire|whole|full|total|complete)\s+(?:span|length|beam)|throughout|along\s+(?:its|the)\s+(?:entire|whole|full)?\s*length|whole\s+span|entire\s+span/.test(after)) return full;
  if (/over\s+(?:the\s+)?left\s+half/.test(after)) return [{ frac: 0, text: 'left end' }, { frac: 0.5, text: 'midspan' }];
  if (/over\s+(?:the\s+)?right\s+half/.test(after)) return [{ frac: 0.5, text: 'midspan' }, { frac: 1, text: 'right end' }];
  if (/over\s+(?:the\s+)?overhang/.test(after) && spanSi !== null) return [{ si: spanSi, text: 'support' }, { frac: 1, text: 'right end' }];
  if (/over\s+(?:the\s+)?span\s+between|between\s+(?:the\s+)?supports/.test(after) && spanSi !== null) return [{ frac: 0, text: 'left end' }, { si: spanSi, text: 'second support' }];
  const ft = new RegExp(`(?:from|between)\\s+(?:x\\s*=\\s*)?${T}\\s*(?:to|and|-)\\s*(?:x\\s*=\\s*)?${T}`).exec(after);
  if (ft && isDim(c, ft[1], 'length') && isDim(c, ft[2], 'length'))
    return [{ si: Math.abs(tk(c, ft[1]).q!.si), text: tk(c, ft[1]).q!.text }, { si: Math.abs(tk(c, ft[2]).q!.si), text: tk(c, ft[2]).q!.text }];
  const over = new RegExp(`over\\s+(?:a\\s+)?(?:length|distance)?\\s*(?:of\\s+)?${T}\\s*(?:from\\s+(?:the\\s+)?(left|right|fixed|free|support\\s+a|support\\s+b|a\\b|b\\b))?`).exec(after);
  if (over && isDim(c, over[1], 'length')) {
    const d = Math.abs(tk(c, over[1]).q!.si);
    const ref = over[2] ?? 'left';
    const mirror = /right|support\s+b|^b$/.test(ref) || (ref === 'free' && !pc.freeAtLeft) || (ref === 'fixed' && pc.freeAtLeft);
    if (!over[2]) c.notes.push(`Partial distributed load over ${tk(c, over[1]).q!.text} taken from the left end.`);
    if (mirror && pc.L !== null) return [{ si: pc.L - d, text: `${tk(c, over[1]).q!.text} from ${ref}` }, { frac: 1, text: 'right end' }];
    return [{ frac: 0, text: 'left end' }, { si: d, text: tk(c, over[1]).q!.text }];
  }
  c.notes.push('Distributed load with no stated extent taken over the whole length.');
  return full;
}

/* ---------------------------------------------------------------- axial bar */

/** "<fixed|clamped|attached …> … at its left end" or "the left end is <fixed …>", not reaching across the other end's name */
const END_FIXED = (side: 'left' | 'right') =>
  new RegExp(`(?:fixed|clamped|attached|anchored|welded|built[- ]in)(?:(?!left|right)[^.;]){0,40}?\\b(?:at|to)\\s+(?:its|the)\\s+${side}(?:[- ]hand)?\\s+end|\\b${side}(?:[- ]hand)?\\s+end\\s+(?:is\\s+)?(?:rigidly\\s+)?(?:fixed|clamped|attached|anchored|welded|built[- ]in)`);

/** Direction words for an axial load: +1 right, -1 left, 0 not stated. */
const AXIAL_RIGHT = /to\s+the\s+right|rightward|\+\s*x|positive\s+x|away\s+from\s+the\s+(?:fixed|wall|support)|(?:pointing|directed|acting|acts?|pushing|pulling)\s+(?:to(?:wards?)?\s+the\s+)?right\b|towards?\s+the\s+right/;
const AXIAL_LEFT = /to\s+the\s+left|leftward|-\s*x\s+direction|negative\s+x|towards?\s+the\s+(?:fixed|wall|support)|(?:pointing|directed|acting|acts?|pushing|pulling)\s+(?:to(?:wards?)?\s+the\s+)?left\b|towards?\s+the\s+left/;

/**
 * Clauses about the load that hold no number, joined per sentence: "The axial load P acts at the midpoint, pointing
 * right." or "…, with P at its midpoint acting to the right." Clauses about supports, walls or gaps are left out.
 */
const loadSentences = (low: string) =>
  low.split(/[.;\n?]/)
    .filter((t) => /\b(?:load|force|p)\b/.test(t))
    .map((t) => t.split(',').filter((part) => !/⟦\d+⟧|\bgap\b|clearance|fixed|clamped|support|wall|attached|anchored/.test(part)).join(','))
    .filter((t) => t.trim());

function parseAxial(c: Ctx): AxialProblem {
  const low = c.low;
  const p: AxialProblem = {
    kind: 'axial', material: readMaterial(low), E: readE(c), alpha: null, deltaT: null, segments: [], supports: [], gap: null, loads: [], wants: readWants(low, 'axial'),
  };
  // thermal
  const al = pick(c, 'alpha', [new RegExp(`(?:α|alpha|coefficient\\s+of\\s+(?:linear\\s+)?(?:thermal\\s+)?expansion)\\s*(?:\\(α\\)\\s*)?(?:=|:|is|of)?\\s*${T}`)])
    ?? ofDim(c, 'alpha')[0] ?? null;
  if (al !== null) p.alpha = qvOf(c, al);
  else {
    const m = new RegExp(`(?:α|alpha|coefficient\\s+of\\s+(?:linear\\s+)?(?:thermal\\s+)?expansion)\\s*(?:=|:|is|of)?\\s*${T}`).exec(low);
    if (m && !tk(c, m[1]).q) p.alpha = v(tk(c, m[1]).value, String(tk(c, m[1]).value));
  }
  const dt = new RegExp(`(?:temperature|temp\\.?)\\s+(?:\\w+\\s+){0,3}?(rise|increase|raised|increased|drop|decrease|fall|lowered|reduced|change)\\w*\\s+(?:\\w+\\s+){0,2}?${T}|${T}\\s*(?:rise|increase|drop|decrease|fall)\\s+(?:in|of)\\s+temperature|heated\\s+(?:\\w+\\s+){0,3}?(?:by|through)\\s+${T}|cooled\\s+(?:\\w+\\s+){0,3}?(?:by|through)\\s+${T}|(?:δt|delta\\s*t|Δt)\\s*=\\s*${T}`).exec(low);
  if (dt) {
    const id = dt[2] ?? dt[3] ?? dt[4] ?? dt[5] ?? dt[6];
    const t = tk(c, id);
    const drop = /drop|decrease|fall|lower|reduc/.test(dt[1] ?? '') || /cooled/.test(dt[0]) || /(?:drop|decrease|fall)\s+(?:in|of)/.test(dt[0]);
    const val = Math.abs(t.q?.si ?? t.value) * (drop ? -1 : 1);
    p.deltaT = v(val, t.q?.text ?? String(t.value));
  }

  // named points: "AB", "BC", "CD"
  const labels = all(/\b(?:portion|part|segment|section|length|bar)?\s*\b([a-e])([a-e])\b/, low).map((m) => m[1] + m[2]).filter((s) => s.charCodeAt(1) === s.charCodeAt(0) + 1);
  const uniqLabels = [...new Set(labels)];

  // areas (direct or from diameter), in order of appearance
  type Sec = { idx: number; A: QV; A2: QV | null };
  const secs: Sec[] = [];
  const diaRe = new RegExp(`(?:diameter|dia\\.?|\\bd\\s*=|ø)\\s*(?:\\(d\\)\\s*)?(?:of|=|:|is)?\\s*${T}|${T}\\s*(?:diameter|dia\\b)`);
  const taper = /taper/.test(low);
  const areaIdx = ofDim(c, 'area').filter((i) => !/reaction|stress/.test(c.low.slice(Math.max(0, c.at[i] - 15), c.at[i])));
  for (const i of areaIdx) secs.push({ idx: c.at[i], A: qvOf(c, i), A2: null });
  for (const m of all(diaRe, low)) {
    const id = m[1] ?? m[2];
    if (!isDim(c, id, 'length')) continue;
    const d = Math.abs(tk(c, id).q!.si);
    secs.push({ idx: c.at[Number(id)], A: v(Math.PI * d * d / 4, `π(${tk(c, id).q!.text})²/4`, 'derived', `from diameter ${tk(c, id).q!.text}`), A2: null });
  }
  // "diameters of 30 mm and 20 mm"
  for (const m of all(new RegExp(`diameters?\\s+(?:of\\s+)?${T}((?:\\s*(?:,|and)\\s*${T})+)`), low)) {
    for (const x of all(new RegExp(T), m[2])) {
      if (!isDim(c, x[1], 'length') || secs.some((s) => s.idx === c.at[Number(x[1])])) continue;
      const d = Math.abs(tk(c, x[1]).q!.si);
      secs.push({ idx: c.at[Number(x[1])], A: v(Math.PI * d * d / 4, `π(${tk(c, x[1]).q!.text})²/4`, 'derived', `from diameter ${tk(c, x[1]).q!.text}`), A2: null });
    }
  }
  secs.sort((a, b) => a.idx - b.idx);
  const diaIds = new Set<number>();
  for (const m of all(diaRe, low)) diaIds.add(Number(m[1] ?? m[2]));
  for (const m of all(new RegExp(`diameters?\\s+(?:of\\s+)?${T}((?:\\s*(?:,|and)\\s*${T})+)`), low)) {
    diaIds.add(Number(m[1]));
    all(new RegExp(T), m[2]).forEach((x) => diaIds.add(Number(x[1])));
  }

  // gap
  const g = pick(c, 'length', [new RegExp(`(?:gap|clearance)\\s*(?:\\(δ\\)\\s*)?(?:of|=|:|is)?\\s*${T}`), new RegExp(`${T}\\s*(?:gap|clearance)`)]);
  if (g !== null) p.gap = qvOf(c, g);

  // segment lengths: length tokens that are not positions, diameters, gaps, displacements
  const lenIdx = ofDim(c, 'length').filter((i) => {
    if (diaIds.has(i) || i === g) return false;
    const b = c.low.slice(Math.max(0, c.at[i] - 28), c.at[i]);
    const a = c.low.slice(c.at[i] + tokLen(i), c.at[i] + tokLen(i) + 20);
    if (/\bat\s+(?:a\s+)?(?:distance\s+(?:of\s+)?)?(?:x\s*=\s*)?$|from\s+(?:x\s*=\s*)?$|to\s+(?:x\s*=\s*)?$|x\s*=\s*$/.test(b)) return false;
    if (/(?:elongat|extension|deform|displac|shorten|move|thick|width|breadth|depth|side)\w*\s*(?:of|=|is|by)?\s*$/.test(b)) return false;
    if (/^\s*(?:from|thick|wide|deep|square|side)/.test(a)) return false;
    if (/^\s*(?:on\s+)?(?:each|either|both)\s+sides?|^\s*(?:to|on)\s+(?:the\s+)?(?:left|right)\s+of\s+(?:the\s+)?(?:load|force)/.test(a)) return false;
    return true;
  });
  // "two segments each 500 mm long"
  const each = new RegExp(`each\\s+(?:of\\s+)?(?:length\\s+)?${T}|${T}\\s+(?:long\\s+)?each`).exec(low);
  const count = countBefore(c, /(?:segments?|portions?|parts?|steps?|sections?)/);
  let lengths: QV[] = lenIdx.map((i) => qvOf(c, i));
  if (each && count && count > 1) {
    const id = each[1] ?? each[2];
    if (isDim(c, id, 'length')) lengths = Array.from({ length: count }, () => qvOf(c, id));
  }

  if (taper && secs.length >= 2) {
    p.segments = [{ length: lengths[0] ?? null, A: secs[0].A, A2: secs[1].A }];
    c.notes.push('Tapered bar: area varies linearly from the first to the second stated value; modelled with 10 elements.');
  } else {
    const n = Math.max(lengths.length, secs.length, uniqLabels.length, 1);
    if (secs.length === 1 && lengths.length > 1 && !/stepped|segments?|portions?|parts?/.test(low)) {
      // one bar, extra length tokens are probably positions without "at"
      p.segments = [{ length: lengths[0], A: secs[0].A, A2: null }];
    } else {
      for (let k = 0; k < n; k++) {
        const s: AxialSegment = { length: lengths[k] ?? null, A: secs[k]?.A ?? (secs.length === 1 && /same\s+(?:cross[- ]section|area)|uniform/.test(low) ? secs[0].A : null), A2: null };
        if (uniqLabels[k]) s.label = uniqLabels[k].toUpperCase();
        p.segments.push(s);
      }
    }
  }

  // supports
  if (/(?:fixed|held|clamped|restrained)\s+(?:rigidly\s+)?(?:at|between)\s+both\s+ends|both\s+ends\s+(?:are\s+)?(?:fixed|rigidly\s+fixed|clamped|restrained|held)|between\s+(?:two\s+)?rigid\s+(?:walls|supports)|fixed\s+at\s+(?:its\s+)?ends|rigid\s+supports?\s+at\s+both/.test(low)) {
    p.supports = [{ at: 'left', type: 'fixed' }, { at: 'right', type: 'fixed' }];
  } else if (/fixed\s+at\s+(?:the\s+|its\s+)?(?:right|bottom|lower)|(?:right|bottom|lower)\s+end\s+(?:is\s+)?fixed/.test(low) || END_FIXED('right').test(low)) {
    p.supports = [{ at: 'right', type: 'fixed' }];
  } else if (/fixed\s+at\s+(?:the\s+|its\s+)?(?:left|top|upper|one|end\s+a|a\b)|(?:left|top|upper|one)\s+end\s+(?:is\s+)?(?:fixed|rigidly\s+fixed|clamped)|fixed\s+(?:end|support)|(?:hangs|hanging|suspended)\s+(?:vertically\s+)?from|rigidly\s+fixed|fixed\s+to\s+(?:a\s+)?(?:rigid\s+)?(?:wall|support|ceiling)|built[- ]in|cantilever/.test(low) || END_FIXED('left').test(low)) {
    p.supports = [{ at: 'left', type: 'fixed' }];
    if (/one\s+end/.test(low)) c.notes.push('“Fixed at one end” taken as the left end (x = 0).');
  }

  // positions of junctions and named points
  const known = p.segments.every((s) => s.length);
  const xs: number[] = [0];
  if (known) p.segments.forEach((s) => xs.push(xs[xs.length - 1] + s.length!.si));
  const Ltot = known ? xs[xs.length - 1] : null;
  const points: Record<string, number> = {};
  if (known && p.segments.every((s) => s.label)) {
    p.segments.forEach((s, k) => {
      points[s.label![0]] = xs[k];
      points[s.label![1]] = xs[k + 1];
    });
  }
  const pc: PosCtx = { L: Ltot, freeAtLeft: p.supports.length === 1 && p.supports[0].at === 'right', points, junctions: known ? xs.slice(1, -1) : [] };

  // loads
  const forces = ofDim(c, 'force').filter((i) => !/reaction|capacity|limit|allowable/.test(around(c, i, ['force']).before.slice(-25)));
  forces.forEach((i) => {
    const { before, after } = around(c, i, ['force']);
    let poss = readPositions(c, after, pc);
    if (!poss.length) poss = readPositions(c, before, pc);
    const fixedLeftOnly = p.supports.length === 1 && p.supports[0].at === 'left';
    const fixedRightOnly = p.supports.length === 1 && p.supports[0].at === 'right';
    const dirIn = (t: string): 1 | -1 | 0 => {
      if (AXIAL_RIGHT.test(t)) return 1;
      if (AXIAL_LEFT.test(t)) return -1;
      if (/tensile|tension|pull|stretch/.test(t)) return fixedRightOnly ? -1 : fixedLeftOnly ? 1 : 0;
      if (/compressive|compression|push|thrust/.test(t)) return fixedRightOnly ? 1 : fixedLeftOnly ? -1 : 0;
      return 0;
    };
    // the words nearest the load decide: its own clause first, then the words before it
    let dir: 1 | -1 | 0 = tk(c, i).q!.si < 0 ? -1 : dirIn(after) || dirIn(before);
    if (forces.length === 1) {
      for (const t of loadSentences(low)) {
        if (!poss.length) {
          poss = readPositions(c, t, pc);
          if (poss.length) c.notes.push(`Load position read from: “${t.trim()}”.`);
        }
        if (dir === 0) {
          dir = dirIn(t);
          if (dir) c.notes.push(`Load direction read from: “${t.trim()}”.`);
        }
      }
    }
    const P = qvOf(c, i);
    if (!poss.length) p.loads.push({ x: null, P, dir });
    else poss.forEach((x) => p.loads.push({ x, P: { ...P }, dir }));
  });
  // a distributed axial load is not read from text (rare); the full editor has it
  if (ofDim(c, 'dist').length) c.notes.push('Distributed axial loads are not read from text; add them with EDIT MODEL.');
  return p;
}

/* ---------------------------------------------------------------- truss */

function parseTruss(c: Ctx): TrussProblem {
  const low = c.low;
  const p: TrussProblem = {
    kind: 'truss', material: readMaterial(low), template: null, nodes: [], coordUnit: null, members: [], supports: [], loads: [], E: readE(c), A: null, wants: readWants(low, 'truss'),
  };
  const ai = pick(c, 'area', [new RegExp(`(?:area|\\ba\\s*=)\\s*(?:\\(a\\)\\s*)?(?:of|=|:|is)?\\s*(?:\\w+\\s+){0,2}?${T}`)]) ?? ofDim(c, 'area')[0] ?? null;
  if (ai !== null) p.A = qvOf(c, ai);
  else {
    const d = pick(c, 'length', [new RegExp(`(?:diameter|dia\\.?)\\s*(?:of|=|:|is)?\\s*${T}`)]);
    if (d !== null) {
      const dd = Math.abs(tk(c, d).q!.si);
      p.A = v(Math.PI * dd * dd / 4, `π(${tk(c, d).q!.text})²/4`, 'derived', `from diameter ${tk(c, d).q!.text}`);
    }
  }

  // explicit coordinates: "node 1 (0, 0)", "joint A at (4 m, 0)", "C(2,3)"
  const coordRe = new RegExp(`(?:nodes?|joints?|points?)?\\s*(?:${T}|\\b([a-z])\\b)\\s*(?:at|:|=|is\\s+at|located\\s+at)?\\s*\\(\\s*${T}\\s*,\\s*${T}\\s*\\)`);
  const coords = all(coordRe, low);
  let unitFromTokens: boolean | null = null;
  for (const m of coords) {
    const id = m[1] !== undefined ? String(Math.round(tk(c, m[1]).value)) : m[2].toUpperCase();
    if (m[1] !== undefined && tk(c, m[1]).q) continue;
    const tx = tk(c, m[3]), ty = tk(c, m[4]);
    const withUnit = !!(tx.q || ty.q);
    if (withUnit && ((tx.q && tx.q.dim !== 'length') || (ty.q && ty.q.dim !== 'length'))) continue;
    unitFromTokens = withUnit;
    const x = tx.q ? tx.q.si : tx.value, y = ty.q ? ty.q.si : ty.value;
    if (!p.nodes.some((n) => n.id === id)) p.nodes.push({ id, x, y });
  }
  if (p.nodes.length) {
    if (unitFromTokens) p.coordUnit = 'm';
    else if (/(?:coordinates|dimensions|all\s+(?:lengths|distances))\s+(?:are\s+)?(?:given\s+)?in\s+(?:mm|millimet)|\(\s*mm\s*\)|in\s+mm\b/.test(low)) p.coordUnit = 'mm';
    else if (/(?:coordinates|dimensions|all\s+(?:lengths|distances))\s+(?:are\s+)?(?:given\s+)?in\s+(?:m|met(?:re|er)s?)\b|\(\s*m\s*\)|in\s+met(?:re|er)s|\bin\s+m\b/.test(low)) p.coordUnit = 'm';
  }

  // templates
  const hTok = pick(c, 'length', [new RegExp(`(?:height|rise|depth)\\s*(?:\\(h\\)\\s*)?(?:of|=|:|is)?\\s*${T}`), new RegExp(`${T}\\s*(?:high|tall|deep|rise)`)]);
  const spanTok = pick(c, 'length', [new RegExp(`(?:span|base|length|bottom\\s+chord)\\s*(?:\\(l\\)\\s*)?(?:of|=|:|is)?\\s*${T}`), new RegExp(`${T}\\s*(?:span|base|long)`)]);
  const panelTok = pick(c, 'length', [new RegExp(`(?:panels?|bays?)\\s*(?:\\w+\\s+){0,2}?(?:of|=|:|is|each)?\\s*${T}`), new RegExp(`${T}\\s*(?:panels?|bays?)`), new RegExp(`panel\\s+(?:length|width|spacing)\\s*(?:of|=|:|is)?\\s*${T}`)]);
  const nPanels = countBefore(c, /(?:panels?|bays?)/);
  const family = /\bwarren\b/.test(low) ? 'warren' : /\bpratt\b/.test(low) ? 'pratt' : /\bhowe\b/.test(low) ? 'howe' : /triang/.test(low) ? 'triangle' : null;
  if (!p.nodes.length && family) {
    const H = hTok !== null ? Math.abs(tk(c, hTok).q!.si) : null;
    if (family === 'triangle') {
      const B = spanTok !== null ? Math.abs(tk(c, spanTok).q!.si) : null;
      if (B !== null && H !== null) {
        const right = /right[- ]angled|right\s+triangle/.test(low);
        p.nodes = [{ id: '1', x: 0, y: 0 }, { id: '2', x: B, y: 0 }, { id: '3', x: right ? 0 : B / 2, y: H }];
        p.members = [['1', '2'], ['2', '3'], ['1', '3']];
        p.coordUnit = 'm';
        p.template = right ? 'right-angled triangle' : 'triangle (apex at mid-span)';
        c.notes.push(right ? 'Right-angled triangle: apex placed above the left support.' : 'Triangular truss: apex placed above the middle of the base (isosceles).');
      }
    } else {
      let n = nPanels;
      let pl = panelTok !== null ? Math.abs(tk(c, panelTok).q!.si) : null;
      const span = spanTok !== null ? Math.abs(tk(c, spanTok).q!.si) : null;
      if (n === null && pl !== null && span !== null) n = Math.round(span / pl);
      if (pl === null && n !== null && span !== null) pl = span / n;
      if (n !== null && n >= 2 && n <= 20 && pl !== null && H !== null) {
        const nodes = [];
        for (let k = 0; k <= n; k++) nodes.push({ id: String(k + 1), x: k * pl, y: 0 });
        const members: [string, string][] = [];
        for (let k = 0; k < n; k++) members.push([String(k + 1), String(k + 2)]);
        const b = (k: number) => String(k + 1);
        if (family === 'warren') {
          const t = (k: number) => String(n + 2 + k); // top node over panel k
          for (let k = 0; k < n; k++) nodes.push({ id: t(k), x: (k + 0.5) * pl, y: H });
          for (let k = 0; k < n - 1; k++) members.push([t(k), t(k + 1)]);
          for (let k = 0; k < n; k++) members.push([b(k), t(k)], [t(k), b(k + 1)]);
        } else {
          const t = (k: number) => String(n + 1 + k); // top node above bottom node k (1..n-1)
          for (let k = 1; k < n; k++) nodes.push({ id: t(k), x: k * pl, y: H });
          for (let k = 1; k < n - 1; k++) members.push([t(k), t(k + 1)]);
          for (let k = 1; k < n; k++) members.push([b(k), t(k)]);
          members.push([b(0), t(1)], [t(n - 1), b(n)]);
          for (let k = 1; k < n - 1; k++) {
            const leftHalf = k + 0.5 < n / 2;
            const pratt = family === 'pratt';
            // Pratt: diagonals slope down towards mid-span; Howe: the opposite
            if (leftHalf === pratt) members.push([t(k), b(k + 1)]);
            else members.push([b(k), t(k + 1)]);
          }
        }
        p.nodes = nodes;
        p.members = members;
        p.coordUnit = 'm';
        p.template = `${family} truss, ${n} panels`;
        c.notes.push(`${family[0].toUpperCase() + family.slice(1)} truss generated: ${n} panels of ${+pl.toPrecision(4)} m, height ${+H.toPrecision(4)} m, bottom nodes 1–${n + 1} from left to right.`);
      }
    }
  }
  const ids = new Set(p.nodes.map((n) => n.id));
  const nodeRef = (s: string | undefined): string | null => {
    if (s === undefined) return null;
    const m = /^⟦(\d+)⟧$/.exec(s.trim());
    const id = m ? (tk(c, m[1]).q ? null : String(Math.round(tk(c, m[1]).value))) : s.trim().toUpperCase();
    return id && ids.has(id) ? id : null;
  };

  // members
  if (!p.members.length) {
    const sec = /members?\s*(?:are|:|-)?\s*([^.;]*)/.exec(low);
    const src = sec ? sec[1] : '';
    for (const m of all(new RegExp(`(?:${T}|\\b([a-z]))\\s*(?:-|–|to)\\s*(?:${T}|([a-z])\\b)|\\b([a-z])([a-z])\\b`), src)) {
      const a = m[1] !== undefined ? nodeRef(`⟦${m[1]}⟧`) : m[2] ? nodeRef(m[2]) : nodeRef(m[5]);
      const b = m[3] !== undefined ? nodeRef(`⟦${m[3]}⟧`) : m[4] ? nodeRef(m[4]) : nodeRef(m[6]);
      if (a && b && a !== b && !p.members.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) p.members.push([a, b]);
    }
    // "1 - 2" with spaces is read as 1 and −2 by the number scanner
    if (!p.members.length && sec) {
      for (const m of all(new RegExp(`${T}\\s*${T}`), src)) {
        const t2 = tk(c, m[2]);
        if (t2.value < 0 && !t2.q) {
          const a = nodeRef(`⟦${m[1]}⟧`), b = ids.has(String(-t2.value)) ? String(-t2.value) : null;
          if (a && b && a !== b) p.members.push([a, b]);
        }
      }
    }
    if (!p.members.length && p.nodes.length === 3 && /triang/.test(low)) {
      p.members = [[p.nodes[0].id, p.nodes[1].id], [p.nodes[1].id, p.nodes[2].id], [p.nodes[0].id, p.nodes[2].id]];
      c.notes.push('Triangular truss: the three nodes are joined by three members.');
    }
  }

  // supports
  const bottom = p.nodes.filter((n) => Math.abs(n.y - Math.min(...p.nodes.map((m) => m.y))) < 1e-9).sort((a, b) => a.x - b.x);
  const leftN = bottom[0]?.id, rightN = bottom[bottom.length - 1]?.id;
  const nodeTok = `(?:node|joint|point)?\\s*(?:${T}|\\b([a-z])\\b)`;
  const setSup = (node: string | null, type: TrussProblem['supports'][number]['type']) => {
    if (!node) return;
    p.supports = p.supports.filter((s) => s.node !== node);
    p.supports.push({ node, type });
  };
  const rollerType = (s: string): 'roller_x' | 'roller_y' => (/vertical\s+(?:wall|surface|plane)|roller_y|rolls?\s+vertically/.test(s) ? 'roller_y' : 'roller_x');
  for (const m of all(new RegExp(`(pin(?:ned)?|hinged?|roller)\\s+(?:support\\s+)?(?:is\\s+)?(?:at|on)\\s+${nodeTok}`), low)) {
    setSup(nodeRef(m[2] !== undefined ? `⟦${m[2]}⟧` : m[3]), /roller/.test(m[1]) ? rollerType(low) : 'pin');
  }
  for (const m of all(new RegExp(`${nodeTok}\\s+(?:is|being)\\s+(?:a\\s+)?(pinned|hinged|pin|roller|on\\s+(?:a\\s+)?roller)`), low)) {
    setSup(nodeRef(m[1] !== undefined ? `⟦${m[1]}⟧` : m[2]), /roller/.test(m[3]) ? rollerType(low) : 'pin');
  }
  for (const m of all(new RegExp(`${nodeTok}\\s+(?:rests|sits|is\\s+supported|stands)\\s+on\\s+(?:a\\s+)?(roller|pin|hinge)`), low)) {
    setSup(nodeRef(m[1] !== undefined ? `⟦${m[1]}⟧` : m[2]), /roller/.test(m[3]) ? rollerType(low) : 'pin');
  }
  if (!p.supports.length && leftN && rightN && leftN !== rightN) {
    if (/(?:pin(?:ned)?|hinged?)\s+(?:support\s+)?at\s+(?:the\s+)?left.{0,40}?roller.{0,25}?right|simply[- ]supported|pin\s+and\s+(?:a\s+)?roller|hinged?\s+at\s+(?:the\s+)?left.{0,30}roller/.test(low)) {
      setSup(leftN, 'pin');
      setSup(rightN, rollerType(low));
      c.notes.push(`Supports: pin at node ${leftN} (left), roller at node ${rightN} (right).`);
    } else if (/roller\s+(?:support\s+)?at\s+(?:the\s+)?left.{0,40}pin(?:ned)?\s+(?:support\s+)?at\s+(?:the\s+)?right/.test(low)) {
      setSup(leftN, rollerType(low));
      setSup(rightN, 'pin');
    } else if (/(?:pinned|hinged)\s+at\s+both|both\s+supports\s+(?:are\s+)?(?:pinned|hinged)|two\s+pin(?:ned)?\s+supports/.test(low)) {
      setSup(leftN, 'pin');
      setSup(rightN, 'pin');
    }
  }
  if (p.supports.some((s) => s.type === 'roller_x') && !/horizontal\s+(?:surface|plane)|roller_x/.test(low)) c.notes.push('Rollers taken on a horizontal surface (free to move along x).');

  // loads
  const top = p.nodes.length ? Math.max(...p.nodes.map((n) => n.y)) : 0;
  const apex = p.nodes.filter((n) => n.y === top && top > 0);
  ofDim(c, 'force').forEach((i) => {
    const { before, after } = around(c, i, ['force']);
    if (/reaction|capacity|allowable/.test(before.slice(-25))) return;
    const ctxt = `${before} ${after}`;
    const P = Math.abs(tk(c, i).q!.si);
    let targets: string[] = [];
    const at = new RegExp(`(?:at|on|to)\\s+(?:the\\s+)?${nodeTok}`).exec(after) ?? new RegExp(`${nodeTok}\\s+(?:carries|supports|is\\s+subjected\\s+to|has|is\\s+loaded\\s+with)`).exec(before) ?? new RegExp(`(?:at|on)\\s+(?:the\\s+)?${nodeTok}\\s*(?:,|there\\s+is)?\\s*(?:a|an)?\\s*(?:\\w+\\s+){0,3}$`).exec(before);
    if (at) {
      const id = nodeRef(at[1] !== undefined ? `⟦${at[1]}⟧` : at[2]);
      if (id) targets = [id];
    }
    if (!targets.length && /(?:apex|top|crown|ridge|peak)/.test(ctxt) && apex.length === 1) targets = [apex[0].id];
    if (!targets.length && /each\s+(?:of\s+the\s+)?(?:bottom|lower|interior\s+bottom)?\s*(?:panel\s+)?(?:joint|node|point)s?|all\s+(?:the\s+)?(?:bottom|lower)\s+(?:panel\s+)?(?:joints|nodes)/.test(ctxt)) {
      targets = bottom.slice(1, -1).map((n) => n.id);
      if (/each\s+top|all\s+(?:the\s+)?top/.test(ctxt)) targets = p.nodes.filter((n) => n.y === top).map((n) => n.id);
    }
    if (!targets.length && /(?:mid-?span|cent(?:re|er)|middle)\s*(?:bottom\s+)?(?:joint|node)?/.test(ctxt) && bottom.length % 2 === 1) targets = [bottom[(bottom.length - 1) / 2].id];
    let Fx = 0, Fy = -P;
    const ang = new RegExp(`${T}\\s*(?:°|deg)?\\s*(?:to|with|from)\\s+(?:the\\s+)?(horizontal|vertical)`).exec(ctxt);
    if (ang) {
      const th = (tk(c, ang[1]).value * Math.PI) / 180;
      const fromH = ang[2] === 'horizontal';
      const sx = /to\s+the\s+left|leftward/.test(ctxt) ? -1 : 1;
      const sy = /upward/.test(ctxt) ? 1 : -1;
      Fx = sx * P * (fromH ? Math.cos(th) : Math.sin(th));
      Fy = sy * P * (fromH ? Math.sin(th) : Math.cos(th));
    } else if (/horizontal|to\s+the\s+right|rightward|to\s+the\s+left|leftward/.test(ctxt) && !/vertical/.test(ctxt)) {
      Fx = /to\s+the\s+left|leftward/.test(ctxt) ? -P : P;
      Fy = 0;
    } else if (/upward/.test(ctxt)) Fy = P;
    const text = tk(c, i).q!.text;
    for (const n of targets) p.loads.push({ node: n, Fx, Fy, text });
    if (!targets.length) c.notes.push(`Could not tell which joint carries the ${text} load; add it in the review.`);
  });
  if (p.loads.length && !/downward|vertical|gravity|horizontal|upward/.test(low)) c.notes.push('Loads with no stated direction act vertically downward.');
  return p;
}

/* ---------------------------------------------------------------- entry */

/** "using the penalty method / approach" → penalty; "elimination approach" → elimination */
export function readBcMethod(low: string): 'penalty' | 'elimination' | null {
  if (/\bpenalty\b/.test(low)) return 'penalty';
  if (/\belimination\b/.test(low)) return 'elimination';
  return null;
}

export const LOCAL_ENGINE_LABEL = 'Local rule-based parser (no AI model connected)';

export function interpretLocal(text: string): Interpretation {
  const t = text.trim();
  if (t.length < 12) return { engine: 'local', kind: null, unsupported: null, evidence: [], notes: [], problem: null };
  const cl = classify(t);
  if (!cl.kind) return { engine: 'local', kind: null, unsupported: cl.unsupported, evidence: cl.evidence, notes: cl.ambiguous ? ['The description matches more than one module equally. Name the structure (beam, bar or truss).'] : [], problem: null };
  const c = tokenize(t);
  const problem = cl.kind === 'beam' ? parseBeam(c) : cl.kind === 'axial' ? parseAxial(c) : parseTruss(c);
  const bc = readBcMethod(c.low);
  if (bc) {
    problem.bcMethod = bc;
    c.notes.push(bc === 'penalty' ? 'Boundary conditions applied by the penalty method: C = 10⁴ × max|Kij| added at each restrained DOF.' : 'Boundary conditions applied by elimination.');
  }
  return { engine: 'local', kind: cl.kind, unsupported: null, evidence: cl.evidence, notes: [...new Set(c.notes)], problem };
}
