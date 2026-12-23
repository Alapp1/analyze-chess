import type { PositionEval } from '@app/core';
import { engineLines } from '../viewmodel.ts';

interface Props {
  evaluation: PositionEval | undefined;
  /** Shown under the lines, e.g. "depth 24" or "analyzing…". */
  status?: string;
  /** Clicking a line plays its first move. */
  onPlay?: (uci: string) => void;
}

export function EngineLines({ evaluation, status, onPlay }: Props) {
  const lines = engineLines(evaluation);
  return (
    <div className="card lines">
      {lines.length === 0 && <div className="muted small">{evaluation?.terminal ? 'Game over.' : 'No engine lines yet.'}</div>}
      {lines.map((l, i) => (
        <button key={i} className="line" onClick={() => onPlay?.(l.firstUci)} title="Play this move">
          <span className="line-score">{l.score}</span>
          <span className="line-moves">{l.san.join(' ')}</span>
        </button>
      ))}
      {status && <div className="muted small">{status}</div>}
    </div>
  );
}
