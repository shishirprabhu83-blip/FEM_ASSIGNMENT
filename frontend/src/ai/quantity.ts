/**
 * Engineering quantities written in plain text ("12 kN/m", "8 × 10^6 mm4", "200 GPa")
 * converted to SI. Every value in the AI workflow passes through here, so kN/N, kN/m/N/m,
 * mm/m, MPa/GPa/Pa and mm⁴/m⁴ are told apart in one place.
 *
 * SI bases: m, N, N/m, Pa, m², m⁴, N·m, N·m², °C (temperature change), 1/°C.
 */

export type QDim = 'length' | 'force' | 'dist' | 'modulus' | 'area' | 'inertia' | 'moment' | 'EI' | 'temp' | 'alpha';

interface UnitDef {
  dim: QDim;
  f: number;
  label: string;
}

const U: Record<string, UnitDef> = {
  m: { dim: 'length', f: 1, label: 'm' },
  cm: { dim: 'length', f: 1e-2, label: 'cm' },
  mm: { dim: 'length', f: 1e-3, label: 'mm' },
  n: { dim: 'force', f: 1, label: 'N' },
  kn: { dim: 'force', f: 1e3, label: 'kN' },
  'n/m': { dim: 'dist', f: 1, label: 'N/m' },
  'kn/m': { dim: 'dist', f: 1e3, label: 'kN/m' },
  'n/mm': { dim: 'dist', f: 1e3, label: 'N/mm' },
  'kn/mm': { dim: 'dist', f: 1e6, label: 'kN/mm' },
  pa: { dim: 'modulus', f: 1, label: 'Pa' },
  kpa: { dim: 'modulus', f: 1e3, label: 'kPa' },
  mpa: { dim: 'modulus', f: 1e6, label: 'MPa' },
  gpa: { dim: 'modulus', f: 1e9, label: 'GPa' },
  'n/m2': { dim: 'modulus', f: 1, label: 'N/m²' },
  'kn/m2': { dim: 'modulus', f: 1e3, label: 'kN/m²' },
  'n/mm2': { dim: 'modulus', f: 1e6, label: 'N/mm²' },
  'kn/mm2': { dim: 'modulus', f: 1e9, label: 'kN/mm²' },
  m2: { dim: 'area', f: 1, label: 'm²' },
  cm2: { dim: 'area', f: 1e-4, label: 'cm²' },
  mm2: { dim: 'area', f: 1e-6, label: 'mm²' },
  m4: { dim: 'inertia', f: 1, label: 'm⁴' },
  cm4: { dim: 'inertia', f: 1e-8, label: 'cm⁴' },
  mm4: { dim: 'inertia', f: 1e-12, label: 'mm⁴' },
  nm: { dim: 'moment', f: 1, label: 'N·m' },
  knm: { dim: 'moment', f: 1e3, label: 'kN·m' },
  nmm: { dim: 'moment', f: 1e-3, label: 'N·mm' },
  knmm: { dim: 'moment', f: 1, label: 'kN·mm' },
  nm2: { dim: 'EI', f: 1, label: 'N·m²' },
  knm2: { dim: 'EI', f: 1e3, label: 'kN·m²' },
  nmm2: { dim: 'EI', f: 1e-6, label: 'N·mm²' },
  knmm2: { dim: 'EI', f: 1e-3, label: 'kN·mm²' },
  c: { dim: 'temp', f: 1, label: '°C' },
  '/c': { dim: 'alpha', f: 1, label: '/°C' },
};

