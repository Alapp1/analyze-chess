import { isCheck, isPromotion, legalDests, turnOf, type Color, type Label } from '@app/core';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { useEffect, useMemo, useRef } from 'react';
import { LABEL_META } from '../viewmodel.ts';
import { LabelGlyph } from './LabelGlyph.tsx';

export interface Arrow {
  from: string;
  to: string;
  brush: 'green' | 'blue' | 'red' | 'yellow';
}

interface Props {
  fen: string;
  orientation: Color;
  lastMove?: [string, string];
  /** Label badge drawn on the destination square of the last move. */
  label?: Label;
  arrows?: Arrow[];
  /** Called with a UCI move when the user moves a piece (promotions become queens). */
  onMove?: (uci: string) => void;
}

/** Position of a square as percentages of the board, for overlays. */
function squarePercent(square: string, orientation: Color): { left: number; top: number } {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const col = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 7 - rank : rank;
  return { left: col * 12.5, top: row * 12.5 };
}

export function Board({ fen, orientation, lastMove, label, arrows = [], onMove }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const cg = useRef<Api | null>(null);
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const fenRef = useRef(fen);
  fenRef.current = fen;

  useEffect(() => {
    cg.current = Chessground(el.current!, {
      coordinates: true,
      animation: { enabled: true, duration: 150 },
      highlight: { lastMove: true, check: true },
      drawable: { enabled: true, visible: true },
      movable: {
        free: false,
        showDests: true,
        events: {
          after: (orig, dest) => {
            const promo = isPromotion(fenRef.current, orig, dest) ? 'q' : '';
            onMoveRef.current?.(`${orig}${dest}${promo}`);
          },
        },
      },
    });
    return () => cg.current?.destroy();
  }, []);

  const dests = useMemo(() => (onMove ? (legalDests(fen) as Map<Key, Key[]>) : new Map()), [fen, !!onMove]);
  const turn = turnOf(fen);
  const arrowKey = arrows.map((a) => a.from + a.to + a.brush).join(',');

  useEffect(() => {
    cg.current?.set({
      fen,
      orientation,
      turnColor: turn,
      lastMove: lastMove as Key[] | undefined,
      check: isCheck(fen),
      movable: { color: onMove ? turn : undefined, dests },
    });
  }, [fen, orientation, lastMove?.[0], lastMove?.[1], dests, turn, !!onMove]);

  useEffect(() => {
    const shapes: DrawShape[] = arrows.map((a) => ({ orig: a.from as Key, dest: a.to as Key, brush: a.brush }));
    cg.current?.setAutoShapes(shapes);
  }, [arrowKey]);

  const badge = label && lastMove ? { ...squarePercent(lastMove[1], orientation), meta: LABEL_META[label] } : null;

  return (
    <div className="board-wrap">
      <div ref={el} className="board" />
      {badge && (
        <div
          className="board-badge"
          style={{ left: `calc(${badge.left + 12.5}% - 24px)`, top: `calc(${badge.top}% - 14px)`, background: badge.meta.color }}
          title={badge.meta.text}
        >
          <LabelGlyph label={label!} />
        </div>
      )}
    </div>
  );
}
