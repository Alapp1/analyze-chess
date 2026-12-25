import { Database } from 'bun:sqlite';
import {
  attemptChange,
  DEFAULT_SETTINGS,
  followChange,
  incomingWins,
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
  type SyncedSettings,
} from '@app/core';

export function openDb(path: string): Database {
  const db = new Database(path, { create: true });
  db.run('PRAGMA journal_mode = WAL');
  db.run('PRAGMA busy_timeout = 2000');
  return db;
}

/** Tables holding one profile's personal data (the part that syncs). */
export const PERSONAL_TABLES = ['settings', 'puzzle_attempt', 'saved_item', 'rush_run', 'followed_player'] as const;

function createPersonalTables(db: Database): void {
  db.run('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, json TEXT NOT NULL)');
  db.run(`CREATE TABLE IF NOT EXISTS puzzle_attempt (
    id TEXT PRIMARY KEY, puzzle_id TEXT NOT NULL, mode TEXT NOT NULL, solved INTEGER NOT NULL,
    puzzle_rating INTEGER NOT NULL, puzzle_rd INTEGER NOT NULL, created_at INTEGER NOT NULL)`);
  db.run(`CREATE TABLE IF NOT EXISTS saved_item (
    id TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER)`);
  db.run(`CREATE TABLE IF NOT EXISTS rush_run (
    id TEXT PRIMARY KEY, mode TEXT NOT NULL, score INTEGER NOT NULL, missed TEXT NOT NULL, created_at INTEGER NOT NULL)`);
  db.run(`CREATE TABLE IF NOT EXISTS followed_player (
    id TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER)`);
  // Records changed on this device and not yet sent. Re-noting a record gives it a new seq, so a
  // change made while a sync is in flight isn't cleared when that sync finishes.
  db.run(`CREATE TABLE IF NOT EXISTS sync_outbox (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, collection TEXT NOT NULL, id TEXT NOT NULL, UNIQUE (collection, id))`);
}

/**
 * Settings, puzzle attempts, rush runs, saved items and follows live in the active profile's
 * database. Game summaries are a shared cache. Personal records follow the sync-ready rules in
 * docs/architecture.md: client UUIDs, timestamps, and an append-only attempt log the rating is derived from.
 */
export class AppStore {
  private db: Database;
  private summaries: GameSummaries;

  /** `personal` is the active profile's database; `shared` holds caches (defaults to the same database). */
  constructor(
    personal: Database,
    shared: Database = personal,
  ) {
    this.db = personal;
    createPersonalTables(personal);
    this.summaries = new GameSummaries(shared);
  }

  /** Called after every local change to personal data (the sync client listens). */
  onChange?: () => void;

  /** Switches to another profile's database. Services keep working through this store. */
  switchProfile(personal: Database): void {
    createPersonalTables(personal);
    this.db = personal;
  }

  /** The active profile's database. */
  get personal(): Database {
    return this.db;
  }

  /** Notes a record for the next sync without notifying (bulk changes notify once themselves). */
  markChanged(collection: SyncCollection, id: string): void {
    this.db.query('INSERT OR REPLACE INTO sync_outbox (collection, id) VALUES (?, ?)').run(collection, id);
  }

  /** Notes a local change for the next sync. */
  private track(collection: SyncCollection, id: string): void {
    this.db.query('INSERT OR REPLACE INTO sync_outbox (collection, id) VALUES (?, ?)').run(collection, id);
    this.onChange?.();
  }

  /** All follow records, tombstones included (sync needs them). */
  followedPlayers(): FollowedPlayer[] {
    return this.db.query<{ json: string }, []>('SELECT json FROM followed_player').all().map((r) => JSON.parse(r.json) as FollowedPlayer);
  }

  getFollowed(id: string): FollowedPlayer | null {
    const row = this.db.query<{ json: string }, [string]>('SELECT json FROM followed_player WHERE id = ?').get(id);
    return row ? (JSON.parse(row.json) as FollowedPlayer) : null;
  }

  putFollowed(f: FollowedPlayer, fromSync = false): void {
    this.db
      .query('INSERT OR REPLACE INTO followed_player (id, json, updated_at, deleted_at) VALUES (?, ?, ?, ?)')
      .run(f.id, JSON.stringify(f), f.updatedAt, f.deletedAt ?? null);
    if (!fromSync) this.track('followed_player', f.id);
  }

  /** Small per-profile values that don't sync, e.g. when the feed was last seen. */
  getMeta<T>(key: string): T | null {
    const row = this.db.query<{ json: string }, [string]>('SELECT json FROM settings WHERE key = ?').get(`meta:${key}`);
    return row ? (JSON.parse(row.json) as T) : null;
  }

