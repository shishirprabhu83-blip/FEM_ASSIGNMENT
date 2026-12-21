/** Opens the AI simulation workspace in a new tab; falls back to this tab if pop-ups are blocked. */
export function openSimulation(): void {
  const url = `${window.location.origin}${window.location.pathname}${window.location.search}#/sim`;
  const w = window.open(url, '_blank');
  if (w) {
    try {
      w.opener = null;
    } catch {
      /* some browsers make opener read-only */
    }
  } else window.location.hash = '/sim';
}
