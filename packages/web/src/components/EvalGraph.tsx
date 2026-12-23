import type { LabeledMove, PositionEval } from '@app/core';
import type { MouseEvent } from 'react';
import { graphAreaPath, graphPoints, LABEL_META, plyAtX } from '../viewmodel.ts';

const W = 600;
const H = 90;
const MARKED = new Set(['brilliant', 'great', 'miss', 'mistake', 'blunder']);

interface Props {
  positions: (PositionEval | undefined)[];
  moves: LabeledMove[];
  ply: number;
  onSelect: (ply: number) => void;
}

/** White's win% over the game. Click to jump to a move. */
export function EvalGraph({ positions, moves, ply, onSelect }: Props) {
  const total = positions.length - 1;
  const points = graphPoints(positions, W, H);
  const byPly = new Map(points.map((p) => [p.ply, p]));
  const cursorX = total > 0 ? (ply / total) * W : 0;

  const onClick = (e: MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onSelect(plyAtX(((e.clientX - r.left) / r.width) * W, W, total));
  };

  return (
    <svg className="eval-graph" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onClick={onClick} role="img" aria-label="Evaluation graph">
      <rect width={W} height={H} className="graph-bg" />
      <path d={graphAreaPath(points, H)} className="graph-white" />
      <line x1={0} x2={W} y1={H / 2} y2={H / 2} className="graph-mid" />
      <line x1={cursorX} x2={cursorX} y1={0} y2={H} className="graph-cursor" />
      {moves
        .filter((m) => MARKED.has(m.label))
        .map((m) => {
          const p = byPly.get(m.ply);
          return p ? <circle key={m.ply} cx={p.x} cy={p.y} r={4} fill={LABEL_META[m.label].color} vectorEffect="non-scaling-stroke" /> : null;
        })}
    </svg>
  );
}
