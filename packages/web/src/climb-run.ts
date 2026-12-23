// An unfinished Climb run, kept in this browser so that leaving the page only pauses it.
import { rushResume, type Puzzle, type RushState } from '@app/core';
import type { PastPuzzle } from './components/PastPuzzles.tsx';

export interface ClimbRun {
  run: RushState;
  past: PastPuzzle[];
  /** The puzzle on the board; one that's already answered when the next one hadn't come yet. */
  puzzle: Puzzle;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Change it when the shape of a run changes: older ones are then ignored. */
const VERSION = 1;
/** Per profile, so nobody continues someone else's run. */
const key = (profileId: string) => `climb-run:${profileId}`;

export function saveClimbRun(profileId: string, state: ClimbRun, now: number, store: Store = localStorage): void {
  try {
    store.setItem(key(profileId), JSON.stringify({ version: VERSION, pausedAt: now, ...state }));
  } catch {
    // Storage is blocked or full: the run just can't be resumed.
  }
}

/** The unfinished run, with its clock where it was when the player left. */
export function loadClimbRun(profileId: string, now: number, store: Store = localStorage): ClimbRun | null {
  try {
    const saved = JSON.parse(store.getItem(key(profileId)) ?? 'null');
    if (saved?.version !== VERSION || saved.run.over || !saved.puzzle || !Array.isArray(saved.past)) return null;
    return { run: rushResume(saved.run, saved.pausedAt, now), past: saved.past, puzzle: saved.puzzle };
  } catch {
    return null;
  }
}

export function clearClimbRun(profileId: string, store: Store = localStorage): void {
  try {
    store.removeItem(key(profileId));
  } catch {
    // Nothing was stored either.
  }
}
