import { Chessground } from 'chessground';
import type { Key } from 'chessground/types';
import { useEffect, useRef } from 'react';
import type { Color } from '@app/core';

/** A small static board. */
export function MiniBoard({ fen, orientation, lastMove }: { fen: string; orientation: Color; lastMove?: [string, string] }) {
  const el = useRef<HTMLDivElement>(null);
  const [from, to] = lastMove ?? [];
  useEffect(() => {
    const cg = Chessground(el.current!, {
      fen,
      orientation,
      lastMove: from && to ? ([from, to] as Key[]) : undefined,
      viewOnly: true,
      coordinates: false,
      drawable: { enabled: false },
    });
    return () => cg.destroy();
  }, [fen, orientation, from, to]);
  return <div ref={el} className="mini-board" />;
}
