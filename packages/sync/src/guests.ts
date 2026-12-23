// People using the website without an account. A random cookie stands in for one: their puzzles,
// saved lines and follows are kept under it, and can be moved into an account later.
import type { Database } from 'bun:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import type { SyncStore } from './store.ts';

export const GUEST_COOKIE = 'guest';
/** Records a guest may store. An account may hold far more. */
export const MAX_GUEST_RECORDS = 5_000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A guest nobody has come back to for this long is deleted. The privacy policy says so too. */
export const GUEST_TTL_MS = 90 * DAY_MS;
const COOKIE_MAX_AGE_S = GUEST_TTL_MS / 1000;

export class Guests {
  constructor(
    private db: Database,
    private store: SyncStore,
    private secure: boolean,
    private now: () => number = Date.now,
  ) {
    db.run('CREATE TABLE IF NOT EXISTS guest (id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL)');
  }

  /** The id records are stored under. A hash, so the database alone doesn't let anyone in. */
  private static idFor(token: string): string {
    return `guest:${createHash('sha256').update(token).digest('hex')}`;
  }

  private cookie(token: string, maxAge: number): string {
    return `${GUEST_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${this.secure ? '; Secure' : ''}`;
  }

  create(): { id: string; cookie: string } {
    const token = randomBytes(32).toString('base64url');
    const id = Guests.idFor(token);
    this.db.query('INSERT INTO guest (id, seen_at) VALUES (?, ?)').run(id, this.now());
    return { id, cookie: this.cookie(token, COOKIE_MAX_AGE_S) };
  }

  /** The guest a request belongs to. `cookie` is set when theirs should be renewed (about once a day). */
  find(req: Request): { id: string; cookie?: string } | null {
    const token = req.headers.get('cookie')?.match(/(?:^|;\s*)guest=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1];
    if (!token) return null;
    const id = Guests.idFor(token);
    const row = this.db.query<{ seen_at: number }, [string]>('SELECT seen_at FROM guest WHERE id = ?').get(id);
    if (!row) return null;
    if (this.now() - row.seen_at < DAY_MS) return { id };
    this.db.query('UPDATE guest SET seen_at = ? WHERE id = ?').run(this.now(), id);
    return { id, cookie: this.cookie(token, COOKIE_MAX_AGE_S) };
  }

  /** Deletes a guest and their data; returns the cookie that clears theirs. */
  remove(id: string): string {
    this.db.query('DELETE FROM guest WHERE id = ?').run(id);
    this.store.deleteUser(id);
    return this.cookie('', 0);
  }

  removeExpired(): number {
    const old = this.db.query<{ id: string }, [number]>('SELECT id FROM guest WHERE seen_at < ?').all(this.now() - GUEST_TTL_MS);
    for (const { id } of old) this.remove(id);
    return old.length;
  }
}
