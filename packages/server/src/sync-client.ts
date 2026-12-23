// Background sync between the active account profile and the hosted sync service.
//
// A round: send up to 500 outbox changes with the last cursor, apply what comes back (same
// conflict rule as the server), clear the sent outbox entries, and repeat while either side has
// more. Runs shortly after local changes, and whenever the app is opened or returned to
// (the web app asks). The slow timer only retries what couldn't be sent: a frequent one would keep the
// server from ever resting.
import { SYNC_LIMITS, type SyncResponse, type SyncStatus } from '@app/core';
import type { AppStore } from './db.ts';

export const SYNC_DEBOUNCE_MS = 2000;
export const SYNC_INTERVAL_MS = 30 * 60 * 1000;

export class SyncAuthError extends Error {}

export interface SyncClientOptions {
  store: AppStore;
  /** The sync service's base URL. */
  baseUrl: string;
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
  /** Set false in tests to drive syncs by hand. */
  timers?: boolean;
}

export class SyncClient {
  private token: string | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private fetchFn: NonNullable<SyncClientOptions['fetch']>;
  private now: () => number;
  status: SyncStatus = { state: 'off' };
  /** Called when the server rejects the token (expired, revoked, or signed out elsewhere). */
  onAuthLost?: () => void;

  constructor(private opts: SyncClientOptions) {
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
    this.now = opts.now ?? Date.now;
  }

  /** Starts syncing the active profile with this token (null stops). */
  start(token: string | null): void {
    this.stop();
    this.token = token;
    if (!token) {
      this.status = { state: 'off' };
      return;
    }
    this.status = { state: 'idle', lastSyncedAt: this.opts.store.getMeta<number>('syncLastAt') ?? null, pending: this.opts.store.pendingCount() };
    this.opts.store.onChange = () => this.schedule();
    if (this.opts.timers !== false) {
      this.interval = setInterval(() => void this.syncNow().catch(() => {}), SYNC_INTERVAL_MS);
      void this.syncNow().catch(() => {});
    }
  }

  stop(): void {
    if (this.debounce) clearTimeout(this.debounce);
    if (this.interval) clearInterval(this.interval);
    this.debounce = this.interval = null;
    this.opts.store.onChange = undefined;
    this.token = null;
  }

  /** Syncs a moment after local changes settle. */
  schedule(): void {
    if (!this.token || this.opts.timers === false) return;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.syncNow().catch(() => {}), SYNC_DEBOUNCE_MS);
  }

  /** Runs a sync now (or joins the one running, then runs again so nothing is missed). */
  async syncNow(): Promise<SyncStatus> {
    if (!this.token) return this.status;
    if (this.running) {
      this.again = true;
      await this.running;
      return this.status;
    }
    this.running = this.rounds().finally(() => (this.running = null));
    await this.running;
    if (this.again) {
      this.again = false;
      return this.syncNow();
    }
    return this.status;
  }

  private async rounds(): Promise<void> {
    const store = this.opts.store;
    this.status = { state: 'syncing', lastSyncedAt: store.getMeta<number>('syncLastAt') ?? null, pending: store.pendingCount() };
    try {
      for (let i = 0; i < 1000; i++) {
        const cursor = store.getMeta<number>('syncCursor') ?? 0;
        const { seqs, changes } = store.pendingChanges(SYNC_LIMITS.changesPerRequest);
        const res = await this.post({ cursor, changes });
        if (res.cursor < cursor) {
          // The server knows less than we thought (restored from a backup): send everything again.
          store.trackAll();
          store.setMeta('syncCursor', 0);
          continue;
        }
        store.personal.transaction(() => {
          for (const c of res.changes) store.applyIncoming(c);
          store.clearPending(seqs);
          store.setMeta('syncCursor', res.cursor);
        })();
        if (!res.more && store.pendingCount() === 0) break;
      }
      store.setMeta('syncLastAt', this.now());
      this.status = { state: 'idle', lastSyncedAt: this.now(), pending: store.pendingCount() };
    } catch (err) {
      if (err instanceof SyncAuthError) {
        this.status = { state: 'signed-out' };
        this.stop();
        this.onAuthLost?.();
      } else {
        this.status = { state: 'error', message: err instanceof Error ? err.message : String(err), lastSyncedAt: store.getMeta<number>('syncLastAt') ?? null, pending: store.pendingCount() };
      }
      throw err;
    }
  }

  private async post(body: object): Promise<SyncResponse> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.opts.baseUrl}/api/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error("Can't reach the sync service (offline?). Changes are kept and sent later.");
    }
    if (res.status === 401) throw new SyncAuthError('signed out');
    if (!res.ok) throw new Error(`The sync service returned ${res.status}.`);
    return (await res.json()) as SyncResponse;
  }
}
