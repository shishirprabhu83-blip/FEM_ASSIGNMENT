import { projectInfo } from '../config/projectInfo';
import { useTheme } from '../lib/theme';

/** The FEM Studio mark: a pinned truss triangle with an inner member. */
export function Logo({ className = 'h-8 w-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <path d="M4 26 16 6l12 20z" fill="none" className="stroke-accent" strokeWidth={2.2} strokeLinejoin="round" />
      <path d="M10 26 16 16l6 10" fill="none" className="stroke-cyan" strokeWidth={1.6} strokeLinejoin="round" />
      <circle cx={16} cy={6} r={2} className="fill-ink-100" />
      <circle cx={4} cy={26} r={2} className="fill-ink-100" />
      <circle cx={28} cy={26} r={2} className="fill-ink-100" />
    </svg>
  );
}

export function Wordmark({ sub = true }: { sub?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <Logo />
      <div className="leading-tight">
        <div className="text-[15px] font-semibold tracking-[0.18em] uppercase">{projectInfo.title}</div>
        {sub && <div className="text-[10.5px] tracking-[0.22em] text-ink-400 uppercase">{projectInfo.subtitle}</div>}
      </div>
    </div>
  );
}

export function ThemeToggle({ small }: { small?: boolean }) {
  const theme = useTheme((s) => s.theme);
  const toggle = useTheme((s) => s.toggle);
  const dark = theme === 'dark';
  return (
    <button
      className={`btn ${small ? 'btn-sm' : ''} gap-2`}
      onClick={toggle}
      aria-label={`Switch to ${dark ? 'light' : 'dark'} theme`}
      title={`Switch to ${dark ? 'light' : 'dark'} theme (Shift+T)`}
      data-testid="theme-toggle"
    >
      <span className="relative block h-4 w-4">
        {/* sun / moon morph */}
        <svg viewBox="0 0 16 16" className="absolute inset-0 h-4 w-4 transition-transform duration-500" style={{ transform: `rotate(${dark ? 0 : 180}deg)` }}>
          <circle cx={8} cy={8} r={dark ? 5 : 3.4} fill="currentColor" style={{ transition: 'r 0.4s' }} />
          <circle cx={dark ? 11 : 20} cy={dark ? 5.5 : -4} r={4.2} className="fill-ink-800" style={{ transition: 'cx 0.4s, cy 0.4s' }} />
          {!dark && [0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
            <line key={a} x1={8} y1={1} x2={8} y2={2.6} stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" transform={`rotate(${a} 8 8)`} />
          ))}
        </svg>
      </span>
      {!small && <span className="text-xs">{dark ? 'Dark' : 'Light'}</span>}
    </button>
  );
}

/**
 * The university logo, shown unaltered. Its artwork has a white background, so it always
 * sits on a white plate: invisible on the light theme, a clean badge on the dark one.
 */
export function UniversityLogo({ className = 'h-12', plate = true }: { className?: string; plate?: boolean }) {
  return (
    <span className={`inline-flex items-center ${plate ? 'rounded-sm bg-white px-3 py-2 shadow-[0_1px_0_rgba(255,255,255,.06),0_8px_30px_-12px_rgba(0,0,0,.6)] ring-1 ring-ink-700' : ''}`}>
      <img src={projectInfo.universityLogo} alt={projectInfo.university} className={`${className} w-auto select-none`} draggable={false} />
    </span>
  );
}

/** One-line credits strip used at the bottom of every screen. */
export function CreditsFooter({ compact }: { compact?: boolean }) {
  const p = projectInfo;
  return (
    <footer className={`flex items-center justify-between gap-x-6 gap-y-1 border-t border-ink-700 bg-ink-900 px-4 text-ink-400 ${compact ? 'h-7 text-[11px]' : 'py-5 text-xs'}`} data-testid="credits-footer">
      <span className="flex min-w-0 items-center gap-3">
        {!compact && <UniversityLogo className="h-7" />}
        <span className="truncate"><span className="text-ink-200">{p.title}</span> · a project by students of <span className="text-ink-200">{p.university}</span></span>
      </span>
      <span className={`truncate ${compact ? 'hidden lg:inline' : ''}`}>
        {p.team.map((m, i) => (
          <span key={m.rollNo}>{i > 0 && ' · '}{m.name} <span className="num text-ink-500">({m.rollNo})</span></span>
        ))}
        <span className="text-ink-500"> · Guide: </span>{p.guide.name}
      </span>
    </footer>
  );
}
