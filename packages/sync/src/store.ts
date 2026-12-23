// Per-user record storage for sync. Records are opaque JSON envelopes; the server only applies
// the conflict rule (core `incomingWins`) and numbers accepted changes per user.
import { incomingWins, parseSyncRequest, SYNC_LIMITS, type SyncChange, type SyncCollection, type SyncRequest, type SyncResponse } from '@app/core';
import type { Database } from 'bun:sqlite';

/** Records one user may store, tombstones included. Generous for real use, bounded against abuse. */
export const MAX_RECORDS_PER_USER = 200_000;

export class SyncQuotaError extends Error {}

/** Finished analyses kept per account; the oldest go first. About 11 KB each. */
export const MAX_ANALYSES_PER_USER = 500;
/** Largest analysis kept, compressed. A very long game comes to about 50 KB. */
export const MAX_ANALYSIS_BYTES = 100 * 1024;

/** What lists need to know about a stored analysis. */
export interface AnalysisInfo {
  gameId: string;
  /** The analysis's own key: engine, settings, labeling version and moves. */
  key: string;
  accuracy: { white: number | null; black: number | null };
}

interface Row {
  collection: string;
  id: string;
  seq: number;
  updated_at: number;
  deleted: number;
  json: string;
}

const toChange = (r: Row): SyncChange => ({
  collection: r.collection as SyncChange['collection'],
  id: r.id,
  updatedAt: r.updated_at,
  deleted: r.deleted === 1,
  data: JSON.parse(r.json) as Record<string, unknown>,
});

/** A device was mid-sync while its account was deleted. */
export class AccountDeletedError extends Error {}

export class SyncStore {
  /** Accounts deleted since the service started, so a sync already under way can't write records back. */
  private deleted = new Set<string>();

  constructor(private db: Database) {
    db.run(`CREATE TABLE IF NOT EXISTS sync_record (
      user_id TEXT NOT NULL, collection TEXT NOT NULL, id TEXT NOT NULL,
      seq INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL, json TEXT NOT NULL,
      PRIMARY KEY (user_id, collection, id))`);
    db.run('CREATE INDEX IF NOT EXISTS sync_record_seq ON sync_record (user_id, seq)');
    // Small per-person values of the website that don't sync, e.g. when the feed was last seen.
    db.run('CREATE TABLE IF NOT EXISTS user_meta (user_id TEXT NOT NULL, key TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (user_id, key))');
    // Finished analyses from the website, so an account's other browsers needn't repeat them.
    db.run(`CREATE TABLE IF NOT EXISTS account_analysis (
      user_id TEXT NOT NULL, game_id TEXT NOT NULL, key TEXT NOT NULL, accuracy TEXT NOT NULL,
      gzip BLOB NOT NULL, saved_at INTEGER NOT NULL, PRIMARY KEY (user_id, game_id))`);
  }

  /** Applies a device's changes, then returns what changed after its cursor (plus the winners of any it lost). One transaction. */
  sync(userId: string, req: SyncRequest, limit: number = SYNC_LIMITS.changesPerRequest, maxRecords = MAX_RECORDS_PER_USER): SyncResponse {
    if (this.deleted.has(userId)) throw new AccountDeletedError();
    return this.db.transaction(() => {
      const get = this.db.query<Row, [string, string, string]>('SELECT * FROM sync_record WHERE user_id = ? AND collection = ? AND id = ?');
      const put = this.db.query(
        'INSERT OR REPLACE INTO sync_record (user_id, collection, id, seq, updated_at, deleted, json) VALUES (?, ?, ?, ?, ?, ?, ?)',
      );
      let seq = this.db.query<{ s: number | null }, [string]>('SELECT max(seq) AS s FROM sync_record WHERE user_id = ?').get(userId)?.s ?? 0;
      let count = this.count(userId);
      // Changes that lost to a newer copy: send the winner back so the device corrects itself
      // (the winner may be older than the device's cursor and wouldn't come back otherwise).
      const lost: SyncChange[] = [];
      for (const c of req.changes) {
        const row = get.get(userId, c.collection, c.id);
        if (!incomingWins(row ? toChange(row) : null, c)) {
          const same = row && row.updated_at === c.updatedAt && (row.deleted === 1) === c.deleted && row.json === JSON.stringify(c.data);
          if (row && !same && row.seq <= req.cursor) lost.push(toChange(row));
          continue;
        }
        if (!row && ++count > maxRecords) throw new SyncQuotaError('record limit reached');
        put.run(userId, c.collection, c.id, ++seq, c.updatedAt, c.deleted ? 1 : 0, JSON.stringify(c.data));
      }
      const rows = this.db
        .query<Row, [string, number, number]>('SELECT * FROM sync_record WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?')
        .all(userId, req.cursor, limit + 1);
      const more = rows.length > limit;
      const page = rows.slice(0, limit);
      return { cursor: page.at(-1)?.seq ?? Math.min(req.cursor, seq), changes: [...lost, ...page.map(toChange)], more };
    })();
  }

