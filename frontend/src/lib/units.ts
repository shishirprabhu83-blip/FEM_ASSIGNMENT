/* Units shown in the input panel and how they map onto the backend's units. */

export type LengthU = 'm' | 'mm';
export type ForceU = 'N' | 'kN';
export type ModU = 'MPa' | 'GPa';
export type AreaU = 'mm2' | 'cm2' | 'm2';
export type InertiaU = 'mm4' | 'cm4' | 'm4';
export type SmallU = 'mm' | 'm';

export interface Units {
  length: LengthU;
  force: ForceU;
  modulus: ModU;
  area: AreaU;
  inertia: InertiaU;
  /** displacements, gaps, settlements and section depths */
  small: SmallU;
}

export const DEFAULT_UNITS: Units = { length: 'm', force: 'kN', modulus: 'GPa', area: 'mm2', inertia: 'mm4', small: 'mm' };

export const UNIT_OPTIONS: { [K in keyof Units]: { label: string; options: Units[K][] } } = {
  length: { label: 'Length', options: ['m', 'mm'] },
  force: { label: 'Force', options: ['N', 'kN'] },
  modulus: { label: 'E', options: ['MPa', 'GPa'] },
  area: { label: 'Area', options: ['mm2', 'cm2', 'm2'] },
  inertia: { label: 'I', options: ['mm4', 'cm4', 'm4'] },
  small: { label: 'Disp/depth', options: ['mm', 'm'] },
};

const LEN: Record<string, number> = { m: 1, cm: 1e-2, mm: 1e-3 };
const FORCE: Record<string, number> = { N: 1, kN: 1e3 };
const MOD: Record<string, number> = { MPa: 1e6, GPa: 1e9, Pa: 1, kPa: 1e3 };
const AREA: Record<string, number> = { m2: 1, cm2: 1e-4, mm2: 1e-6 };
const INERTIA: Record<string, number> = { m4: 1, cm4: 1e-8, mm4: 1e-12 };

export type Dim =
  | 'length' | 'force' | 'modulus' | 'area' | 'inertia' | 'small'
  | 'dist' | 'moment' | 'EI' | 'kv' | 'kt' | 'none';

/** Factor from the displayed unit of this dimension to SI. */
export function dimFactor(dim: Dim, u: Units): number {
  switch (dim) {
    case 'length': return LEN[u.length];
    case 'force': return FORCE[u.force];
    case 'modulus': return MOD[u.modulus];
    case 'area': return AREA[u.area];
    case 'inertia': return INERTIA[u.inertia];
    case 'small': return LEN[u.small];
    case 'dist': return FORCE[u.force] / LEN[u.length];
    case 'moment': return FORCE[u.force] * LEN[u.length];
    case 'EI': return FORCE[u.force] * LEN[u.length] ** 2;
    case 'kv': return FORCE[u.force] / LEN[u.length];
    case 'kt': return FORCE[u.force] * LEN[u.length];
    default: return 1;
  }
}

export const prettyUnit = (s: string) =>
  s.replace('mm2', 'mm²').replace('cm2', 'cm²').replace(/^m2$/, 'm²')
    .replace('mm4', 'mm⁴').replace('cm4', 'cm⁴').replace(/^m4$/, 'm⁴');

export function dimLabel(dim: Dim, u: Units): string {
  switch (dim) {
    case 'length': return u.length;
    case 'force': return u.force;
    case 'modulus': return u.modulus;
    case 'area': return prettyUnit(u.area);
    case 'inertia': return prettyUnit(u.inertia);
    case 'small': return u.small;
    case 'dist': return `${u.force}/${u.length}`;
    case 'moment': return `${u.force}·${u.length}`;
    case 'EI': return `${u.force}·${u.length}²`;
    case 'kv': return `${u.force}/${u.length}`;
    case 'kt': return `${u.force}·${u.length}/rad`;
    default: return '';
  }
}

/** Re-express a typed value when a unit selector changes (keeps the physical quantity). */
export function convertText(text: string, dim: Dim, from: Units, to: Units): string {
  if (dim === 'none' || text.trim() === '') return text;
  const v = Number(text);
  if (!Number.isFinite(v)) return text;
  const out = (v * dimFactor(dim, from)) / dimFactor(dim, to);
  return String(Number(out.toPrecision(10)));
}

/** Small length unit expressed in model length units (for drawing). */
export const smallToLength = (u: Units) => LEN[u.small] / LEN[u.length];

export function requestUnits(u: Units) {
  return {
    units: {
      length: u.length,
      force: u.force,
      modulus: u.modulus,
      area: u.area,
      inertia: u.inertia,
      displacement: u.small,
      section: u.small,
    },
    output_units: { length: u.length, displacement: 'mm', force: u.force, stress: 'MPa' },
  };
}

/** Output displacement (mm) converted to model length units, for drawing deformed shapes. */
export const outDispToLength = (u: Units) => 1e-3 / LEN[u.length];
