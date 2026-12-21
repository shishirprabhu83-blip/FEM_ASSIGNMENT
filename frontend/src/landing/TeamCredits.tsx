import gsap from 'gsap';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { projectInfo } from '../config/projectInfo';
import { UniversityLogo } from '../components/Brand';
import { prefersReducedMotion } from '../lib/anim';

/**
 * "The team behind FEM Studio": a line sweeps across, names stagger in with
 * their roll numbers, a connector links them, the guide gets a distinguished
 * card, then the university and the closing title. Plays when scrolled into view.
 */
export function TeamCredits({ autoplay = false }: { autoplay?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const tl = useRef<gsap.core.Timeline | null>(null);
  const p = projectInfo;

  useLayoutEffect(() => {
    const el = root.current!;
    const q = (s: string) => el.querySelectorAll(s);
    const ctx = gsap.context(() => {
      const x = gsap.timeline({ paused: true });
      x.fromTo(q('.c-sweep'), { scaleX: 0, opacity: 1 }, { scaleX: 1, duration: 1.1, ease: 'power3.inOut', transformOrigin: 'left center' }, 0);
      x.to(q('.c-sweep'), { opacity: 0.25, duration: 0.6 }, 1.1);
      x.fromTo(q('.c-kicker'), { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.5 }, 0.6);
      x.fromTo(q('.c-title'), { opacity: 0, y: 24, letterSpacing: '0.4em' }, { opacity: 1, y: 0, letterSpacing: '0.08em', duration: 1.0, ease: 'power3.out' }, 0.8);
      x.fromTo(q('.c-link'), { scaleX: 0 }, { scaleX: 1, duration: 1.2, ease: 'power2.inOut', transformOrigin: 'left center' }, 1.5);
      x.fromTo(q('.c-member'), { opacity: 0, y: 30, filter: 'blur(6px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.7, ease: 'power3.out', stagger: 0.28 }, 1.6);
      x.fromTo(q('.c-roll'), { opacity: 0, y: -6 }, { opacity: 1, y: 0, duration: 0.4, stagger: 0.28 }, 2.0);
      x.fromTo(q('.c-dot'), { scale: 0 }, { scale: 1, duration: 0.4, ease: 'back.out(3)', stagger: 0.28 }, 1.7);
      x.fromTo(q('.c-guide'), { opacity: 0, y: 30, scale: 0.97 }, { opacity: 1, y: 0, scale: 1, duration: 0.9, ease: 'power3.out' }, 2.9);
      x.fromTo(q('.c-guide-glow'), { opacity: 0 }, { opacity: 1, duration: 1.4 }, 3.1);
      x.fromTo(q('.c-uni'), { opacity: 0, y: 20, scale: 0.94 }, { opacity: 1, y: 0, scale: 1, duration: 1.0, ease: 'power3.out' }, 3.7);
      x.fromTo(q('.c-uni span:last-child'), { letterSpacing: '0.6em' }, { letterSpacing: '0.3em', duration: 1.0, ease: 'power2.out' }, 3.8);
      x.fromTo(q('.c-close'), { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.8, ease: 'power3.out', stagger: 0.3 }, 4.3);
      tl.current = x;
    }, el);
    return () => ctx.revert();
  }, []);

  useEffect(() => {
    const el = root.current!;
    if (prefersReducedMotion()) {
      tl.current?.progress(1);
      return;
    }
    if (autoplay) {
      tl.current?.play(0);
      return;
    }
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) {
        tl.current?.play(0);
        io.disconnect();
      }
    }, { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, [autoplay]);

  return (
    <div ref={root} className="relative overflow-hidden" data-testid="team-credits">
      {/* architectural backdrop: perspective floor grid + vertical light */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-x-0 bottom-0 h-1/2 opacity-60" style={{
          backgroundImage: 'linear-gradient(var(--color-ink-700) 1px,transparent 1px),linear-gradient(90deg,var(--color-ink-700) 1px,transparent 1px)',
          backgroundSize: '64px 64px', transform: 'perspective(600px) rotateX(62deg)', transformOrigin: 'bottom', maskImage: 'linear-gradient(to top,#000,transparent)',
        }} />
        <div className="absolute left-1/2 top-0 h-full w-[60%] -translate-x-1/2 opacity-40" style={{ background: 'radial-gradient(ellipse at top, var(--color-accent-soft), transparent 65%)' }} />
      </div>
      <div className="c-sweep absolute left-0 top-10 h-px w-full bg-gradient-to-r from-transparent via-accent to-cyan" style={{ boxShadow: '0 0 12px var(--color-accent)' }} />

      <div className="relative mx-auto max-w-6xl px-6 py-24 md:px-10">
        <div className="c-kicker text-center text-[11px] tracking-[0.45em] text-cyan uppercase">Project developed by students of {p.university}</div>
        <h2 className="c-title mt-4 text-center text-[clamp(28px,4.4vw,56px)] font-semibold uppercase">The team behind {p.title}</h2>

        <div className="relative mt-16 grid grid-cols-1 gap-10 md:grid-cols-3 md:gap-6">
          <div className="c-link absolute left-[16%] right-[16%] top-[7px] hidden h-px bg-gradient-to-r from-accent via-cyan to-accent md:block" />
          {p.team.map((m, i) => (
            <div key={m.rollNo} className="relative flex flex-col items-center text-center">
              <span className="c-dot relative z-10 block h-3.5 w-3.5 rounded-full border-2 border-accent bg-ink-950" style={{ boxShadow: '0 0 14px var(--color-accent)' }} />
              <div className="c-member mt-6">
                <div className="num text-xs text-ink-400">{String(i + 1).padStart(2, '0')}</div>
                <div className="mt-2 text-[clamp(20px,2.2vw,28px)] font-semibold tracking-[0.06em] uppercase" style={{ background: 'linear-gradient(180deg,var(--color-ink-100) 30%,var(--color-ink-300))', WebkitBackgroundClip: 'text', color: 'transparent' }}>
                  {m.name}
                </div>
              </div>
              <div className="c-roll num mt-2 text-sm text-ink-300">Roll No. <span className="text-accent">{m.rollNo}</span></div>
            </div>
          ))}
        </div>

        <div className="c-guide relative mx-auto mt-20 max-w-xl">
          <div className="c-guide-glow absolute -inset-px rounded-sm bg-gradient-to-r from-accent/60 via-cyan/50 to-accent/60" />
          <div className="relative rounded-sm bg-ink-900 px-8 py-8 text-center">
            <div className="text-[11px] tracking-[0.45em] text-cyan uppercase">Project guide</div>
            <div className="mt-3 text-[clamp(22px,2.6vw,32px)] font-semibold tracking-[0.08em] uppercase">{p.guide.name}</div>
            <div className="mt-2 text-ink-200">{p.guide.designation}</div>
            <div className="text-sm text-ink-400">{p.guide.department}</div>
            <div className="text-sm text-ink-400">{p.guide.university}</div>
          </div>
        </div>

        <div className="c-uni mt-16 flex flex-col items-center gap-3 text-center">
          <UniversityLogo className="h-[clamp(52px,6vw,76px)]" />
          <span className="text-[11px] text-ink-400 uppercase">{p.department}</span>
        </div>
        <div className="mt-10 text-center text-[clamp(20px,2.6vw,34px)] font-semibold tracking-[0.12em] uppercase">
          <div className="c-close">{p.closing[0]}</div>
          <div className="c-close text-accent">{p.closing[1]}</div>
        </div>
      </div>
    </div>
  );
}
