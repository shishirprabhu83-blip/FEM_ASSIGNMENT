export function StatusPill({ online }: { online: boolean | null }) {
  const label = online === null ? 'Checking backend…' : online ? 'Backend online' : 'Backend offline';
  const color = online === null ? 'bg-ink-400' : online ? 'bg-ok' : 'bg-danger';
  return (
    <span className="flex items-center gap-2 rounded-full border border-ink-700 px-3 py-1 text-xs text-ink-300" data-testid="status" title={online === false ? 'Start the API: cd fem_studio && .venv\\Scripts\\python -m uvicorn app.main:app --port 8000' : undefined}>
      <span className={`h-2 w-2 rounded-full ${color} ${online ? 'shadow-[0_0_8px_#5fd39a]' : ''}`} />
      {label}
    </span>
  );
}
