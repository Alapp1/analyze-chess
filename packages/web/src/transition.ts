import { flushSync } from 'react-dom';

/** Runs a page change as a short crossfade, or at once where that isn't supported or motion is reduced. */
export function withTransition(update: () => void): void {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return update();
  const t = document.startViewTransition(() => flushSync(update));
  // Rejects when another change follows quickly; the update itself still happens.
  t.ready.catch(() => {});
}
