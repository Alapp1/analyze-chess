// Things the website keeps for an account besides the synced records: finished reviews, pasted games
// and an unfinished Climb run. They only travel between browsers, so they aren't part of the sync
// protocol, and what's in them is up to the web app. Stored compressed, with a limit per account.
import type { Database } from 'bun:sqlite';

export const KEPT_KINDS = ['game', 'accuracy', 'imported', 'climb'] as const;
export type KeptKind = (typeof KEPT_KINDS)[number];

/** Per account, compressed: roughly a thousand or more reviews. Beyond it, the oldest reviews go first. */
export const MAX_KEPT_BYTES = 20 * 1024 * 1024;
/** Largest single value, before compression. */
export const MAX_KEPT_VALUE_BYTES = 1024 * 1024;
export const MAX_KEPT_KEY_LENGTH = 300;
/** Counted for every row, so that many tiny values can't get around the limit. */
const ROW_BYTES = 100;

export class KeptQuotaError extends Error {}

export class KeptStore {
  constructor(
    private db: Database,
    private maxBytes = MAX_KEPT_BYTES,
  ) {
    db.run(`CREATE TABLE IF NOT EXISTS kept (
      user_id TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL,
      at INTEGER NOT NULL, size INTEGER NOT NULL, body BLOB NOT NULL,
      PRIMARY KEY (user_id, kind, key))`);
  }

  get(userId: string, kind: KeptKind, key: string): unknown {
    const row = this.db.query<{ body: Uint8Array<ArrayBuffer> }, [string, string, string]>('SELECT body FROM kept WHERE user_id = ? AND kind = ? AND key = ?').get(userId, kind, key);
    return row ? unpack(row.body) : null;
  }

  /** Everything of one kind, by key. For small values only. */
  all(userId: string, kind: KeptKind): Record<string, unknown> {
    const rows = this.db.query<{ key: string; body: Uint8Array<ArrayBuffer> }, [string, string]>('SELECT key, body FROM kept WHERE user_id = ? AND kind = ?').all(userId, kind);
    return Object.fromEntries(rows.map((r) => [r.key, unpack(r.body)]));
  }

  /** `at` is when the value was made. An older value never replaces a newer one, in whatever order they arrive. */
  put(userId: string, kind: KeptKind, key: string, value: unknown, at = Date.now()): void {
    const body = Bun.gzipSync(JSON.stringify(value));
    this.db.transaction(() => {
      this.db
        .query(
          `INSERT INTO kept (user_id, kind, key, at, size, body) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT DO UPDATE SET at = excluded.at, size = excluded.size, body = excluded.body WHERE excluded.at >= kept.at`,
        )
        .run(userId, kind, key, at, body.byteLength + key.length + ROW_BYTES, body);
      let over = this.bytes(userId) - this.maxBytes;
      if (over <= 0) return;
      const reviews = this.db.query<{ key: string; size: number }, [string]>("SELECT key, size FROM kept WHERE user_id = ? AND kind = 'game' ORDER BY at, rowid").all(userId);
      for (const r of reviews) {
        if (over <= 0) break;
        this.db.query("DELETE FROM kept WHERE user_id = ? AND kind = 'game' AND key = ?").run(userId, r.key);
        over -= r.size;
      }
      if (over > 0) throw new KeptQuotaError('account storage is full'); // undoes the insert
    })();
  }

  bytes(userId: string): number {
    return this.db.query<{ n: number | null }, [string]>('SELECT sum(size) AS n FROM kept WHERE user_id = ?').get(userId)?.n ?? 0;
  }

  deleteUser(userId: string): void {
    this.db.query('DELETE FROM kept WHERE user_id = ?').run(userId);
  }
}

const unpack = (body: Uint8Array<ArrayBuffer>): unknown => JSON.parse(new TextDecoder().decode(Bun.gunzipSync(body)));
