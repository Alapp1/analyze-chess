import {
  playPuzzleMove,
  remainingSolution,
  startPuzzle,
  type PlayedMove,
  type Puzzle,
  type PuzzleState,
  turnOf,
  type Color,
} from '@app/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PuzzleFeedback } from '../puzzle-viewmodel.ts';
import { Board, type Arrow } from './Board.tsx';

const SETUP_DELAY = 500;
const REPLY_DELAY = 350;
const SOLUTION_STEP = 650;

export interface PuzzleController {
  state: PuzzleState | null;
  feedback: PuzzleFeedback;
  /** Plays out the rest of the solution on the board (after a mistake, from before it). */
  showSolution: () => void;
  showingSolution: boolean;
}

/**
 * Runs one puzzle on a board: plays the opponent's setup move, accepts the player's moves,
 * plays replies, and reports the outcome once. `onFinish` fires on the first mistake or on solving.
 */
export function usePuzzle(puzzle: Puzzle | null, onFinish: (solved: boolean) => void) {
  const [state, setState] = useState<PuzzleState | null>(null);
  const [line, setLine] = useState<PlayedMove[]>([]);
  const [visible, setVisible] = useState(0);
  const [feedback, setFeedback] = useState<PuzzleFeedback>('loading');
  const [showingSolution, setShowingSolution] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  const later = (ms: number, fn: () => void) => timers.current.push(setTimeout(fn, ms));
  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };

  useEffect(() => {
    clearTimers();
    setState(null);
    setLine([]);
    setVisible(0);
    setShowingSolution(false);
    setFeedback('loading');
    if (!puzzle) return;
    later(SETUP_DELAY, () => {
      const s = startPuzzle(puzzle);
      setState(s);
      setLine(s.played);
      setVisible(1);
      setFeedback('your-move');
    });
    return clearTimers;
  }, [puzzle]);

  const onMove = useCallback(
    (uci: string) => {
      if (!state || state.status !== 'playing' || feedback !== 'your-move') return;
      let r;
      try {
        r = playPuzzleMove(state, uci);
      } catch {
        return; // illegal; the board snaps back
      }
      setState(r.state);
      setLine(r.state.played);
      if (r.result === 'correct') {
        setVisible(r.state.played.length - 1);
        setFeedback('correct');
        later(REPLY_DELAY, () => {
          setVisible(r.state.played.length);
          setFeedback('your-move');
        });
        return;
      }
      setVisible(r.state.played.length);
      setFeedback(r.result === 'solved' ? 'solved' : 'wrong');
      onFinishRef.current(r.result === 'solved');
    },
    [state, feedback],
  );

  const showSolution = useCallback(() => {
    if (!state || state.status === 'playing' || showingSolution) return;
    const base = state.status === 'failed' ? state.played.slice(0, -1) : state.played;
    const rest = remainingSolution(state);
    if (rest.length === 0) return;
    setShowingSolution(true);
    setLine([...base, ...rest]);
    setVisible(base.length);
    rest.forEach((_, i) => later(SOLUTION_STEP * (i + 1), () => setVisible(base.length + i + 1)));
  }, [state, showingSolution]);

  const shown = line[visible - 1];
  const fen = shown?.fenAfter ?? puzzle?.fen ?? null;
  const lastMove: [string, string] | undefined = shown ? [shown.uci.slice(0, 2), shown.uci.slice(2, 4)] : undefined;

  // The solver is the side NOT to move in the puzzle's starting FEN (the opponent moves first).
  const player: Color = puzzle ? (turnOf(puzzle.fen) === 'white' ? 'black' : 'white') : 'white';
  /** From-square of the move the player needs next (for a hint), while it's their turn. */
  const hintSquare = state && feedback === 'your-move' ? (state.puzzle.moves[state.next]?.slice(0, 2) ?? null) : null;
  return { state, feedback, showSolution, showingSolution, onMove, fen, lastMove, player, hintSquare } satisfies PuzzleController & Record<string, unknown>;
}

export function PuzzleBoard({
  controller,
  arrows,
}: {
  controller: ReturnType<typeof usePuzzle>;
  arrows?: Arrow[];
}) {
  const { feedback, onMove, fen, lastMove, player } = controller;
  if (!fen) return <div className="board-wrap placeholder" />;
  return (
    <div className={`puzzle-board feedback-${feedback}`}>
      <Board
        fen={fen}
        orientation={player}
        lastMove={lastMove}
        arrows={arrows}
        onMove={feedback === 'your-move' ? onMove : undefined}
      />
    </div>
  );
}