/* Unit aliases as regex fragments, most specific first. */
const M = '(?:m|metres?|meters?)';
const MM = '(?:mm|millimet(?:re|er)s?)';
const CM = '(?:cm|centimet(?:re|er)s?)';
const KN = '(?:kn|kilo\\s?newtons?)';
const N = '(?:n|newtons?)';
const PER = '\\s*(?:/|per)\\s*';
const SQ = '(?:\\s*\\^?\\s*2|²)';
const QU = '(?:\\s*\\^?\\s*4|⁴)';
const SEP = '(?:\\s*[·.\\-*×]\\s*|\\s+)?';
const ALIASES: [string, string][] = [
  [`${KN}${PER}${MM}${SQ}`, 'kn/mm2'], [`${N}${PER}${MM}${SQ}`, 'n/mm2'], [`${KN}${PER}${M}${SQ}`, 'kn/m2'], [`${N}${PER}${M}${SQ}`, 'n/m2'],
  [`(?:square|sq\\.?)\\s*${MM}`, 'mm2'], [`(?:square|sq\\.?)\\s*${CM}`, 'cm2'], [`(?:square|sq\\.?)\\s*${M}`, 'm2'],
  [`${KN}${PER}${MM}`, 'kn/mm'], [`${KN}${PER}${M}(?:\\s*run)?`, 'kn/m'], [`${N}${PER}${MM}`, 'n/mm'], [`${N}${PER}${M}(?:\\s*run)?`, 'n/m'],
  [`${KN}${SEP}${MM}${SQ}`, 'knmm2'], [`${KN}${SEP}${M}${SQ}`, 'knm2'], [`${N}${SEP}${MM}${SQ}`, 'nmm2'], [`${N}${SEP}${M}${SQ}`, 'nm2'],
  [`${KN}${SEP}${MM}`, 'knmm'], [`${KN}${SEP}${M}`, 'knm'], [`${N}${SEP}${MM}`, 'nmm'], [`${N}${SEP}${M}`, 'nm'],
  [`${MM}${QU}`, 'mm4'], [`${CM}${QU}`, 'cm4'], [`${M}${QU}`, 'm4'],
  [`${MM}${SQ}`, 'mm2'], [`${CM}${SQ}`, 'cm2'], [`${M}${SQ}`, 'm2'],
  ['gpa|giga\\s?pascals?', 'gpa'], ['mpa|mega\\s?pascals?', 'mpa'], ['kpa', 'kpa'], ['pa|pascals?', 'pa'],
  ['(?:/|per)\\s*(?:°\\s*c|℃|deg(?:rees?)?\\s*c?(?:elsius)?|k\\b)', '/c'],
  ['°\\s*c|℃|deg(?:rees?)?\\s*c(?:elsius)?|degrees?', 'c'],
  [KN, 'kn'], [N, 'n'], [MM, 'mm'], [CM, 'cm'], [M, 'm'],
];
const UNIT_RE = new RegExp(`^\\s*(?:${ALIASES.map(([a]) => `(${a})`).join('|')})(?![a-z0-9²⁴])`, 'i');

