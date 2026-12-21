import gsap from 'gsap';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { health } from './api/client';
import type { ModuleKind } from './api/types';
import { CreditsFooter, ThemeToggle, UniversityLogo, Wordmark } from './components/Brand';
import { Workspace } from './components/Workspace';
import { Intro, introSeen } from './landing/Intro';
import { Landing } from './landing/Landing';
import { TeamCredits } from './landing/TeamCredits';
import { prefersReducedMotion } from './lib/anim';
import { useTheme } from './lib/theme';
import { MODULE_ORDER } from './modules';
import { useStudio } from './store/studio';

const SimWorkspace = lazy(() => import('./sim/SimWorkspace'));

/* Hash routes (GitHub Pages serves one file): #/ landing · #/team · #/sim (AI simulation) · #/axial | #/beam | #/truss */
type Route = { page: 'home' } | { page: 'team' } | { page: 'sim' } | { page: 'module'; kind: ModuleKind };

function parse(hash: string): Route {
  const h = hash.replace(/^#\/?/, '');
  if (h === 'team') return { page: 'team' };
  if (h === 'sim') return { page: 'sim' };
  if ((MODULE_ORDER as string[]).includes(h)) return { page: 'module', kind: h as ModuleKind };
  return { page: 'home' };
}
const navigate = (path: string) => {
  window.location.hash = path;
};

function TeamPage() {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  return (
    <div className="flex min-h-full flex-col bg-ink-950" data-testid="team-page">
      <header className="flex h-16 items-center gap-4 border-b border-ink-700 px-6">
        <a href="#/" aria-label="Home"><Wordmark /></a>
        <div className="flex-1" />
        <span className="hidden sm:inline-flex"><UniversityLogo className="h-7" /></span>
        <a href="#/" className="btn btn-sm">← Home</a>
        <ThemeToggle small />
      </header>
      <main className="flex-1"><TeamCredits autoplay /></main>
      <CreditsFooter />
    </div>
  );
}

export default function App() {
  useTheme(); // applies the saved theme before first paint of the routes
  const active = useStudio((s) => s.active);
  const setActive = useStudio((s) => s.setActive);
  const setOnline = useStudio((s) => s.setOnline);
  const [route, setRoute] = useState<Route>(() => parse(window.location.hash));
  const [intro, setIntro] = useState(() => parse(window.location.hash).page === 'home' && !introSeen());
  const [expand, setExpand] = useState<{ rect: DOMRect; kind: ModuleKind } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const on = () => setRoute(parse(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // keep the store's active module in step with the route
  useEffect(() => {
    // the AI workspace chooses its own module
    if (route.page !== 'sim') setActive(route.page === 'module' ? route.kind : null);
    if (route.page !== 'module') document.body.style.cursor = '';
  }, [route, setActive]);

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

  // global shortcut: Shift+T toggles the theme
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.shiftKey && e.key.toLowerCase() === 't' && !e.ctrlKey && !e.metaKey) useTheme.getState().toggle();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  // module row → workspace: a panel grows from the row to full screen, then fades over the workspace
  useEffect(() => {
    const el = boxRef.current;
    if (!expand || !el) return;
    const { rect, kind } = expand;
    const tl = gsap.timeline();
    tl.fromTo(el, { top: rect.top, left: rect.left, width: rect.width, height: rect.height, opacity: 1 },
      { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight, duration: 0.55, ease: 'power3.inOut' });
    tl.call(() => navigate(`/${kind}`));
    tl.to(el, { opacity: 0, duration: 0.4, ease: 'power1.out', delay: 0.08 });
    tl.call(() => setExpand(null));
    return () => {
      tl.kill();
    };
  }, [expand]);

  const open = (k: ModuleKind, rect: DOMRect) => {
    if (prefersReducedMotion()) return navigate(`/${k}`);
    setExpand({ rect, kind: k });
  };

  return (
    <div className="h-full">
      {route.page === 'module' ? (
        active === route.kind ? <Workspace onHome={() => navigate('/')} /> : null
      ) : route.page === 'sim' ? (
        <Suspense fallback={<div className="flex h-full items-center justify-center text-ink-400">Loading the simulation workspace…</div>}>
          <SimWorkspace />
        </Suspense>
      ) : route.page === 'team' ? (
        <TeamPage />
      ) : (
        <Landing onOpen={open} onReplayIntro={() => { window.scrollTo(0, 0); setIntro(true); }} />
      )}
      {expand && (
        <div ref={boxRef} className="fixed z-[100] border border-accent/40 bg-ink-950" style={{ top: expand.rect.top, left: expand.rect.left, width: expand.rect.width, height: expand.rect.height }}>
          <div className="bg-grid h-full w-full" />
        </div>
      )}
      {intro && <Intro onDone={() => setIntro(false)} />}
    </div>
  );
}
