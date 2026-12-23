// Puzzles from the Lichess puzzle database (CC0): https://database.lichess.org/#puzzles
//
// Each puzzle's FEN is the position BEFORE the opponent's move. moves[0] is the opponent's move,
// which the app plays automatically; the player then finds moves[1], the app replies moves[2], etc.

import { glicko2Update, PUZZLE_GLICKO_OPTIONS, type Glicko } from './glicko2.ts';
import { playUci, type PlayedMove } from './moves.ts';
import { positionFromFen } from './pgn.ts';
import type { Color } from './ports.ts';
import { turnOf } from './fen.ts';

export interface Puzzle {
  id: string;
  fen: string;
  /** UCI moves: the opponent's setup move, then alternating solution and reply moves. */
  moves: string[];
  rating: number;
  rd: number;
  popularity: number;
  plays: number;
  themes: string[];
}

export type PuzzleMode = 'normal' | 'rush';

export interface PuzzleState {
  puzzle: Puzzle;
  /** The color the player solves for (the side to move after the setup move). */
  player: Color;
  /** Moves played so far, starting with the setup move. */
  played: PlayedMove[];
  /** Index into puzzle.moves of the move the player must find next. */
  next: number;
  status: 'playing' | 'solved' | 'failed';
}

/** Starts a puzzle: plays the opponent's setup move. */
export function startPuzzle(puzzle: Puzzle): PuzzleState {
  const setup = playUci(puzzle.fen, puzzle.moves[0]!);
  return { puzzle, player: turnOf(setup.fenAfter), played: [setup], next: 1, status: 'playing' };
}

export function puzzleFen(state: PuzzleState): string {
  return state.played.at(-1)?.fenAfter ?? state.puzzle.fen;
}

export interface PuzzleMoveResult {
  state: PuzzleState;
  result: 'correct' | 'solved' | 'wrong';
  /** The opponent's reply, when the puzzle continues. */
  reply?: PlayedMove;
}

/**
 * Plays the player's move. Correct if it matches the solution, or if it checkmates (any mate is
 * accepted on a mating move, not only the listed one). Throws if the move is illegal.
 */
export function playPuzzleMove(state: PuzzleState, uci: string): PuzzleMoveResult {
  if (state.status !== 'playing') throw new Error('puzzle is over');
  const fen = puzzleFen(state);
  const move = playUci(fen, uci);
  const expected = playUci(fen, state.puzzle.moves[state.next]!);
  const mates = positionFromFen(move.fenAfter).isCheckmate();
  const played = [...state.played, move];

  if (move.uci !== expected.uci && !mates) {
    return { state: { ...state, played, status: 'failed' }, result: 'wrong' };
  }
  const replyUci = state.puzzle.moves[state.next + 1];
  if (mates || replyUci === undefined) {
    return { state: { ...state, played, next: state.next + 1, status: 'solved' }, result: 'solved' };
  }
  const reply = playUci(move.fenAfter, replyUci);
  return { state: { ...state, played: [...played, reply], next: state.next + 2 }, result: 'correct', reply };
}

/** The solution's remaining moves from the current point (for "show solution" after a mistake). */
export function remainingSolution(state: PuzzleState): PlayedMove[] {
  // After a wrong move, continue from the position before it.
  const base = state.status === 'failed' ? state.played.slice(0, -1) : state.played;
  let fen = base.at(-1)?.fenAfter ?? state.puzzle.fen;
  const out: PlayedMove[] = [];
  for (const uci of state.puzzle.moves.slice(state.next)) {
    const m = playUci(fen, uci);
    out.push(m);
    fen = m.fenAfter;
  }
  return out;
}

// ---------- Rating ----------

export interface PuzzleAttempt {
  /** Client-generated UUID, so attempts from different devices merge without collisions. */
  id: string;
  puzzleId: string;
  mode: PuzzleMode;
  solved: boolean;
  /** The puzzle's rating at the time, so the player's rating can be recomputed from the log alone. */
  puzzleRating: number;
  puzzleRd: number;
  createdAt: number;
}

export interface PuzzleProfile extends Glicko {
  /** Rated (normal-mode) puzzles. */
  attempts: number;
  solved: number;
  /** Rush puzzles: counted, never rated. */
  rushAttempts: number;
  rushSolved: number;
}

/**
 * Where a new puzzle player starts. Glicko's usual RD 350 made the first few puzzles swing the
 * rating by 100–200 points, which looks broken; 150 starts at ±30–60 and settles near ±20.
 */
export const PUZZLE_START: Glicko = { rating: 1500, rd: 150, vol: 0.06 };

/** Applies one rated attempt (each attempt is its own rating period, as on Lichess). */
export function rateAttempt(player: Glicko, attempt: Pick<PuzzleAttempt, 'solved' | 'puzzleRating' | 'puzzleRd'>): Glicko {
  return glicko2Update(player, [{ rating: attempt.puzzleRating, rd: attempt.puzzleRd, score: attempt.solved ? 1 : 0 }], PUZZLE_GLICKO_OPTIONS);
}

/** The player's puzzle rating, recomputed from the attempt log. Only normal-mode attempts are rated. */
export function profileFromAttempts(attempts: PuzzleAttempt[]): PuzzleProfile {
  const rated = attempts.filter((a) => a.mode === 'normal').sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  let g: Glicko = PUZZLE_START;
  for (const a of rated) g = rateAttempt(g, a);
  const rush = attempts.filter((a) => a.mode === 'rush');
  return {
    ...g,
    attempts: rated.length,
    solved: rated.filter((a) => a.solved).length,
    rushAttempts: rush.length,
    rushSolved: rush.filter((a) => a.solved).length,
  };
}

// ---------- Service the UI talks to ----------

export interface PuzzleQuery {
  /** Aim for puzzles near this rating. */
  rating: number;
  theme?: string;
  /** Puzzle ids to skip (in addition to ones already attempted, for normal mode). */
  exclude?: string[];
  mode: PuzzleMode;
}

export interface RushRun {
  id: string;
  mode: RushMode;
  score: number;
  missed: string[];
  createdAt: number;
}

export type RushMode = '3min' | '5min' | 'survival';

export interface PuzzleService {
  /** Whether the puzzle database has been imported, and how many puzzles it has. */
  puzzleStatus(): Promise<{ count: number }>;
  themes(): Promise<string[]>;
  nextPuzzle(query: PuzzleQuery): Promise<Puzzle>;
  getPuzzle(id: string): Promise<Puzzle>;
  profile(): Promise<PuzzleProfile>;
  /** Records an attempt and returns the updated profile. */
  recordAttempt(attempt: Omit<PuzzleAttempt, 'id' | 'createdAt' | 'puzzleRating' | 'puzzleRd'> & { id?: string }): Promise<PuzzleProfile>;
  saveRushRun(run: Omit<RushRun, 'id' | 'createdAt'> & { id?: string }): Promise<{ best: number; isBest: boolean }>;
  rushStats(): Promise<{ best: Record<RushMode, number>; recent: RushRun[] }>;
}
