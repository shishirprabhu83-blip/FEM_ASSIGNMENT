import { create } from 'zustand';
import { OFFLINE_FIX, OfflineError, SolveError, solve as apiSolve } from '../api/client';
import type { ApiError, ModuleKind, SolveResponse } from '../api/types';
import { MODULES } from '../modules';
import { cloneModel } from '../modules/common';
import type { Errors, Model, Row } from '../modules/types';
import { convertText, type Units } from '../lib/units';

export type ResultField = string;

export interface ModuleState {
  model: Model;
  /** model exactly as it was solved (drawing and diagrams use it) */
  solvedModel: Model | null;
  result: SolveResponse | null;
  apiError: ApiError | null;
  /** backend field errors mapped onto cells */
  serverErrors: Errors;
  status: 'idle' | 'solving' | 'done' | 'error';
  /** model edited after the last solve */
  stale: boolean;
}

export interface ViewState {
  field: ResultField;
  bands: boolean;
  /** deformation scale factor; null = automatic */
  scale: number | null;
  showUndeformed: boolean;
  playing: boolean;
  showNodes: boolean;
  showElements: boolean;
  showDims: boolean;
  showLoads: boolean;
  editMode: boolean;
}

interface Studio {
  active: ModuleKind | null;
  modules: Record<ModuleKind, ModuleState>;
  online: boolean | null;
  view: ViewState;
  /** increments on every successful solve; drives the solve animation */
  solveSeq: number;
  /** skip the cinematic solve animation (AI workspace and Simulate mode) */
  quick: boolean;
  /** re-solve automatically a moment after every input change (Simulate mode) */
  live: boolean;
  setQuick: (v: boolean) => void;
  setLive: (v: boolean) => void;
  setActive: (k: ModuleKind | null) => void;
  setOnline: (v: boolean) => void;
  setView: (p: Partial<ViewState>) => void;
  updateCell: (table: string, row: number, col: string, value: string) => void;
  addRow: (table: string) => void;
  removeRow: (table: string, row: number) => void;
  setScalar: (key: string, value: string) => void;
  setUnits: (u: Partial<Units>) => void;
  setBcMethod: (m: 'elimination' | 'penalty') => void;
  loadExample: (index: number) => void;
  /** make k active with this model (AI workspace) */
  loadModel: (k: ModuleKind, model: Model) => void;
  reset: () => void;
  addTrussNode: (x: number, y: number) => string;
  addTrussMember: (a: string, b: string) => void;
  solve: () => Promise<void>;
}

const fresh = (k: ModuleKind): ModuleState => ({
  model: MODULES[k].defaultModel(),
  solvedModel: null,
  result: null,
  apiError: null,
  serverErrors: {},
  status: 'idle',
  stale: false,
});

const defaultView: ViewState = {
  field: 'total',
  bands: true,
  scale: null,
  showUndeformed: true,
  playing: false,
  showNodes: true,
  showElements: true,
  showDims: true,
  showLoads: true,
  editMode: false,
};

let inflight: AbortController | null = null;

