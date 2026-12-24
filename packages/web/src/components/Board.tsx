import { isCheck, isPromotion, legalDests, turnOf, type Color, type Label } from '@app/core';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { createElement, useEffect, useMemo, useRef, useState } from 'react';
import { moveSound, playSound } from '../sound.ts';
import { isKnightJump, knightArrowPoints, LABEL_META, type Point } from '../viewmodel.ts';
import { LabelGlyph } from './LabelGlyph.tsx';

/** An arrow from → to, or a circle on `from` when `to` is omitted. */
export interface Arrow {
  from: string;
  to?: string;
  brush: 'green' | 'blue' | 'red' | 'yellow';
}

const PROMOTION_PIECES = [
  ['q', 'queen'],
  ['r', 'rook'],
  ['b', 'bishop'],
  ['n', 'knight'],
] as const;

interface Props {
  fen: string;
  orientation: Color;
  lastMove?: [string, string];
  /** Label badge drawn on the destination square of the last move. */
  label?: Label;
  arrows?: Arrow[];
  /** Called with a UCI move when the user moves a piece. Promotions ask which piece first. */
  onMove?: (uci: string) => void;
}

/** chessground's brush colors, so the knight arrows we draw match its straight ones. */
const BRUSH_COLORS: Record<Arrow['brush'], string> = { green: '#15781B', blue: '#003088', red: '#882020', yellow: '#e68f00' };

/** An L-shaped arrow for a knight move (chessground only draws straight ones). Board units: 0..8. */
function KnightArrow({ arrow, orientation }: { arrow: Arrow & { to: string }; orientation: Color }) {
  const [start, corner, tip] = knightArrowPoints(arrow.from, arrow.to, orientation);
  const head = 0.42; // arrowhead length
  const half = 0.26; // half its width
  const dx = Math.sign(tip[0] - corner[0]);
  const dy = Math.sign(tip[1] - corner[1]);
  const base: Point = [tip[0] - dx * head, tip[1] - dy * head];
  const color = BRUSH_COLORS[arrow.brush];
  return (
    <g opacity={0.8}>
      <polyline points={[start, corner, base].map((p) => p.join(',')).join(' ')} fill="none" stroke={color} strokeWidth={0.16} strokeLinejoin="miter" />
      <polygon
        points={([tip, [base[0] - dy * half, base[1] + dx * half], [base[0] + dy * half, base[1] - dx * half]] as Point[]).map((p) => p.join(',')).join(' ')}
        fill={color}
      />
    </g>
  );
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
  const [promotion, setPromotion] = useState<{ orig: string; dest: string; color: Color } | null>(null);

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
            if (isPromotion(fenRef.current, orig, dest)) setPromotion({ orig, dest, color: turnOf(fenRef.current) });
            else onMoveRef.current?.(`${orig}${dest}`);
          },
        },
      },
    });
    return () => cg.current?.destroy();
  }, []);

  const canMove = !!onMove;
  const dests = useMemo(() => (canMove ? (legalDests(fen) as Map<Key, Key[]>) : new Map()), [fen, canMove]);
  const turn = turnOf(fen);
  const [lastFrom, lastTo] = lastMove ?? [];
  const arrowKey = arrows.map((a) => a.from + a.to + a.brush).join(',');

  useEffect(() => {
    cg.current?.set({
      fen,
      orientation,
      turnColor: turn,
      lastMove: lastFrom && lastTo ? [lastFrom as Key, lastTo as Key] : undefined,
      check: isCheck(fen),
      movable: { color: canMove ? turn : undefined, dests },
    });
  }, [fen, orientation, lastFrom, lastTo, dests, turn, canMove]);

  // Every new position reached by a move makes a sound; the first one shown, or a fresh board, doesn't.
  const heard = useRef(fen);
  useEffect(() => {
    if (heard.current === fen) return;
    if (lastTo) playSound(moveSound(heard.current, fen));
    heard.current = fen;
  }, [fen, lastTo]);

  useEffect(() => {
    const shapes: DrawShape[] = arrows
      .filter((a) => !(a.to && isKnightJump(a.from, a.to)))
      .map((a) => ({ orig: a.from as Key, dest: a.to as Key | undefined, brush: a.brush }));
    cg.current?.setAutoShapes(shapes);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `arrowKey` stands for `arrows`, which is a new array on every render
  }, [arrowKey]);

  const choosePromotion = (piece: string | null) => {
    const p = promotion;
    setPromotion(null);
    if (p && piece) onMoveRef.current?.(`${p.orig}${p.dest}${piece}`);
    else cg.current?.set({ fen: fenRef.current }); // cancelled: put the pawn back
  };

  const knightArrows = arrows.filter((a): a is Arrow & { to: string } => !!a.to && isKnightJump(a.from, a.to));
  const badge = label && lastMove ? { ...squarePercent(lastMove[1], orientation), meta: LABEL_META[label] } : null;

  return (
    <div className="board-wrap">
      <div ref={el} className="board" />
      {knightArrows.length > 0 && (
        <svg className="board-arrows" viewBox="0 0 8 8" aria-hidden="true">
          {knightArrows.map((a) => (
            <KnightArrow key={a.from + a.to + a.brush} arrow={a} orientation={orientation} />
          ))}
        </svg>
      )}
      {badge && (
        <div
          className="board-badge"
          style={{ left: `calc(${badge.left + 12.5}% - 24px)`, top: `calc(${badge.top}% - 14px)`, background: badge.meta.color }}
          title={badge.meta.text}
        >
          <LabelGlyph label={label!} />
        </div>
      )}
      {promotion && (
        <div className="promotion-overlay" onClick={() => choosePromotion(null)}>
          {/* Inside a .cg-wrap so chessground's piece images apply. */}
          <div className="promotion-picker cg-wrap" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Promote to">
            {PROMOTION_PIECES.map(([letter, role]) => (
              <button key={letter} className="promotion-choice" onClick={() => choosePromotion(letter)} title={role}>
                {createElement('piece', { className: `${role} ${promotion.color}` })}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
