import gsap from 'gsap';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { projectInfo } from '../config/projectInfo';
import { UniversityLogo } from '../components/Brand';
import { prefersReducedMotion } from '../lib/anim';

const KEY = 'fem.introSeen';

export function introSeen(): boolean {
  try {
    return localStorage.getItem(KEY) === '1' || prefersReducedMotion();
  } catch {
    return true;
  }
}
function markSeen() {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    /* storage blocked */
  }
}

/* A Pratt truss: 7 bottom nodes, 5 top nodes. */
const B = Array.from({ length: 7 }, (_, i) => [150 + (i * 700) / 6, 360] as const);
const T = [1, 2, 3, 4, 5].map((i) => [B[i][0], 225] as const);
const NODES = [...B, ...T];
const t = (i: number) => 7 + i - 1; // index of top node T_i (i = 1..5)
const MEMBERS: [number, number][] = [
  ...[0, 1, 2, 3, 4, 5].map((i) => [i, i + 1] as [number, number]),
  [0, t(1)], [t(5), 6],
  ...[1, 2, 3, 4].map((i) => [t(i), t(i + 1)] as [number, number]),
  ...[1, 2, 3, 4, 5].map((i) => [t(i), i] as [number, number]),
  [t(1), 2], [t(2), 3], [t(4), 3], [t(5), 4],
];

