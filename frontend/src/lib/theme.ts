import { create } from 'zustand';
import { applySceneTheme } from '../viewport/Symbols';

export type Theme = 'dark' | 'light';

const KEY = 'fem.theme';

function initial(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    if (t === 'dark' || t === 'light') return t;
  } catch {
    /* storage blocked */
  }
  return 'dark';
}

function apply(t: Theme, animate: boolean) {
  const root = document.documentElement;
  if (animate) {
    root.classList.add('theme-anim');
    window.setTimeout(() => root.classList.remove('theme-anim'), 450);
  }
  root.dataset.theme = t;
  root.style.colorScheme = t;
  applySceneTheme(t);
}

interface ThemeStore {
  theme: Theme;
  setTheme: (t: Theme) => void;
  toggle: () => void;
}

export const useTheme = create<ThemeStore>((set, get) => {
  const t = initial();
  apply(t, false);
  return {
    theme: t,
    setTheme: (theme) => {
      apply(theme, true);
      try {
        localStorage.setItem(KEY, theme);
      } catch {
        /* storage blocked */
      }
      set({ theme });
    },
    toggle: () => get().setTheme(get().theme === 'dark' ? 'light' : 'dark'),
  };
});

/** Plotly figures are styled for the dark theme; this maps their colours for the light one. */
const LIGHT_MAP: Record<string, string> = {
  '#111418': '#ffffff',
  '#262b32': '#e3e7ee',
  '#c4cad2': '#2a3446',
  '#1c2025': '#ffffff',
  '#4a525d': '#c3cad6',
  '#e6e9ed': '#16213a',
  '#98a1ad': '#5b6678',
  '#6b7480': '#8792a3',
  '#b9c1cc': '#5b6678',
  '#0d0f12cc': '#ffffffdd',
  '#4f8cff': '#2456d6',
};

export function themed<T>(v: T, theme: Theme): T {
  if (theme === 'dark') return v;
  const walk = (x: unknown): unknown => {
    if (typeof x === 'string') return LIGHT_MAP[x.toLowerCase()] ?? x;
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object') {
      const o: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(x)) o[k] = walk(val);
      return o;
    }
    return x;
  };
  return walk(v) as T;
}
