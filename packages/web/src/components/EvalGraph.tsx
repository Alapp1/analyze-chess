import type { LabeledMove, PositionEval } from '@app/core';
import type { MouseEvent } from 'react';
import { graphAreaPath, graphPoints, isTurningPoint, LABEL_META, plyAtX } from '../viewmodel.ts';

const W = 1000;
const H = 100;

/** A mark's position, kept a dot's width inside the band so the edge never cuts it. */
const insideEdge = (share: number) => `clamp(8px, ${share * 100}%, calc(100% - 8px))`;

interface Props {
  positions: (PositionEval | undefined)[];
  moves?: LabeledMove[];
  /** Current move, marked with a cursor. */
  ply?: number;
  /** Click to jump to a move. */
  onSelect?: (ply: number) => void;
  /** Row-sized. */
  compact?: boolean;
}

/** White's win% over the game as a light area on a dark band, with the turning points marked. */
export function EvalGraph({ positions, moves = [], ply, onSelect, compact }: Props) {
  const total = positions.length - 1;
  const points = graphPoints(positions, W, H);
  const byPly = new Map(points.map((p) => [p.ply, p]));

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onSelect?.(plyAtX(e.clientX - r.left, r.width, total));
  };

  // The SVG stretches to fit, so the marks and cursor are HTML on top: they'd be distorted inside it.
  return (
    <div
      className={`eval-graph ${compact ? 'compact' : ''} ${onSelect ? 'clickable' : ''}`}
      onClick={onSelect && total > 0 ? onClick : undefined}
      role="img"
      aria-label="White's winning chances over the game"
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <path d={graphAreaPath(points, H)} className="graph-white" />
        <line x1={0} x2={W} y1={H / 2} y2={H / 2} className="graph-mid" />
      </svg>
      {ply !== undefined && total > 0 && <span className="graph-cursor" style={{ left: `${(ply / total) * 100}%` }} />}
      {moves.filter(isTurningPoint).map((m) => {
        const p = byPly.get(m.ply);
        return p ? (
          <span key={m.ply} className="graph-mark" style={{ left: insideEdge(p.x / W), top: insideEdge(p.y / H), background: LABEL_META[m.label].color }} />
        ) : null;
      })}
    </div>
  );
}
