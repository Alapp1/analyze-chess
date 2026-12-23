import { splitOpeningName, type TheoryMove } from '@app/core';
import { openingTitle } from '../viewmodel.ts';

/** The named theory continuations from the position on the board. */
export function TheoryMoves({ moves, inBook, onPlay }: { moves: TheoryMove[]; inBook: boolean; onPlay: (uci: string) => void }) {
  return (
    <div className="card theory-card">
      <div className="theory-head">
        <strong>Theory</strong>
        <span className="muted small">{moves.length ? 'named continuations' : inBook ? 'the named lines end here' : 'out of book'}</span>
        {moves.length > 0 && <span className="theory-count-head muted small">Lines</span>}
      </div>
      {moves.map((m) => {
        const { family, variation } = splitOpeningName(m.name);
        return (
          <button key={m.uci} className="theory-row" onClick={() => onPlay(m.uci)} title={openingTitle(m)}>
            <span className="theory-san">{m.san}</span>
            <span className="theory-name">
              {variation ? (
                <>
                  <span className="muted">{family}:</span> {variation}
                </>
              ) : (
                family
              )}
            </span>
            <span className="theory-count muted small" title={`${m.lines} named line${m.lines === 1 ? '' : 's'} continue with ${m.san}`}>
              {m.lines}
            </span>
          </button>
        );
      })}
    </div>
  );
}