export const useStudio = create<Studio>((set, get) => {
  /** apply a model change to the active module */
  const edit = (fn: (m: Model) => void) => {
    const k = get().active;
    if (!k) return;
    const st = get().modules[k];
    const m = cloneModel(st.model);
    fn(m);
    set({
      modules: {
        ...get().modules,
        [k]: { ...st, model: m, stale: st.result !== null, serverErrors: {}, apiError: st.apiError?.code === 'offline' ? st.apiError : null },
      },
    });
  };

  return {
    active: null,
    modules: { axial: fresh('axial'), beam: fresh('beam'), truss: fresh('truss') },
    online: null,
    view: defaultView,
    solveSeq: 0,
    quick: false,
    live: false,
    setQuick: (v) => set({ quick: v }),
    setLive: (v) => set({ live: v }),

    setActive: (k) => set({ active: k, view: { ...get().view, editMode: false, field: 'total', scale: null, playing: false } }),
    setOnline: (v) => set({ online: v }),
    setView: (p) => set({ view: { ...get().view, ...p } }),

    updateCell: (table, row, col, value) => edit((m) => {
      const rows = m.tables[table];
      if (rows?.[row]) rows[row][col] = value;
    }),
    addRow: (table) => edit((m) => {
      const spec = MODULES[get().active!].tables.find((t) => t.key === table)!;
      (m.tables[table] ??= []).push(spec.newRow(m.tables[table], m));
    }),
    removeRow: (table, row) => edit((m) => {
      m.tables[table]?.splice(row, 1);
    }),
    setScalar: (key, value) => edit((m) => {
      m.scalars[key] = value;
    }),
    setUnits: (u) => edit((m) => {
      const def = MODULES[get().active!];
      const from = m.units;
      const to = { ...from, ...u };
      for (const t of def.tables) {
        for (const c of t.cols) {
          if (!c.dim) continue;
          for (const r of m.tables[t.key] ?? []) r[c.key] = convertText(r[c.key] ?? '', c.dim, from, to);
        }
      }
      for (const s of def.scalars) if (s.dim) m.scalars[s.key] = convertText(m.scalars[s.key] ?? '', s.dim, from, to);
      m.units = to;
    }),
    setBcMethod: (b) => edit((m) => {
      m.bcMethod = b;
    }),

    loadExample: (i) => {
      const k = get().active;
      if (!k) return;
      inflight?.abort();
      set({
        modules: { ...get().modules, [k]: { ...fresh(k), model: cloneModel(MODULES[k].examples[i].model) } },
        view: { ...get().view, editMode: false, scale: null, field: 'total' },
      });
    },
    loadModel: (k, model) => {
      inflight?.abort();
      set({
        active: k,
        modules: { ...get().modules, [k]: { ...fresh(k), model: cloneModel(model) } },
        view: { ...get().view, editMode: false, scale: null, field: 'total', playing: false },
      });
    },
    reset: () => {
      const k = get().active;
      if (!k) return;
      inflight?.abort();
      set({ modules: { ...get().modules, [k]: fresh(k) }, view: { ...get().view, editMode: false, scale: null, field: 'total' } });
    },

    addTrussNode: (x, y) => {
      let id = '';
      edit((m) => {
        const rows = (m.tables.nodes ??= []);
        id = String(rows.reduce((mx, r) => Math.max(mx, Number(r.id) || 0), 0) + 1);
        const r: Row = { id, x: String(Number(x.toPrecision(8))), y: String(Number(y.toPrecision(8))) };
        rows.push(r);
      });
      return id;
    },
    addTrussMember: (a, b) => edit((m) => {
      if (a === b) return;
      const rows = (m.tables.members ??= []);
      if (rows.some((r) => (r.start === a && r.end === b) || (r.start === b && r.end === a))) return;
      const spec = MODULES.truss.tables.find((t) => t.key === 'members')!;
      const r = spec.newRow(rows, m);
      r.start = a;
      r.end = b;
      rows.push(r);
    }),

    solve: async () => {
      const k = get().active;
      if (!k) return;
      const def = MODULES[k];
      const st = get().modules[k];
      const errs = def.validate(st.model);
      if (Object.keys(errs).length) {
        set({
          modules: {
            ...get().modules,
            [k]: {
              ...st,
              status: 'error',
              apiError: {
                error: `${Object.keys(errs).length} input field${Object.keys(errs).length > 1 ? 's need' : ' needs'} attention.`,
                fix: 'Fix the fields outlined in red in the input tables.',
                code: 'client_validation',
              },
            },
          },
        });
        return;
      }
      inflight?.abort();
      const ctl = new AbortController();
      inflight = ctl;
      const model = cloneModel(st.model);
      set({ modules: { ...get().modules, [k]: { ...st, status: 'solving', apiError: null, serverErrors: {} } } });
      try {
        const result = await apiSolve(k, def.buildRequest(model), ctl.signal);
        const cur = get().modules[k];
        set({
          online: true,
          solveSeq: get().solveSeq + 1,
          view: { ...get().view, editMode: false, playing: false, scale: null,
            field: k === 'beam' && get().view.field === 'stress' ? 'bstress' : get().view.field },
          modules: {
            ...get().modules,
            [k]: { ...cur, status: 'done', result, solvedModel: model, stale: JSON.stringify(cur.model) !== JSON.stringify(model) },
          },
        });
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
        const cur = get().modules[k];
        if (e instanceof SolveError) {
          const serverErrors: Errors = {};
          for (const iss of e.body.issues ?? []) {
            const key = def.mapIssue(iss.field, model);
            if (key) serverErrors[key] = iss.message;
          }
          set({ online: true, modules: { ...get().modules, [k]: { ...cur, status: 'error', apiError: e.body, serverErrors } } });
        } else if (e instanceof OfflineError) {
          set({
            online: false,
            modules: {
              ...get().modules,
              [k]: { ...cur, status: 'error', apiError: { error: 'Backend offline: the solver could not be reached.', fix: OFFLINE_FIX, code: 'offline' } },
            },
          });
        } else {
          set({ modules: { ...get().modules, [k]: { ...cur, status: 'error', apiError: { error: (e as Error).message, fix: '', code: 'client' } } } });
        }
      } finally {
        if (inflight === ctl) inflight = null;
      }
    },
  };
});

export const useActive = () => {
  const k = useStudio((s) => s.active);
  const st = useStudio((s) => (s.active ? s.modules[s.active] : null));
  return { kind: k, st };
};
