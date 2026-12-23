import type { ReactNode } from 'react';
import type { Label } from '@app/core';
import { LABEL_META } from '../viewmodel.ts';

/** Our own drawings of common symbols. Don't trace another site's artwork (PLAN.md, "Publishing"). */
const DRAWINGS: Partial<Record<Label, ReactNode>> = {
  // Thumbs-up
  excellent: (
    <g fill="currentColor" stroke="none">
      <rect x="2.5" y="10" width="4" height="10.5" rx="1" />
      <path d="M8.5 10.2 12.1 3.4c.35-.66 1.17-.9 1.8-.5 1 .6 1.45 1.8 1.1 2.9L14.2 9h4.9c1.3 0 2.25 1.24 1.9 2.5l-2 7.3c-.27 1-1.17 1.7-2.2 1.7H8.5z" />
    </g>
  ),
  // Open book
  book: (
    <g fill="currentColor" stroke="none">
      <path d="M11.3 6.6C9.4 5.2 6.4 4.6 2.5 5v13.6c3.7-.4 6.6.2 8.8 1.6z" />
      <path d="M12.7 6.6c1.9-1.4 4.9-2 8.8-1.6v13.6c-3.7-.4-6.6.2-8.8 1.6z" />
    </g>
  ),
  // Cross
  miss: <path d="M6.500 6.500l11 11M17.500 6.500l-11 11" strokeWidth={3.6} />,
};

/** The symbol for a move label: its text symbol (!!, !, ★, ✓, ?!, ?, ??), or a drawing. */
export function LabelGlyph({ label }: { label: Label }) {
  const drawing = DRAWINGS[label];
  if (!drawing) return <>{LABEL_META[label].glyph}</>;
  return (
    <svg className="glyph-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      {drawing}
    </svg>
  );
}
