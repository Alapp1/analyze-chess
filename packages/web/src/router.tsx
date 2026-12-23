import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { withTransition } from './transition.ts';

export function navigate(path: string): void {
  if (path === location.pathname) return;
  history.pushState(null, '', path);
  withTransition(() => {
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.scrollTo(0, 0);
  });
}

export function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const onPop = () => setPath(location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  return path;
}

export function Link({ to, children, className, title, ariaLabel }: { to: string; children: ReactNode; className?: string; title?: string; ariaLabel?: string }) {
  const onClick = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigate(to);
  };
  return (
    <a href={to} onClick={onClick} className={className} title={title} aria-label={ariaLabel}>
      {children}
    </a>
  );
}
