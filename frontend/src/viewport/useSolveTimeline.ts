import gsap from 'gsap';
import { useEffect, useRef, type RefObject } from 'react';
import { anim, prefersReducedMotion, resetAnimFinal, resetAnimStart, useAnimUI } from '../lib/anim';

/**
 * The ~6 s solve animation:
 *   0.0  elements split apart, node and element numbers pop in
 *   1.0  element matrices fly into the global [K]
 *   2.4  restrained rows and columns fade out
 *   3.2  load arrows drop, the structure deforms
 *   4.5  the contour sweeps across the structure
 *   5.2  diagrams draw left → right while result numbers count up
 */
export function useSolveTimeline(seq: number, active: boolean, overlay: RefObject<HTMLDivElement | null>, quick = false) {
  const tlRef = useRef<gsap.core.Timeline | null>(null);
  const lastSeq = useRef(seq);

  useEffect(() => {
    if (!active || quick) {
      if (active) lastSeq.current = seq;
      tlRef.current?.kill();
      resetAnimFinal();
      useAnimUI.setState({ running: false, diagram: 1, count: 1 });
      if (overlay.current) gsap.set(overlay.current, { autoAlpha: 0 });
      return;
    }
    if (seq === lastSeq.current) return;
    lastSeq.current = seq;
    tlRef.current?.kill();
    resetAnimStart();
    useAnimUI.setState({ running: true, diagram: 0, count: 0 });

    const root = overlay.current;
    const q = (k: string) => (root ? Array.from(root.querySelectorAll<HTMLElement>(`[data-k="${k}"]`)) : []);
    const fly = q('fly');
    const gcells = q('gcell');
    const strikes = q('strike');
    const titleBc = q('title-bc');
    const ui = { diagram: 0, count: 0 };

    const tl = gsap.timeline({
      onStart: () => useAnimUI.setState({ running: true }),
      onComplete: () => useAnimUI.setState({ running: false }),
    });
    tl.call(() => {
      resetAnimStart();
      useAnimUI.setState({ running: true, diagram: 0, count: 0 });
    }, [], 0);
    if (root) {
      tl.set(fly, { x: 0, y: 0, opacity: 1 }, 0);
      tl.set(gcells, { opacity: 0.07 }, 0);
      tl.set(strikes, { opacity: 0 }, 0);
      tl.set(titleBc, { opacity: 0 }, 0);
    }

    // 1. split + numbers
    tl.to(anim, { explode: 1, duration: 0.45, ease: 'power2.out' }, 0.05);
    tl.to(anim, { labels: 1, duration: 0.55, ease: 'back.out(2.2)' }, 0.2);
    tl.to(anim, { explode: 0, duration: 0.4, ease: 'power2.inOut' }, 0.62);

    // 2. assembly
    if (root) {
      tl.to(root, { autoAlpha: 1, duration: 0.25 }, 1.0);
      const nEl = Math.max(1, ...fly.map((f) => Number(f.dataset.e) + 1));
      const step = Math.min(0.14, 0.85 / nEl);
      for (let e = 0; e < nEl; e++) {
        const cells = fly.filter((f) => Number(f.dataset.e) === e);
        const t = 1.15 + e * step;
        tl.to(cells, {
          x: (_i: number, el: HTMLElement) => Number(el.dataset.dx),
          y: (_i: number, el: HTMLElement) => Number(el.dataset.dy),
          duration: 0.42,
          ease: 'power2.inOut',
        }, t);
        const targets = new Set(cells.map((c) => `${c.dataset.r},${c.dataset.c}`));
        const hit = gcells.filter((g) => targets.has(`${g.dataset.r},${g.dataset.c}`));
        tl.to(cells, { opacity: 0, duration: 0.12 }, t + 0.42);
        tl.to(hit, { opacity: '+=0.22', duration: 0.12 }, t + 0.42);
      }
      // 3. boundary conditions
      tl.to(titleBc, { opacity: 1, duration: 0.25 }, 2.4);
      tl.to(strikes, { opacity: 1, duration: 0.35, stagger: 0.03 }, 2.45);
      tl.to(root, { autoAlpha: 0, duration: 0.3 }, 3.05);
    }

    // 4. loads drop, deformation grows
    tl.to(anim, { loadsLift: 0, duration: 0.6, ease: 'bounce.out' }, 3.2);
    tl.to(anim, { deform: 1, duration: 1.1, ease: 'power2.inOut' }, 3.45);

    // 5. contour sweep
    tl.to(anim, { sweep: 1, duration: 0.75, ease: 'none' }, 4.5);

    // 6. diagrams + count-up
    tl.to(ui, {
      diagram: 1, count: 1, duration: 0.85, ease: 'power1.out',
      onUpdate: () => useAnimUI.setState({ diagram: ui.diagram, count: ui.count }),
    }, 5.2);
    tl.call(() => {
      resetAnimFinal();
      useAnimUI.setState({ diagram: 1, count: 1 });
    }, [], 6.1);

    tlRef.current = tl;
    if (prefersReducedMotion()) tl.progress(1);
  }, [seq, active, overlay, quick]);

  useEffect(() => () => {
    tlRef.current?.kill();
    resetAnimFinal();
    useAnimUI.setState({ running: false, diagram: 1, count: 1 });
  }, []);

  const skip = () => {
    const tl = tlRef.current;
    if (tl) tl.progress(1);
    resetAnimFinal();
    if (overlay.current) gsap.set(overlay.current, { autoAlpha: 0 });
    useAnimUI.setState({ running: false, diagram: 1, count: 1 });
  };
  const replay = () => {
    const tl = tlRef.current;
    if (!tl) return;
    if (prefersReducedMotion()) {
      tl.progress(1);
      return;
    }
    tl.restart();
  };
  return { skip, replay, hasTimeline: () => tlRef.current !== null };
}
