import gsap from 'gsap';
import { useEffect, useRef, useState } from 'react';
import { health } from './api/client';
import type { ModuleKind } from './api/types';
import { Home } from './components/Home';
import { Workspace } from './components/Workspace';
import { prefersReducedMotion } from './lib/anim';
import { useStudio } from './store/studio';

export default function App() {
  const active = useStudio((s) => s.active);
  const setActive = useStudio((s) => s.setActive);
  const setOnline = useStudio((s) => s.setOnline);
  const [expand, setExpand] = useState<{ rect: DOMRect } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const pending = useRef<ModuleKind>('axial');

  useEffect(() => {
    let alive = true;
    const ping = async () => {
      const ok = await health();
      if (alive) setOnline(ok);
    };
    void ping();
    const id = setInterval(ping, 5000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [setOnline]);

  // card → workspace: a panel grows from the card to full screen, then fades away over the workspace
  useEffect(() => {
    const el = boxRef.current;
    if (!expand || !el) return;
    const { rect } = expand;
    const tl = gsap.timeline();
    tl.fromTo(el, { top: rect.top, left: rect.left, width: rect.width, height: rect.height, borderRadius: 16, opacity: 1 },
      { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight, borderRadius: 0, duration: 0.5, ease: 'power3.inOut' });
    tl.call(() => setActive(pending.current));
    tl.to(el, { opacity: 0, duration: 0.35, ease: 'power1.out', delay: 0.05 });
    tl.call(() => setExpand(null));
    return () => {
      tl.kill();
    };
  }, [expand, setActive]);

  const open = (k: ModuleKind, rect: DOMRect) => {
    pending.current = k;
    if (prefersReducedMotion()) {
      setActive(k);
      return;
    }
    setExpand({ rect });
  };

  return (
    <div className="h-full">
      {active ? <Workspace onHome={() => setActive(null)} /> : <Home onOpen={open} />}
      {expand && <div ref={boxRef} className="panel fixed z-[100]" style={{ top: expand.rect.top, left: expand.rect.left, width: expand.rect.width, height: expand.rect.height }} />}
    </div>
  );
}
