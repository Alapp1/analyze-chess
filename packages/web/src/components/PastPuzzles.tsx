import { playUci, type Puzzle } from '@app/core';
import { useMemo } from 'react';
import { puzzlePlayer } from '../puzzle-viewmodel.ts';
import { MiniBoard } from './MiniBoard.tsx';

/** A puzzle answered in a run. */
export interface PastPuzzle {
  puzzle: Puzzle;
  solved: boolean;
}

interface Props {
  past: PastPuzzle[];
  /** The one being looked at. */
  openId?: string;
  onOpen: (puzzle: Puzzle) => void;
}

const describe = (p: PastPuzzle, i: number) => `Puzzle ${i + 1}, rated ${p.puzzle.rating}: ${p.solved ? 'solved' : 'missed'}`;

/** The run so far as a compact row of numbers, for beside the board. */
export function PastPuzzleStrip({ past, openId, onOpen }: Props) {
  return (
    <div className="past-strip">
      {past.map((p, i) => (
        <button
          key={p.puzzle.id}
          className={`past-number ${p.solved ? 'solved' : 'missed'} ${p.puzzle.id === openId ? 'open' : ''}`}
          onClick={() => onOpen(p.puzzle)}
          title={describe(p, i)}
          aria-label={describe(p, i)}
        >
          {i + 1}
          <span aria-hidden="true">{p.solved ? '✓' : '✗'}</span>
        </button>
      ))}
    </div>
  );
}

/** Every puzzle of a finished run, as the positions you faced. */
export function PastPuzzleGrid({ past, onOpen }: Props) {
  return (
    <div className="past-grid">
      {past.map((p, i) => (
        <PastBoard key={p.puzzle.id} past={p} label={describe(p, i)} number={i + 1} onOpen={onOpen} />
      ))}
    </div>
  );
}

function PastBoard({ past: { puzzle, solved }, label, number, onOpen }: { past: PastPuzzle; label: string; number: number; onOpen: (p: Puzzle) => void }) {
  const setup = useMemo(() => playUci(puzzle.fen, puzzle.moves[0]!), [puzzle]);
  return (
    <button className="past-board" onClick={() => onOpen(puzzle)} aria-label={label}>
      <MiniBoard fen={setup.fenAfter} orientation={puzzlePlayer(puzzle)} lastMove={[setup.uci.slice(0, 2), setup.uci.slice(2, 4)]} />
      <span className="past-caption">
        <span>
          {number}. <span className={solved ? 'solved' : 'missed'}>{solved ? 'Solved' : 'Missed'}</span>
        </span>
        <span className="muted">{puzzle.rating}</span>
      </span>
    </button>
  );
}
