// One person's data on the website, read from and written to the same records their devices sync.
// So the website needs no syncing of its own, and a change made here reaches the devices.
import {
  attemptChange,
  DEFAULT_SETTINGS,
  followChange,
  parseIncoming,
  rushChange,
  savedChange,
  settingsChange,
  SETTINGS_RECORD_ID,
  type FollowedPlayer,
  type GameSummary,
  type PuzzleAttempt,
  type RushMode,
  type RushRun,
  type SavedItem,
  type Settings,
  type SyncChange,
  type SyncCollection,
} from '@app/core';
import type { GameSummaries, PersonalStore } from '@app/server/src/db.ts';
import type { SyncStore } from './store.ts';

export class RecordStore implements PersonalStore {
  constructor(
    private store: SyncStore,
    private userId: string,
    private games: Pick<GameSummaries, 'putGames' | 'getGame'>,
    private maxRecords?: number,
  ) {}

  /** The records of a collection that are well formed (devices can send anything). */
  private all<T>(collection: SyncCollection): T[] {
    return this.store.records(this.userId, collection).flatMap((c) => (parseIncoming(c)?.record as T | undefined) ?? []);
  }

  private one<T>(collection: SyncCollection, id: string): T | null {
    const c = this.store.record(this.userId, collection, id);
    return ((c && parseIncoming(c)?.record) as T | null | undefined) ?? null;
  }

  private put(change: SyncChange): void {
    this.store.put(this.userId, [change], this.maxRecords);
  }

  getSettings(): Settings {
    const s = this.one<Settings & { updatedAt: number }>('settings', SETTINGS_RECORD_ID);
    return s ? { username: s.username, preAnalyzeCount: s.preAnalyzeCount } : { ...DEFAULT_SETTINGS };
  }

  saveSettings(patch: Partial<Settings>): Settings {
    const next = { ...this.getSettings(), ...patch };
    const last = this.store.record(this.userId, 'settings', SETTINGS_RECORD_ID)?.updatedAt ?? 0;
    this.put(settingsChange({ ...next, updatedAt: Math.max(Date.now(), last + 1) }));
    return next;
  }

  followedPlayers = (): FollowedPlayer[] => this.all('followed_player');
  getFollowed = (id: string): FollowedPlayer | null => this.one('followed_player', id);
  putFollowed = (f: FollowedPlayer): void => this.put(followChange(f));

  addAttempt = (a: PuzzleAttempt): void => this.put(attemptChange(a));
  attempts(): PuzzleAttempt[] {
    return this.all<PuzzleAttempt>('puzzle_attempt').sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  }
  attemptedPuzzleIds = (): Set<string> => new Set(this.attempts().map((a) => a.puzzleId));

  savedItems = (): SavedItem[] => this.all('saved_item');
  getSavedItem = (id: string): SavedItem | null => this.one('saved_item', id);
  putSavedItem = (item: SavedItem): void => this.put(savedChange(item));

  addRushRun = (run: RushRun): void => this.put(rushChange(run));
  rushRuns(limit = 20): RushRun[] {
    return this.all<RushRun>('rush_run').sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
  }
  bestRushScore(mode: RushMode): number {
    return this.all<RushRun>('rush_run').reduce((best, r) => (r.mode === mode ? Math.max(best, r.score) : best), 0);
  }

  getMeta<T>(key: string): T | null {
    return this.store.getMeta<T>(this.userId, key);
  }
  setMeta(key: string, value: unknown): void {
    this.store.setMeta(this.userId, key, value);
  }

  putGames(games: GameSummary[]): void {
    this.games.putGames(games);
  }
  getGame(id: string): GameSummary | null {
    return this.games.getGame(id);
  }
}
