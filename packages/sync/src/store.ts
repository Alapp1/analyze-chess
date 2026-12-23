// Per-user record storage for sync. Records are opaque JSON envelopes; the server only applies
// the conflict rule (core `incomingWins`) and numbers accepted changes per user.
import { incomingWins, SYNC_LIMITS, type SyncChange, type SyncRequest, type SyncResponse } from '@app/core';
import type { Database } from 'bun:sqlite';

/** Records one user may store, tombstones included. Generous for real use, bounded against abuse. */
export const MAX_RECORDS_PER_USER = 200_000;

export class SyncQuotaError extends Error {}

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

export class SyncStore {
  constructor(private db: Database) {
    db.run(`CREATE TABLE IF NOT EXISTS sync_record (
      user_id TEXT NOT NULL, collection TEXT NOT NULL, id TEXT NOT NULL,
      seq INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL, json TEXT NOT NULL,
      PRIMARY KEY (user_id, collection, id))`);
    db.run('CREATE INDEX IF NOT EXISTS sync_record_seq ON sync_record (user_id, seq)');
  }

  /** Applies a device's changes, then returns what changed after its cursor (plus the winners of any it lost). One transaction. */
  sync(userId: string, req: SyncRequest, limit: number = SYNC_LIMITS.changesPerRequest): SyncResponse {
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
        if (!row && ++count > MAX_RECORDS_PER_USER) throw new SyncQuotaError('record limit reached');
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

  count(userId: string): number {
    return this.db.query<{ n: number }, [string]>('SELECT count(*) AS n FROM sync_record WHERE user_id = ?').get(userId)!.n;
  }

  /** Removes everything for a user (account deletion). */
  deleteUser(userId: string): void {
    this.db.query('DELETE FROM sync_record WHERE user_id = ?').run(userId);
  }
}
