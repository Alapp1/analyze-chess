// An unfinished Climb run. Leaving the page only pauses it: it's kept in this browser and, on the
// website, in the account, so it can go on in either. The newest copy counts.
import { rushResume, type Puzzle, type RushState } from '@app/core';
import { createContext } from 'react';
import type { PastPuzzle } from './components/PastPuzzles.tsx';

export interface ClimbRun {
  run: RushState;
  past: PastPuzzle[];
  /** The puzzle on the board; one that's already answered when the next one hadn't come yet. */
  puzzle: Puzzle;
}

/** What's stored. `state` is null once the run has ended, so an older copy elsewhere doesn't bring it back. */
interface SavedClimb {
  version: number;
  /** Orders the copies: each save is later than the one it continues from, whatever the clocks say. */
  savedAt: number;
  /** When the clock stopped, on the clock that `startedAt` of the run uses. */
  pausedAt: number;
  /** The open page that saved it. */
  by: string;
  state: ClimbRun | null;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** The account's copy. */
export interface ClimbRemote {
  get(): Promise<unknown>;
  put(value: unknown, savedAt: number): Promise<void>;
}
/** Gives null where there's no account to keep it in: signed out, or in the local app. */
export const ClimbRemoteContext = createContext<() => ClimbRemote | null>(() => null);

/** Change it when the shape of a run changes: older ones are then ignored. */
const VERSION = 2;

function valid(value: unknown): SavedClimb | null {
  const s = value as SavedClimb | null;
  if (s?.version !== VERSION || !Number.isFinite(s.savedAt) || !Number.isFinite(s.pausedAt)) return null;
  if (s.state && (!s.state.run || s.state.run.over || !s.state.puzzle || !Array.isArray(s.state.past))) return null;
  return s;
}

/** Keeps the run for one open Climb page, and notices when another page or device has continued it. */
export class ClimbKeeper {
  readonly id = crypto.randomUUID();
  private savedAt = 0;

  constructor(
    private profileId: string,
    private remote: () => ClimbRemote | null = () => null,
    private store: Store = localStorage,
    private now: () => number = Date.now,
  ) {}

  /** Per profile, so nobody continues someone else's run. */
  private get key(): string {
    return `climb-run:${this.profileId}`;
  }

  private async newest(): Promise<SavedClimb | null> {
    const there = valid(await this.remote()?.get().catch(() => null));
    let here: SavedClimb | null = null;
    try {
      here = valid(JSON.parse(this.store.getItem(this.key) ?? 'null'));
    } catch {
      // Damaged or blocked.
    }
    return there && there.savedAt > (here?.savedAt ?? 0) ? there : here;
  }

  /** The unfinished run, with its clock where it was. From then on it belongs to this page. */
  async load(): Promise<ClimbRun | null> {
    const saved = await this.newest();
    if (!saved) return null;
    this.savedAt = Math.max(this.savedAt, saved.savedAt);
    return saved.state && { ...saved.state, run: rushResume(saved.state.run, saved.pausedAt, this.now()) };
  }

  /** Whether another page or device has saved the run since this one did. */
  async takenOver(): Promise<boolean> {
    const saved = await this.newest();
    return !!saved && saved.by !== this.id && saved.savedAt > this.savedAt;
  }

  /** Keeps the run as it was at `pausedAt`. */
  save(state: ClimbRun, pausedAt = this.now()): void {
    this.savedAt = Math.max(this.now(), this.savedAt + 1);
    this.write(state, pausedAt);
    void this.remote()?.put(this.saved(state, pausedAt), this.savedAt).catch(() => {}); // offline: this browser still has it
  }

  /** The run is over, but may turn out to be continued elsewhere: only this browser forgets it. */
  over(): void {
    this.write(null, this.savedAt);
  }

  /** The run has ended, everywhere. */
  end(): void {
    this.savedAt = Math.max(this.now(), this.savedAt + 1);
    this.write(null, this.savedAt);
    void this.remote()?.put(this.saved(null, this.savedAt), this.savedAt).catch(() => {});
  }

  private saved = (state: ClimbRun | null, pausedAt: number): SavedClimb => ({ version: VERSION, savedAt: this.savedAt, pausedAt, by: this.id, state });

  private write(state: ClimbRun | null, pausedAt: number): void {
    try {
      this.store.setItem(this.key, JSON.stringify(this.saved(state, pausedAt)));
    } catch {
      // Storage is blocked or full: the account may still have it.
    }
  }
}
