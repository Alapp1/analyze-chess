import type { Color } from '@app/core';

/** "♔ White" / "♚ Black": which side a player had, spelled out. */
export function ColorTag({ color, short }: { color: Color; short?: boolean }) {
  return (
    <span className={`color-tag ${color}`} title={color === 'white' ? 'White' : 'Black'}>
      <span className="color-swatch" />
      {!short && (color === 'white' ? 'White' : 'Black')}
    </span>
  );
}