/** Same text with the typography of exponents and minus signs made plain. */
export function plain(s: string): string {
  const sup: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-' };
  return s
    .replace(/10([⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (_, e: string) => `10^${e.split('').map((c) => sup[c]).join('')}`)
    .replace(/[−–—]/g, '-')
    .replace(/\u00a0/g, ' ');
}

const NUM_SRC = String.raw`(?<![\w.])(-?(?:(?<!\()[1-9]\d{0,2}(?:,\d{3})+(?![\d.])|\d+)(?:\.\d+)?|-?\.\d+)(?:\s*(?:[x×*]|times)\s*10\s*\^\s*\(?\s*(-?\d+)\s*\)?|\s*[eE]\s*(-?\d+)(?![a-z]))?|(?<![\w.])10\s*\^\s*\(?\s*(-?\d+)\s*\)?`;

/** Reads a number at the start of s (after optional "≈", "="), with ×10^n or e-notation. */
function readNumber(s: string): { v: number; len: number } | null {
  const m = new RegExp(`^\\s*${NUM_SRC}`).exec(s);
  if (!m) return null;
  let v: number;
  if (m[4] !== undefined) v = 10 ** Number(m[4]);
  else {
    v = Number(m[1].replace(/,/g, ''));
    const e = m[2] ?? m[3];
    if (e !== undefined) v *= 10 ** Number(e);
  }
  return Number.isFinite(v) ? { v, len: m[0].length } : null;
}

function readUnit(s: string): { key: string; len: number } | null {
  const m = UNIT_RE.exec(s);
  if (!m) return null;
  const i = m.slice(1).findIndex((g) => g !== undefined);
  return i < 0 ? null : { key: ALIASES[i][1], len: m[0].length };
}

export interface Quantity {
  /** value in SI */
  si: number;
  dim: QDim;
  /** as written, e.g. "8 × 10^6 mm⁴" */
  text: string;
  unit: string;
}

export interface Found {
  value: number;
  /** null: a bare number */
  q: Quantity | null;
  index: number;
  end: number;
}

/** Every number in the text, with its unit when one follows it. */
export function scanQuantities(text: string): Found[] {
  const s = plain(text);
  const out: Found[] = [];
  const re = new RegExp(NUM_SRC, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const n = readNumber(s.slice(m.index));
    if (!n) continue;
    const u = readUnit(s.slice(m.index + n.len));
    const end = m.index + n.len + (u?.len ?? 0);
    const def = u ? U[u.key] : null;
    out.push({
      value: n.v,
      q: def ? { si: n.v * def.f, dim: def.dim, text: s.slice(m.index, end).trim(), unit: def.label } : null,
      index: m.index,
      end,
    });
    re.lastIndex = end;
  }
  return out;
}

export type Parsed = { ok: true; q: Quantity } | { ok: false; error: string };

const DIM_HINT: Record<QDim, string> = {
  length: 'a length such as 4 m or 500 mm',
  force: 'a force such as 10 kN or 500 N',
  dist: 'a distributed load such as 12 kN/m or 5 N/mm',
  modulus: 'a modulus such as 200 GPa or 70000 MPa',
  area: 'an area such as 400 mm² or 4 cm²',
  inertia: 'a second moment of area such as 8 × 10^6 mm⁴',
  moment: 'a moment such as 15 kN·m',
  EI: 'a flexural rigidity such as 800 kN·m²',
  temp: 'a temperature change such as 40 °C',
  alpha: 'a coefficient such as 12 × 10^-6 /°C',
};

/** One quantity, as typed in a review cell. Dimension must match. */
export function parseQuantity(text: string, dim: QDim): Parsed {
  const s = plain(text).trim();
  if (!s) return { ok: false, error: 'required' };
  const n = readNumber(s);
  if (!n) return { ok: false, error: `not a number: give ${DIM_HINT[dim]}` };
  const rest = s.slice(n.len).trim();
  if (!rest) {
    if (dim === 'temp' || dim === 'alpha') return { ok: true, q: { si: n.v, dim, text: s, unit: dim === 'temp' ? '°C' : '/°C' } };
    return { ok: false, error: `unit missing: give ${DIM_HINT[dim]}` };
  }
  const u = readUnit(rest);
  if (!u || rest.slice(u.len).trim()) return { ok: false, error: `unknown unit "${rest}": give ${DIM_HINT[dim]}` };
  const def = U[u.key];
  if (def.dim !== dim) return { ok: false, error: `${def.label} is not the right kind of unit here: give ${DIM_HINT[dim]}` };
  return { ok: true, q: { si: n.v * def.f, dim, text: s, unit: def.label } };
}

/** Pretty SI-ish text for a value (used when a value is calculated, not typed). */
export function formatQ(si: number, dim: QDim): string {
  const r = (v: number) => String(Number(v.toPrecision(6)));
  switch (dim) {
    case 'length': return Math.abs(si) < 0.1 && si !== 0 ? `${r(si * 1e3)} mm` : `${r(si)} m`;
    case 'force': return `${r(si / 1e3)} kN`;
    case 'dist': return `${r(si / 1e3)} kN/m`;
    case 'modulus': return `${r(si / 1e9)} GPa`;
    case 'area': return `${r(si * 1e6)} mm²`;
    case 'inertia': return `${r(si * 1e12)} mm⁴`;
    case 'moment': return `${r(si / 1e3)} kN·m`;
    case 'EI': return `${r(si / 1e3)} kN·m²`;
    case 'temp': return `${r(si)} °C`;
    case 'alpha': return `${r(si)} /°C`;
  }
}