  setMeta(key: string, value: unknown): void {
    this.db.query('INSERT OR REPLACE INTO settings (key, json) VALUES (?, ?)').run(`meta:${key}`, JSON.stringify(value));
  }

  /** Appends an attempt. Re-sending the same id is a no-op (safe to retry or sync). */
  addAttempt(a: PuzzleAttempt, fromSync = false): void {
    const { changes } = this.db
      .query('INSERT OR IGNORE INTO puzzle_attempt (id, puzzle_id, mode, solved, puzzle_rating, puzzle_rd, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(a.id, a.puzzleId, a.mode, a.solved ? 1 : 0, a.puzzleRating, a.puzzleRd, a.createdAt);
    if (changes > 0 && !fromSync) this.track('puzzle_attempt', a.id);
  }

  getAttempt(id: string): PuzzleAttempt | null {
    return this.attempts().find((a) => a.id === id) ?? null;
  }

  attempts(): PuzzleAttempt[] {
    return this.db
      .query<{ id: string; puzzle_id: string; mode: string; solved: number; puzzle_rating: number; puzzle_rd: number; created_at: number }, []>(
        'SELECT * FROM puzzle_attempt ORDER BY created_at, id',
      )
      .all()
      .map((r) => ({
        id: r.id,
        puzzleId: r.puzzle_id,
        mode: r.mode as PuzzleAttempt['mode'],
        solved: r.solved === 1,
        puzzleRating: r.puzzle_rating,
        puzzleRd: r.puzzle_rd,
        createdAt: r.created_at,
      }));
  }

  attemptedPuzzleIds(): Set<string> {
    return new Set(this.db.query<{ puzzle_id: string }, []>('SELECT DISTINCT puzzle_id FROM puzzle_attempt').all().map((r) => r.puzzle_id));
  }

  /** All saved items, tombstones included (sync needs them). */
  savedItems(): SavedItem[] {
    return this.db.query<{ json: string }, []>('SELECT json FROM saved_item').all().map((r) => JSON.parse(r.json) as SavedItem);
  }

  getSavedItem(id: string): SavedItem | null {
    const row = this.db.query<{ json: string }, [string]>('SELECT json FROM saved_item WHERE id = ?').get(id);
    return row ? (JSON.parse(row.json) as SavedItem) : null;
  }

  putSavedItem(item: SavedItem, fromSync = false): void {
    this.db
      .query('INSERT OR REPLACE INTO saved_item (id, json, updated_at, deleted_at) VALUES (?, ?, ?, ?)')
      .run(item.id, JSON.stringify(item), item.updatedAt, item.deletedAt ?? null);
    if (!fromSync) this.track('saved_item', item.id);
  }

  addRushRun(run: RushRun, fromSync = false): void {
    const { changes } = this.db
      .query('INSERT OR IGNORE INTO rush_run (id, mode, score, missed, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(run.id, run.mode, run.score, JSON.stringify(run.missed), run.createdAt);
    if (changes > 0 && !fromSync) this.track('rush_run', run.id);
  }

  getRushRun(id: string): RushRun | null {
    const r = this.db.query<{ id: string; mode: string; score: number; missed: string; created_at: number }, [string]>('SELECT * FROM rush_run WHERE id = ?').get(id);
    return r ? { id: r.id, mode: r.mode as RushMode, score: r.score, missed: JSON.parse(r.missed) as string[], createdAt: r.created_at } : null;
  }

  rushRuns(limit = 20): RushRun[] {
    return this.db
      .query<{ id: string; mode: string; score: number; missed: string; created_at: number }, [number]>(
        'SELECT * FROM rush_run ORDER BY created_at DESC LIMIT ?',
      )
      .all(limit)
      .map((r) => ({ id: r.id, mode: r.mode as RushMode, score: r.score, missed: JSON.parse(r.missed) as string[], createdAt: r.created_at }));
  }

  bestRushScore(mode: RushMode): number {
    return this.db.query<{ best: number | null }, [string]>('SELECT max(score) AS best FROM rush_run WHERE mode = ?').get(mode)?.best ?? 0;
  }

  getSettings(): Settings {
    const row = this.db.query<{ json: string }, []>("SELECT json FROM settings WHERE key = 'app'").get();
    return { ...DEFAULT_SETTINGS, ...(row ? (JSON.parse(row.json) as Partial<Settings>) : {}) };
  }

  saveSettings(patch: Partial<Settings>, now: number = Date.now()): Settings {
    const next = { ...this.getSettings(), ...patch };
    this.db.query("INSERT OR REPLACE INTO settings (key, json) VALUES ('app', ?)").run(JSON.stringify(next));
    // Last-write-wins needs a time that only moves forward on this device.
    this.setMeta('settingsUpdatedAt', Math.max(now, (this.getMeta<number>('settingsUpdatedAt') ?? 0) + 1));
    this.track('settings', SETTINGS_RECORD_ID);
    return next;
  }

  /** Settings with the time they last changed (0 if never). */
  syncedSettings(): SyncedSettings {
    return { ...this.getSettings(), updatedAt: this.getMeta<number>('settingsUpdatedAt') ?? 0 };
  }

  // ---------- Sync ----------

  /** A local record as a sync change, or null if there's no such record. */
  localChange(collection: SyncCollection, id: string): SyncChange | null {
    switch (collection) {
      case 'settings': {
        const s = this.syncedSettings();
        return s.updatedAt ? settingsChange(s) : null;
      }
      case 'puzzle_attempt': {
        const a = this.getAttempt(id);
        return a ? attemptChange(a) : null;
      }
      case 'rush_run': {
        const r = this.getRushRun(id);
        return r ? rushChange(r) : null;
      }
      case 'saved_item': {
        const i = this.getSavedItem(id);
        return i ? savedChange(i) : null;
      }
      case 'followed_player': {
        const f = this.getFollowed(id);
        return f ? followChange(f) : null;
      }
    }
  }

  /** Changes waiting to be sent, oldest first, with the outbox entries they came from. */
  pendingChanges(limit: number): { seqs: number[]; changes: SyncChange[] } {
    const rows = this.db.query<{ seq: number; collection: string; id: string }, [number]>('SELECT * FROM sync_outbox ORDER BY seq LIMIT ?').all(limit);
    const changes: SyncChange[] = [];
    for (const r of rows) {
      const c = this.localChange(r.collection as SyncCollection, r.id);
      if (c) changes.push(c);
    }
    return { seqs: rows.map((r) => r.seq), changes };
  }

  pendingCount(): number {
    return this.db.query<{ n: number }, []>('SELECT count(*) AS n FROM sync_outbox').get()!.n;
  }

  /** Removes sent outbox entries (only these exact entries: a newer note of the same record stays). */
  clearPending(seqs: number[]): void {
    const del = this.db.query('DELETE FROM sync_outbox WHERE seq = ?');
    this.db.transaction(() => {
      for (const seq of seqs) del.run(seq);
    })();
  }

  /** Queues every record for sending (first sync of a profile, or after the server lost data). */
  trackAll(): void {
    this.db.transaction(() => {
      const ins = this.db.query('INSERT OR IGNORE INTO sync_outbox (collection, id) VALUES (?, ?)');
      if (this.getMeta<number>('settingsUpdatedAt')) ins.run('settings', SETTINGS_RECORD_ID);
      for (const { id } of this.db.query<{ id: string }, []>('SELECT id FROM puzzle_attempt').all()) ins.run('puzzle_attempt', id);
      for (const { id } of this.db.query<{ id: string }, []>('SELECT id FROM rush_run').all()) ins.run('rush_run', id);
      for (const { id } of this.db.query<{ id: string }, []>('SELECT id FROM saved_item').all()) ins.run('saved_item', id);
      for (const { id } of this.db.query<{ id: string }, []>('SELECT id FROM followed_player').all()) ins.run('followed_player', id);
    })();
  }

  /**
   * Applies a change from the server if it beats the local copy (the same rule every device uses).
   * Malformed records are ignored. Returns true if anything changed locally.
   */
  applyIncoming(change: SyncChange): boolean {
    const parsed = parseIncoming(change);
    if (!parsed) return false;
    if (!incomingWins(this.localChange(change.collection, change.id), change)) return false;
    switch (parsed.collection) {
      case 'settings': {
        const { updatedAt, ...settings } = parsed.record;
        this.db.query("INSERT OR REPLACE INTO settings (key, json) VALUES ('app', ?)").run(JSON.stringify({ ...this.getSettings(), ...settings }));
        this.setMeta('settingsUpdatedAt', updatedAt);
        break;
      }
      case 'puzzle_attempt':
        this.addAttempt(parsed.record, true);
        break;
      case 'rush_run':
        this.addRushRun(parsed.record, true);
        break;
      case 'saved_item':
        this.putSavedItem(parsed.record, true);
        break;
      case 'followed_player':
        this.putFollowed(parsed.record, true);
        break;
    }
    return true;
  }

  putGames(games: GameSummary[]): void {
    this.summaries.putGames(games);
  }

  getGame(id: string): GameSummary | null {
    return this.summaries.getGame(id);
  }
}

/** What the review service needs from a store. */
export type ReviewStore = Pick<AppStore, 'getSettings' | 'saveSettings' | 'putGames' | 'getGame'>;

/** One person's data as the services use it: a local profile (AppStore), or an account on the website. */
export type PersonalStore = ReviewStore &
  Pick<
    AppStore,
    | 'followedPlayers'
    | 'getFollowed'
    | 'putFollowed'
    | 'getMeta'
    | 'setMeta'
    | 'addAttempt'
    | 'attempts'
    | 'attemptedPuzzleIds'
    | 'savedItems'
    | 'getSavedItem'
    | 'putSavedItem'
    | 'addRushRun'
    | 'rushRuns'
    | 'bestRushScore'
  >;

/** Games seen in lists, so they can be opened by id. A cache: chess.com has them all. */
export class GameSummaries {
  constructor(private db: Database) {
    db.run(`CREATE TABLE IF NOT EXISTS game_summary (
      id TEXT PRIMARY KEY, end_time INTEGER NOT NULL, json TEXT NOT NULL)`);
  }

  putGames(games: GameSummary[]): void {
    const stmt = this.db.query('INSERT OR REPLACE INTO game_summary (id, end_time, json) VALUES (?, ?, ?)');
    this.db.transaction(() => {
      for (const g of games) stmt.run(g.id, g.endTime, JSON.stringify(g));
    })();
  }

  getGame(id: string): GameSummary | null {
    const row = this.db.query<{ json: string }, [string]>('SELECT json FROM game_summary WHERE id = ?').get(id);
    return row ? (JSON.parse(row.json) as GameSummary) : null;
  }
}

export interface HttpCacheEntry {
  json: unknown;
  fetchedAt: number;
  /** The source's name for this version, to ask whether it has changed. */
  etag: string | null;
}

/** Cached JSON responses by URL (chess.com API). */
export class HttpCache {
  constructor(private db: Database) {
    db.run('CREATE TABLE IF NOT EXISTS http_cache (url TEXT PRIMARY KEY, json TEXT NOT NULL, fetched_at INTEGER NOT NULL)');
    // Databases from before December 2026 don't have it.
    if (!db.query<{ name: string }, []>('PRAGMA table_info(http_cache)').all().some((c) => c.name === 'etag')) db.run('ALTER TABLE http_cache ADD COLUMN etag TEXT');
  }

  get(url: string): HttpCacheEntry | null {
    const row = this.db
      .query<{ json: string; fetched_at: number; etag: string | null }, [string]>('SELECT json, fetched_at, etag FROM http_cache WHERE url = ?')
      .get(url);
    return row ? { json: JSON.parse(row.json), fetchedAt: row.fetched_at, etag: row.etag } : null;
  }

  put(url: string, json: unknown, fetchedAt: number, etag: string | null = null): void {
    this.db.query('INSERT OR REPLACE INTO http_cache (url, json, fetched_at, etag) VALUES (?, ?, ?, ?)').run(url, JSON.stringify(json), fetchedAt, etag);
  }

  /** What's stored was still current at `fetchedAt`. */
  confirm(url: string, fetchedAt: number): void {
    this.db.query('UPDATE http_cache SET fetched_at = ? WHERE url = ?').run(fetchedAt, url);
  }

  /**
   * Keeps the cache database under `maxBytes`: drops the entries fetched longest ago, and the game
   * summaries written longest ago with them (each rewrite gives a row a new, higher rowid).
   */
  prune(maxBytes: number): void {
    const pragma = (name: string) => Object.values(this.db.query<Record<string, number>, []>(`PRAGMA ${name}`).get()!)[0]!;
    const used = () => (pragma('page_count') - pragma('freelist_count')) * pragma('page_size');
    for (let i = 0; i < 40 && used() > maxBytes; i++) {
      this.db.run('DELETE FROM http_cache WHERE url IN (SELECT url FROM http_cache ORDER BY fetched_at LIMIT (SELECT count(*) / 10 + 1 FROM http_cache))');
      this.db.run('DELETE FROM game_summary WHERE rowid IN (SELECT rowid FROM game_summary ORDER BY rowid LIMIT (SELECT count(*) / 10 + 1 FROM game_summary))');
    }
  }
}
