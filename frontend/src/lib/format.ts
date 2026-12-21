/** Compact engineering number formatting with significant figures. */
export function fmt(v: number | null | undefined, sig = 4): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e-3 && a < 1e6) {
    const s = v.toPrecision(sig);
    return s.includes('e') ? String(Number(s)) : String(Number(s));
  }
  const [m, e] = v.toExponential(sig - 1).split('e');
  return `${String(Number(m))}e${Number(e)}`;
}

/** Value with sign and unit, for result read-outs. */
export const fmtU = (v: number | null | undefined, unit: string, sig = 4) =>
  `${fmt(v, sig)}${unit && unit !== '-' ? ` ${unit}` : ''}`;

export function parseNum(s: string | undefined): number | null {
  if (s === undefined) return null;
  const t = s.trim();
  if (t === '') return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}