  /** One collection of a user's records, tombstones included, oldest change first. */
  records(userId: string, collection: SyncCollection): SyncChange[] {
    return this.db.query<Row, [string, string]>('SELECT * FROM sync_record WHERE user_id = ? AND collection = ? ORDER BY seq').all(userId, collection).map(toChange);
  }

  record(userId: string, collection: SyncCollection, id: string): SyncChange | null {
    const row = this.db.query<Row, [string, string, string]>('SELECT * FROM sync_record WHERE user_id = ? AND collection = ? AND id = ?').get(userId, collection, id);
    return row ? toChange(row) : null;
  }

  /** Stores changes made on the website, checked and numbered like a device's, so devices pick them up. */
  put(userId: string, changes: SyncChange[], maxRecords?: number): void {
    const { changes: checked } = parseSyncRequest({ cursor: 0, changes });
    this.sync(userId, { cursor: Number.MAX_SAFE_INTEGER, changes: checked }, 1, maxRecords);
  }

  getMeta<T>(userId: string, key: string): T | null {
    const row = this.db.query<{ json: string }, [string, string]>('SELECT json FROM user_meta WHERE user_id = ? AND key = ?').get(userId, key);
    return row ? (JSON.parse(row.json) as T) : null;
  }

  setMeta(userId: string, key: string, value: unknown): void {
    if (this.deleted.has(userId)) throw new AccountDeletedError();
    this.db.query('INSERT OR REPLACE INTO user_meta (user_id, key, json) VALUES (?, ?, ?)').run(userId, key, JSON.stringify(value));
  }

  /** Keeps one analysis per game, the latest. False if it's too large. */
  putAnalysis(userId: string, info: AnalysisInfo, analysis: unknown, now = Date.now(), max = MAX_ANALYSES_PER_USER): boolean {
    if (this.deleted.has(userId)) throw new AccountDeletedError();
    const gzip = Bun.gzipSync(JSON.stringify(analysis));
    if (gzip.byteLength > MAX_ANALYSIS_BYTES) return false;
    this.db.transaction(() => {
      this.db
        .query('INSERT OR REPLACE INTO account_analysis (user_id, game_id, key, accuracy, gzip, saved_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(userId, info.gameId, info.key, JSON.stringify(info.accuracy), gzip, now);
      this.db
        .query('DELETE FROM account_analysis WHERE user_id = ? AND game_id NOT IN (SELECT game_id FROM account_analysis WHERE user_id = ? ORDER BY saved_at DESC, rowid DESC LIMIT ?)')
        .run(userId, userId, max);
    })();
    return true;
  }

  getAnalysis(userId: string, gameId: string): unknown {
    const row = this.db.query<{ gzip: Uint8Array<ArrayBuffer> }, [string, string]>('SELECT gzip FROM account_analysis WHERE user_id = ? AND game_id = ?').get(userId, gameId);
    return row ? JSON.parse(new TextDecoder().decode(Bun.gunzipSync(row.gzip))) : null;
  }

  analyses(userId: string): AnalysisInfo[] {
    return this.db
      .query<{ game_id: string; key: string; accuracy: string }, [string]>('SELECT game_id, key, accuracy FROM account_analysis WHERE user_id = ?')
      .all(userId)
      .map((r) => ({ gameId: r.game_id, key: r.key, accuracy: JSON.parse(r.accuracy) as AnalysisInfo['accuracy'] }));
  }

  count(userId: string): number {
    return this.db.query<{ n: number }, [string]>('SELECT count(*) AS n FROM sync_record WHERE user_id = ?').get(userId)!.n;
  }

  /** Removes everything for a user (account deletion). */
  deleteUser(userId: string): void {
    this.deleted.add(userId);
    this.db.query('DELETE FROM sync_record WHERE user_id = ?').run(userId);
    this.db.query('DELETE FROM user_meta WHERE user_id = ?').run(userId);
    this.db.query('DELETE FROM account_analysis WHERE user_id = ?').run(userId);
  }
}
