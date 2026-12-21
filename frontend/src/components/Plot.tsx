import Plotly from 'plotly.js-dist-min';
import { useEffect, useRef } from 'react';
import { themed, useTheme } from '../lib/theme';

export type Fig = { data: Record<string, unknown>[]; layout: Record<string, unknown> };

const CONFIG = { displaylogo: false, responsive: true, modeBarButtonsToRemove: ['lasso2d', 'select2d', 'autoScale2d'] };

/** Minimal Plotly wrapper: Plotly.react on change, resize with the container. */
export function Plot({ fig, className, testId }: { fig: Fig; className?: string; testId?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const theme = useTheme((s) => s.theme);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const f = themed(fig, theme);
    void Plotly.react(el, f.data as never, f.layout as never, CONFIG as never);
  }, [fig, theme]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (el.offsetParent !== null) void Plotly.Plots.resize(el);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      Plotly.purge(el);
    };
  }, []);
  return <div ref={ref} className={className} data-testid={testId} />;
}

export async function figToPng(fig: Fig, width: number, height: number): Promise<string> {
  return Plotly.toImage({ data: fig.data, layout: { ...fig.layout, width, height } } as never, { format: 'png', width, height, scale: 2 });
}
