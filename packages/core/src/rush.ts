// Rush: solve as many puzzles as possible. Timed (3 or 5 minutes) or survival (no clock).
// Three wrong answers end the run. Puzzles start easy and get harder.
// Pure state machine: the caller passes the current time, so it's fully testable.

import type { RushMode } from './puzzle.ts';

export const RUSH_DURATION_MS: Record<RushMode, number | null> = { '3min': 180_000, '5min': 300_000, survival: null };
export const RUSH_STRIKES = 3;

export interface RushState {
  mode: RushMode;
  startedAt: number;
  /** Puzzles answered so far (solved + failed). */
  index: number;
  score: number;
  strikes: number;
  solved: string[];
  missed: string[];
  over: boolean;
  endReason?: 'time' | 'strikes' | 'quit';
}

export function startRush(mode: RushMode, now: number): RushState {
  return { mode, startedAt: now, index: 0, score: 0, strikes: 0, solved: [], missed: [], over: false };
}

/** Milliseconds left, or null in survival mode. */
export function rushTimeLeft(state: RushState, now: number): number | null {
  const d = RUSH_DURATION_MS[state.mode];
  return d === null ? null : Math.max(0, state.startedAt + d - now);
}

/** Ends the run if time is up. */
export function rushTick(state: RushState, now: number): RushState {
  if (state.over) return state;
  const left = rushTimeLeft(state, now);
  return left === 0 ? { ...state, over: true, endReason: 'time' } : state;
}

/** Records an answer. Answers after the clock ran out don't count. */
export function rushAnswer(state: RushState, puzzleId: string, solved: boolean, now: number): RushState {
  const ticked = rushTick(state, now);
  if (ticked.over) return ticked;
  if (solved) return { ...ticked, index: ticked.index + 1, score: ticked.score + 1, solved: [...ticked.solved, puzzleId] };
  const strikes = ticked.strikes + 1;
  const next = { ...ticked, index: ticked.index + 1, strikes, missed: [...ticked.missed, puzzleId] };
  return strikes >= RUSH_STRIKES ? { ...next, over: true, endReason: 'strikes' } : next;
}

export function rushQuit(state: RushState): RushState {
  return state.over ? state : { ...state, over: true, endReason: 'quit' };
}

/**
 * Continues a run left at `pausedAt`: the time away doesn't count. The two times may come from
 * different devices' clocks, so `now` can be the earlier one.
 */
export function rushResume(state: RushState, pausedAt: number, now: number): RushState {
  return { ...state, startedAt: state.startedAt + now - pausedAt };
}

/** Target puzzle rating for the next puzzle: starts easy and climbs, steeply at first. */
export function rushTargetRating(state: Pick<RushState, 'index'>): number {
  const i = state.index;
  const rating = i < 10 ? 600 + i * 60 : i < 25 ? 1200 + (i - 10) * 40 : 1800 + (i - 25) * 25;
  return Math.min(3000, rating);
}
