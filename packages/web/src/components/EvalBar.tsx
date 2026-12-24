import type { Color } from '@app/core';
import type { CSSProperties } from 'react';

/**
 * Beside the board, White's share from the bottom (or top when Black is at the bottom). On phones it
 * lies above the board, and the side at the bottom of the board is on the left.
 * `text` is the short label on the bar; `title` the full eval shown on hover.
 */
export function EvalBar({ win, text, title, orientation }: { win: number | null; text: string; title?: string; orientation: Color }) {
  const white = win ?? 50;
  const whiteAhead = white >= 50;
  return (
    <div className={`eval-bar ${orientation === 'black' ? 'flipped' : ''}`} title={title ?? text}>
      <div className="eval-white" style={{ '--white': `${white}%` } as CSSProperties} />
      <span className={`eval-text ${whiteAhead ? 'on-white' : 'on-black'}`}>{win === null ? '' : text}</span>
    </div>
  );
}
