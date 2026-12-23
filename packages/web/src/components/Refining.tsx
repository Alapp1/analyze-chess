import type { ReactNode } from 'react';

/**
 * Wraps an accuracy that comes from the quick first pass: a thin line under it fills as the full
 * analysis runs. Takes no space of its own, so rows don't move when it finishes.
 */
export function Refining({ percent, children }: { percent: number | null; children: ReactNode }) {
  if (percent === null) return <>{children}</>;
  return (
    <span className="refining" title={`Quick first pass. The full analysis is ${percent}% done and may change this slightly.`}>
      {children}
      <span className="refining-line" role="progressbar" aria-label="Refining" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
        <span style={{ width: `${percent}%` }} />
      </span>
    </span>
  );
}