export function Intro({ onDone }: { onDone: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const tl = useRef<gsap.core.Timeline | null>(null);
  const done = useRef(false);

  const finish = () => {
    if (done.current) return;
    done.current = true;
    markSeen();
    onDone();
  };
  const skip = () => {
    const el = root.current;
    tl.current?.kill();
    if (!el) return finish();
    gsap.to(el, { autoAlpha: 0, duration: 0.35, ease: 'power1.out', onComplete: finish });
  };

  useLayoutEffect(() => {
    const el = root.current!;
    const q = (s: string) => el.querySelectorAll(s);
    const ctx = gsap.context(() => {
      gsap.set(q('.i-grid'), { opacity: 0 });
      gsap.set(q('.i-mem'), { strokeDashoffset: 1, opacity: 1 });
      gsap.set(q('.i-node'), { scale: 0, transformOrigin: '50% 50%' });
      gsap.set(q('.i-sup, .i-load, .i-num'), { opacity: 0 });
      gsap.set(q('.i-stage'), { rotateX: 58, rotateZ: -8, scale: 0.9, transformPerspective: 1400 });
      gsap.set(q('.i-title-ch'), { opacity: 0, y: 30, filter: 'blur(8px)' });
      gsap.set(q('.i-fade'), { opacity: 0, y: 10 });
      gsap.set(q('.i-rule'), { scaleX: 0 });

      const x = gsap.timeline({ onComplete: finish });
      // 0–2 s: the grid surfaces out of the dark
      x.to(q('.i-grid'), { opacity: 1, duration: 1.8, ease: 'power1.inOut' }, 0.1);
      // 2–4 s: members draw in, chords first
      x.to(q('.i-mem'), { strokeDashoffset: 0, duration: 0.9, ease: 'power2.inOut', stagger: 0.06 }, 1.9);
      // 4–6 s: the model assembles in 3D: nodes, numbering, supports, loads
      x.to(q('.i-stage'), { rotateX: 14, rotateZ: 0, scale: 1, duration: 2.2, ease: 'power3.inOut' }, 3.2);
      x.to(q('.i-node'), { scale: 1, duration: 0.35, ease: 'back.out(3)', stagger: 0.04 }, 3.9);
      x.to(q('.i-num'), { opacity: 1, duration: 0.3, stagger: 0.02 }, 4.4);
      x.to(q('.i-sup'), { opacity: 1, duration: 0.4 }, 4.6);
      x.fromTo(q('.i-load'), { opacity: 0, y: -40 }, { opacity: 1, y: 0, duration: 0.6, ease: 'bounce.out', stagger: 0.1 }, 5.0);
      // 6–8 s: identity
      x.to(q('.i-stage'), { opacity: 0.22, y: -40, duration: 1.0, ease: 'power2.inOut' }, 5.9);
      x.to(q('.i-title-ch'), { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.7, ease: 'power3.out', stagger: 0.05 }, 6.0);
      x.to(q('.i-rule'), { scaleX: 1, duration: 0.8, ease: 'power3.inOut' }, 6.5);
      x.to(q('.i-fade'), { opacity: 1, y: 0, duration: 0.6, ease: 'power2.out', stagger: 0.25 }, 6.7);
      // 8–10 s: camera push through into the application
      x.to(q('.i-camera'), { scale: 1.6, opacity: 0, duration: 1.3, ease: 'power3.in' }, 9.0);
      x.to(el, { autoAlpha: 0, duration: 0.5 }, 9.9);
      tl.current = x;
    }, el);
    return () => ctx.revert();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        skip();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const title = projectInfo.title.toUpperCase();
  return (
    <div ref={root} className="fixed inset-0 z-[200] overflow-hidden bg-[#05070b] text-[#e8ecf2]" data-testid="intro" role="dialog" aria-label="Introduction">
      <div className="i-camera absolute inset-0">
        <div className="i-grid absolute inset-0" style={{
          backgroundImage: 'linear-gradient(rgba(79,140,255,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(79,140,255,.07) 1px,transparent 1px),linear-gradient(rgba(79,140,255,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(79,140,255,.035) 1px,transparent 1px)',
          backgroundSize: '120px 120px,120px 120px,24px 24px,24px 24px',
          maskImage: 'radial-gradient(ellipse at center, #000 30%, transparent 75%)',
        }} />
        <div className="absolute inset-0 flex items-center justify-center">
          <svg viewBox="0 0 1000 480" className="i-stage w-[min(1100px,92vw)] overflow-visible">
            <defs>
              <filter id="i-glow"><feGaussianBlur stdDeviation="3" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
            </defs>
            <g filter="url(#i-glow)">
              {MEMBERS.map(([a, b], k) => (
                <line key={k} className="i-mem" x1={NODES[a][0]} y1={NODES[a][1]} x2={NODES[b][0]} y2={NODES[b][1]}
                  pathLength={1} strokeDasharray={1} stroke="#4f8cff" strokeWidth={2.4} strokeLinecap="round" />
              ))}
            </g>
            {MEMBERS.map(([a, b], k) => (
              <text key={k} className="i-num" x={(NODES[a][0] + NODES[b][0]) / 2 + 6} y={(NODES[a][1] + NODES[b][1]) / 2 - 6}
                fill="#3fd5f2" fontSize={11} fontFamily="JetBrains Mono">{k + 1}</text>
            ))}
            {NODES.map(([x, y], i) => (
              <g key={i}>
                <circle className="i-node" cx={x} cy={y} r={6} fill="#e8ecf2" stroke="#4f8cff" strokeWidth={2} />
                <text className="i-num" x={x - 4} y={y + (i < 7 ? 26 : -14)} fill="#97a2b4" fontSize={11} fontFamily="JetBrains Mono">{i + 1}</text>
              </g>
            ))}
            <g className="i-sup" fill="none" stroke="#c3cbd8" strokeWidth={2}>
              <path d="M150 366 L134 392 L166 392 Z" /><path d="M126 400 L174 400" />
              {[130, 142, 154, 166].map((x) => <path key={x} d={`M${x} 400 l-8 9`} />)}
              <path d="M850 366 L834 388 L866 388 Z" /><circle cx={840} cy={394} r={4} /><circle cx={860} cy={394} r={4} /><path d="M826 400 L874 400" />
            </g>
            {[2, 3, 4].map((i) => (
              <g key={i} className="i-load">
                <line x1={T[i - 1][0]} y1={140} x2={T[i - 1][0]} y2={210} stroke="#3fd5f2" strokeWidth={3} />
                <path d={`M${T[i - 1][0] - 7} 204 L${T[i - 1][0]} 218 L${T[i - 1][0] + 7} 204 Z`} fill="#3fd5f2" />
                <text x={T[i - 1][0] + 8} y={150} fill="#3fd5f2" fontSize={13} fontFamily="JetBrains Mono">P{i - 1}</text>
              </g>
            ))}
          </svg>
        </div>

        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <h1 className="flex text-[clamp(44px,8vw,112px)] font-semibold tracking-[0.12em]" aria-label={title}>
            {title.split('').map((c, i) => (
              <span key={i} className="i-title-ch inline-block" style={{ background: 'linear-gradient(180deg,#fff 20%,#8fa6c9 100%)', WebkitBackgroundClip: 'text', color: 'transparent' }}>
                {c === ' ' ? '\u00A0' : c}
              </span>
            ))}
          </h1>
          <div className="i-rule mt-3 h-px w-[min(520px,70vw)] origin-center bg-gradient-to-r from-transparent via-[#4f8cff] to-transparent" />
          <div className="i-fade mt-4 text-[13px] tracking-[0.5em] text-[#97a2b4] uppercase">{projectInfo.subtitle}</div>
          <div className="i-fade mt-10 text-[11px] tracking-[0.4em] text-[#6a7589] uppercase">A project by</div>
          <div className="i-fade mt-4"><UniversityLogo className="h-[clamp(44px,6vw,64px)]" /></div>
          <div className="i-fade mt-8 text-[15px] italic text-[#3fd5f2]">“{projectInfo.tagline}”</div>
        </div>
      </div>

      <button onClick={skip} className="absolute right-6 bottom-6 rounded-full border border-white/15 px-4 py-1.5 text-xs tracking-[0.2em] text-white/70 uppercase transition hover:border-[#4f8cff] hover:text-white" data-testid="skip-intro">
        Skip intro ⏭
      </button>
    </div>
  );
}
