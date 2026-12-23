import { Database } from 'bun:sqlite';
import { DEFAULT_SETTINGS, type GameSummary, type PuzzleAttempt, type RushMode, type RushRun, type SavedItem, type Settings } from '@app/core';

export function openDb(path: string): Database {
  const db = new Database(path, { create: true });
  db.run('PRAGMA journal_mode = WAL');
  db.run('PRAGMA busy_timeout = 2000');
  return db;
}

/**
 * Settings, game summaries, puzzle attempts, rush runs and saved items.
 * Personal records follow the sync-ready rules in scope.md: client UUIDs, timestamps, and an
 * append-only attempt log the rating is derived from.
 */
export class AppStore {
  constructor(private db: Database) {
    db.run('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, json TEXT NOT NULL)');
    db.run(`CREATE TABLE IF NOT EXISTS game_summary (
      id TEXT PRIMARY KEY, end_time INTEGER NOT NULL, json TEXT NOT NULL)`);
    db.run(`CREATE TABLE IF NOT EXISTS puzzle_attempt (
      id TEXT PRIMARY KEY, puzzle_id TEXT NOT NULL, mode TEXT NOT NULL, solved INTEGER NOT NULL,
      puzzle_rating INTEGER NOT NULL, puzzle_rd INTEGER NOT NULL, created_at INTEGER NOT NULL)`);
    db.run(`CREATE TABLE IF NOT EXISTS saved_item (
      id TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER)`);
    db.run(`CREATE TABLE IF NOT EXISTS rush_run (
      id TEXT PRIMARY KEY, mode TEXT NOT NULL, score INTEGER NOT NULL, missed TEXT NOT NULL, created_at INTEGER NOT NULL)`);
  }

  /** Appends an attempt. Re-sending the same id is a no-op (safe to retry or sync). */
  addAttempt(a: PuzzleAttempt): void {
    this.db
      .query('INSERT OR IGNORE INTO puzzle_attempt (id, puzzle_id, mode, solved, puzzle_rating, puzzle_rd, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(a.id, a.puzzleId, a.mode, a.solved ? 1 : 0, a.puzzleRating, a.puzzleRd, a.createdAt);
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

  putSavedItem(item: SavedItem): void {
    this.db
      .query('INSERT OR REPLACE INTO saved_item (id, json, updated_at, deleted_at) VALUES (?, ?, ?, ?)')
      .run(item.id, JSON.stringify(item), item.updatedAt, item.deletedAt ?? null);
  }

  addRushRun(run: RushRun): void {
    this.db
      .query('INSERT OR IGNORE INTO rush_run (id, mode, score, missed, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(run.id, run.mode, run.score, JSON.stringify(run.missed), run.createdAt);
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

  saveSettings(patch: Partial<Settings>): Settings {
    const next = { ...this.getSettings(), ...patch };
    this.db.query("INSERT OR REPLACE INTO settings (key, json) VALUES ('app', ?)").run(JSON.stringify(next));
    return next;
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
}

/** Cached JSON responses by URL (chess.com API). */
export class HttpCache {
  constructor(private db: Database) {
    db.run('CREATE TABLE IF NOT EXISTS http_cache (url TEXT PRIMARY KEY, json TEXT NOT NULL, fetched_at INTEGER NOT NULL)');
  }

  get(url: string): HttpCacheEntry | null {
    const row = this.db
      .query<{ json: string; fetched_at: number }, [string]>('SELECT json, fetched_at FROM http_cache WHERE url = ?')
      .get(url);
    return row ? { json: JSON.parse(row.json), fetchedAt: row.fetched_at } : null;
  }

  put(url: string, json: unknown, fetchedAt: number): void {
    this.db.query('INSERT OR REPLACE INTO http_cache (url, json, fetched_at) VALUES (?, ?, ?)').run(url, JSON.stringify(json), fetchedAt);
  }
}
