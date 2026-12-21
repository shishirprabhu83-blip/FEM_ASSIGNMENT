import { create } from 'zustand';

/**
 * Values animated by the solve timeline. The 3D scene reads these every
 * frame (no React re-render). DOM parts that need them use useAnimUI.
 */
export const anim = {
  /** 0..1 elements pulled apart */
  explode: 0,
  /** 0..1 node / element numbers popped in */
  labels: 1,
  /** 0..1 fraction of the deformation shown */
  deform: 1,
  /** 0..1 load arrows lifted (1 = fully up, 0 = in place) */
  loadsLift: 0,
  /** 0..1 contour sweep across the structure (x direction) */
  sweep: 1,
};

export function resetAnimFinal() {
  anim.explode = 0;
  anim.labels = 1;
  anim.deform = 1;
  anim.loadsLift = 0;
  anim.sweep = 1;
}

export function resetAnimStart() {
  anim.explode = 0;
  anim.labels = 0;
  anim.deform = 0;
  anim.loadsLift = 1;
  anim.sweep = 0;
}

interface AnimUI {
  running: boolean;
  /** 0..1 diagrams revealed left → right */
  diagram: number;
  /** 0..1 result numbers counted up */
  count: number;
  set: (p: Partial<Omit<AnimUI, 'set'>>) => void;
}

export const useAnimUI = create<AnimUI>((set) => ({
  running: false,
  diagram: 1,
  count: 1,
  set: (p) => set(p),
}));

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}
