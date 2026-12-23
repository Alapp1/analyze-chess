import { playLine, type Puzzle, type PlayedMove } from '@app/core';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useLiveEval } from '../hooks.ts';
import { puzzlePlayer } from '../puzzle-viewmodel.ts';
import { evalBarText, evalText, lineAfterMove, lineRows, whiteWin } from '../viewmodel.ts';
import { Board, type Arrow } from './Board.tsx';
import { EngineLines } from './EngineLines.tsx';
import { EvalBar } from './EvalBar.tsx';
import { Icon } from './Icon.tsx';

/**
 * An answered puzzle on a free board with the engine. Opens where the player had to move, with the
 * solution loaded; any other move can be tried from anywhere. Takes the puzzle board's place on the
 * page, so what's around it (a run, a result) carries on. `children` go at the top of the side column.
 */
export function PuzzleExplorer({ puzzle, children }: { puzzle: Puzzle; children?: ReactNode }) {
  const solution = () => playLine(puzzle.fen, puzzle.moves);
  const [line, setLine] = useState<PlayedMove[]>(solution);
  const [cursor, setCursor] = useState(1); // after the opponent's setup move
  const fen = cursor === 0 ? puzzle.fen : line[cursor - 1]!.fenAfter;
  const live = useLiveEval(fen);
  const orientation = puzzlePlayer(puzzle);

  const go = useCallback((c: number) => setCursor(Math.max(0, Math.min(line.length, c))), [line.length]);
  const onMove = (uci: string) => {
    try {
      const r = lineAfterMove(puzzle.fen, line, cursor, uci);
      setLine(r.line);
      setCursor(r.cursor);
    } catch {
      // illegal; the board resyncs
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'ArrowLeft') go(cursor - 1);
      else if (e.key === 'ArrowRight') go(cursor + 1);
      else if (e.key === 'ArrowUp' || e.key === 'Home') go(0);
      else if (e.key === 'ArrowDown' || e.key === 'End') go(line.length);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, cursor, line.length]);

  const shown = line[cursor - 1];
  const best = live.evaluation?.lines[0]?.moves[0];
  const arrows: Arrow[] = best ? [{ from: best.slice(0, 2), to: best.slice(2, 4), brush: 'blue' }] : [];
  const onSolution = line.length === puzzle.moves.length && line.every((m, i) => m.uci === puzzle.moves[i]);

  return (
    <div className="review-grid">
      <section className="board-col">
        <div className="board-row">
          <EvalBar win={whiteWin(live.evaluation)} text={evalBarText(live.evaluation)} title={evalText(live.evaluation)} orientation={orientation} />
          <Board fen={fen} orientation={orientation} lastMove={shown ? [shown.uci.slice(0, 2), shown.uci.slice(2, 4)] : undefined} arrows={arrows} onMove={onMove} />
        </div>
        <div className="board-controls">
          <button className="step" onClick={() => go(0)} title="Start (↑)"><Icon name="first" /></button>
          <button className="step" onClick={() => go(cursor - 1)} title="Back (←)"><Icon name="prev" /></button>
          <button className="step" onClick={() => go(cursor + 1)} title="Forward (→)"><Icon name="next" /></button>
          <button className="step" onClick={() => go(line.length)} title="End (↓)"><Icon name="last" /></button>
        </div>
      </section>

      <section className="side">
        {children}
        <EngineLines
          evaluation={live.evaluation}
          status={live.evaluation?.terminal ? undefined : live.evaluation ? `depth ${live.evaluation.lines[0]?.depth ?? 0}${live.final ? '' : ', thinking…'}` : 'thinking…'}
          onPlay={onMove}
        />
        <div className="card moves line-moves-card">
          <div className="solution-head">
            <strong>{onSolution ? 'Solution' : 'Your line'}</strong>
            {!onSolution && (
              <button
                className="link"
                onClick={() => {
                  setLine(solution());
                  setCursor(1);
                }}
              >
                Back to the solution
              </button>
            )}
          </div>
          {lineRows(line).map((r) => (
            <div key={r.number} className="move-row">
              <span className="num muted">{r.number}.</span>
              {[r.white, r.black].map((c, i) =>
                c ? (
                  <button key={i} className={`move ${c.cursor === cursor ? 'active' : ''}`} onClick={() => go(c.cursor)}>
                    <span className="san">{c.san}</span>
                  </button>
                ) : (
                  <span key={i} className="move muted">…</span>
                ),
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
