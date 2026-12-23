// Coming back to a page that has been in the background: its data may have changed on another
// device, so what's on screen is loaded again.
import { useEffect, useRef } from 'react';

type Listener = () => void;
const preparing = new Set<() => Promise<unknown>>();
const listeners = new Set<Listener>();

/** Clicking between windows shouldn't reload things every time. */
const MIN_GAP_MS = 10_000;
/** Longest the pages wait for the preparations. */
const PREPARE_MS = 5_000;
let last = Date.now();

/** Something to finish first, such as syncing, before pages load their data again. Returns its removal. */
export function beforeRefresh(fn: () => Promise<unknown>): () => void {
  preparing.add(fn);
  return () => void preparing.delete(fn);
}

/** Has every page on screen load its data again. */
export async function refreshPages(): Promise<void> {
  last = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.allSettled([...preparing].map((fn) => fn())), new Promise((r) => (timer = setTimeout(r, PREPARE_MS)))]);
  clearTimeout(timer);
  listeners.forEach((l) => l());
}

if (typeof document !== 'undefined') {
  const returned = () => {
    if (!document.hidden && Date.now() - last >= MIN_GAP_MS) void refreshPages();
  };
  document.addEventListener('visibilitychange', returned);
  window.addEventListener('focus', returned);
}

/** Runs `fn` when the player comes back to the page. It should update quietly, without a loading state. */
export function useOnReturn(fn: Listener): void {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    const listener = () => latest.current();
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, []);
}
