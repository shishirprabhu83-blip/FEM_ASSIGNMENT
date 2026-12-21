/** Saved simulation projects and calculation history, kept in this browser's localStorage. */
import { validateProblem, type Problem } from './problem';

export interface HistoryEntry {
  at: number;
  label: string;
  /** a few headline results, as text */
  lines: string[];
}

export interface Project {
  id: string;
  name: string;
  text: string;
  problem: Problem;
  created: number;
  updated: number;
  history: HistoryEntry[];
}

const KEY = 'fem.sim.projects';

function read(): Project[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    // keep only entries whose problem is still valid
    return raw.filter((p): p is Project => !!p && typeof p === 'object' && typeof (p as Project).id === 'string' && validateProblem((p as Project).problem).length === 0);
  } catch {
    return [];
  }
}
function write(list: Project[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, 50)));
  } catch {
    /* storage full or disabled: projects stay in memory for this session */
  }
}

export const listProjects = (): Project[] => read().sort((a, b) => b.updated - a.updated);

export function saveProject(p: Omit<Project, 'created' | 'updated'> & { created?: number }): Project {
  const list = read();
  const now = Date.now();
  const i = list.findIndex((x) => x.id === p.id);
  const next: Project = { ...p, created: i >= 0 ? list[i].created : p.created ?? now, updated: now };
  if (i >= 0) list[i] = next;
  else list.unshift(next);
  write(list);
  return next;
}

export function renameProject(id: string, name: string) {
  const list = read();
  const p = list.find((x) => x.id === id);
  if (p) {
    p.name = name.trim() || p.name;
    p.updated = Date.now();
    write(list);
  }
}

export function deleteProject(id: string) {
  write(read().filter((x) => x.id !== id));
}

export const newId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
