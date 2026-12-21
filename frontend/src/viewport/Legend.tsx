import { BANDS, bandEdges, hsvToRgb, rainbow, rgbCss } from '../lib/colormap';
import { fmt } from '../lib/format';

/** Vertical ANSYS-style legend: maximum (red) at the top, minimum (blue) at the bottom. */
export function Legend({ min, max, unit, bands }: { min: number; max: number; unit: string; bands: boolean }) {
  const flat = !(Math.abs(max - min) > 1e-12 * Math.max(Math.abs(max), Math.abs(min), 1e-300));
  const edges = flat ? [min] : bandEdges(min, max, BANDS).reverse();
  const H = 9 * 26;
  const gradient = `linear-gradient(to bottom, ${Array.from({ length: 13 }, (_, i) => rgbCss(hsvToRgb(240 * (1 - (12 - i) / 12)))).join(', ')})`;
  return (
    <div className="pointer-events-none select-none rounded-md bg-ink-950/75 px-3 py-2 text-ink-100 shadow-lg backdrop-blur" data-testid="legend">
      <div className="mb-1 text-xs font-semibold text-ink-200">{unit === '-' ? 'Value (–)' : unit}</div>
      {flat ? (
        <div className="flex items-center gap-2">
          <div className="h-5 w-5 rounded-sm" style={{ background: rgbCss(rainbow(0.5, BANDS)) }} />
          <span className="num text-xs">{fmt(min, 5)} (uniform)</span>
        </div>
      ) : (
        <div className="flex gap-2" style={{ height: H + 2 }}>
          <div className="flex w-5 flex-col overflow-hidden rounded-sm border border-ink-600" style={bands ? undefined : { background: gradient }}>
            {bands && Array.from({ length: BANDS }, (_, i) => (
              <div key={i} className="flex-1" style={{ background: rgbCss(rainbow((BANDS - 1 - i + 0.5) / BANDS, BANDS)) }} />
            ))}
          </div>
          <div className="relative w-[84px]">
            {edges.map((v, i) => (
              <div key={i} className="num absolute -translate-y-1/2 text-[11px] leading-none" style={{ top: (i * H) / BANDS + 1 }} data-testid="legend-value">
                {fmt(v, 4)}
                {i === 0 && <span className="ml-1 rounded bg-[#ff3b30] px-1 text-[9px] font-bold text-black">Max</span>}
                {i === edges.length - 1 && <span className="ml-1 rounded bg-[#2f6bff] px-1 text-[9px] font-bold text-white">Min</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
