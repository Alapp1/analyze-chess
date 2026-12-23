// Profiles: each profile's personal data lives in its own database under <data dir>/profiles/,
// so switching profiles or signing out never mixes data. The shared app database keeps caches,
// the list of profiles on this device, and which one is active.
//
// The guest profile stays on this device. An account profile syncs with the hosted service: the
// app signs in through the browser (see sync/src/app-auth.ts) and keeps a device token in the
// profile's own database.
import {
  attemptChange,
  followChange,
  GUEST_PROFILE,
  rushChange,
  savedChange,
  type GuestData,
  type Profile,
  type Session,
  type SessionService,
} from '@app/core';
import type { Database } from 'bun:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { AppStore, openDb, PERSONAL_TABLES } from './db.ts';
import { SyncClient } from './sync-client.ts';

/** A pending browser sign-in expires after this long. */
export const SIGN_IN_TTL_MS = 10 * 60 * 1000;

export class SignInError extends Error {}

interface AccountMeta {
  userId: string;
  email: string;
  name: string;
}

export interface ProfileManagerOptions {
  shared: Database;
  store: AppStore;
  /** Where profile databases go; null keeps them in memory (tests). */
  dir: string | null;
  /** The hosted sync service, e.g. http://localhost:4400. */
  syncUrl: string;
  /** This server's port, for the sign-in callback (http://127.0.0.1:<port>/auth/callback). */
  port: number;
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
  /** Set false in tests to sync by hand. */
  syncTimers?: boolean;
}

const LOOPBACK_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
const accountProfileId = (userId: string) => `acct-${userId.replace(/[^A-Za-z0-9_-]/g, '') || createHash('sha256').update(userId).digest('hex').slice(0, 24)}`;

export class ProfileManager implements SessionService {
  private profile: Profile | null = null;
  private dbs = new Map<string, Database>();
  private pending = new Map<string, { verifier: string; returnTo: string; expires: number }>();
  private fetchFn: NonNullable<ProfileManagerOptions['fetch']>;
  private now: () => number;
  readonly sync: SyncClient;

  constructor(private opts: ProfileManagerOptions) {
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
    this.now = opts.now ?? Date.now;
    this.sync = new SyncClient({ store: opts.store, baseUrl: opts.syncUrl, fetch: this.fetchFn, now: this.now, timers: opts.syncTimers });
    // The token stopped working: keep the profile (its data is still here), stop syncing until sign-in.
    this.sync.onAuthLost = () => this.opts.store.setMeta('syncToken', null);
    const { shared } = opts;
    shared.run('CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    shared.run('CREATE TABLE IF NOT EXISTS profile (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL)');
    const active = shared.query<{ value: string }, []>("SELECT value FROM app_meta WHERE key = 'activeProfile'").get()?.value;
    const known = active === GUEST_PROFILE.id ? GUEST_PROFILE : active ? this.registered(active) : null;
    if (known) this.activate(known);
  }

  private registered(id: string): Profile | null {
    const row = this.opts.shared.query<{ id: string; kind: string; name: string }, [string]>('SELECT * FROM profile WHERE id = ?').get(id);
    return row ? { id: row.id, kind: row.kind as Profile['kind'], name: row.name } : null;
  }

  /** A profile's database, opened once and kept open. */
  private dbFor(id: string): Database {
    let db = this.dbs.get(id);
    if (!db) {
      if (this.opts.dir) {
        mkdirSync(this.opts.dir, { recursive: true });
        db = openDb(join(this.opts.dir, `${id}.db`));
      } else {
        db = openDb(':memory:');
      }
      this.dbs.set(id, db);
    }
    return db;
  }

  private activate(profile: Profile): void {
    if (this.profile?.id !== profile.id) {
      this.sync.stop();
      this.opts.store.switchProfile(this.dbFor(profile.id));
      this.profile = profile;
      this.opts.shared.query("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('activeProfile', ?)").run(profile.id);
    }
    this.sync.start(profile.kind === 'account' ? this.opts.store.getMeta<string>('syncToken') : null);
  }

  async session(): Promise<Session> {
    if (!this.profile) return { profile: null };
    if (this.profile.kind !== 'account') return { profile: this.profile };
    const meta = this.opts.store.getMeta<AccountMeta>('account');
    return {
      profile: this.profile,
      account: { email: meta?.email ?? this.profile.name, name: meta?.name ?? '', sync: this.sync.status, manageUrl: `${this.opts.syncUrl}/account` },
      guestData: this.guestDataNotInAccount(),
    };
  }

  async continueAsGuest(): Promise<Session> {
    this.activate(GUEST_PROFILE);
    return this.session();
  }

  // ---------- Signing in through the browser ----------

  private get redirectUri(): string {
    return `http://127.0.0.1:${this.opts.port}/auth/callback`;
  }

  async signIn(returnTo: string): Promise<{ url: string }> {
    if (typeof returnTo !== 'string' || !LOOPBACK_ORIGIN.test(returnTo)) throw new SignInError('returnTo must be this app’s address');
    const now = this.now();
    for (const [k, v] of this.pending) if (v.expires < now) this.pending.delete(k);
    const verifier = randomBytes(32).toString('base64url');
    const state = randomBytes(16).toString('base64url');
    this.pending.set(state, { verifier, returnTo, expires: now + SIGN_IN_TTL_MS });
    const url = new URL('/app-login', this.opts.syncUrl);
    url.searchParams.set('redirect_uri', this.redirectUri);
    url.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
    url.searchParams.set('state', state);
    return { url: url.toString() };
  }

  /**
   * The browser came back to /auth/callback. Exchanges the code, switches to the account profile
   * and starts syncing. Returns where to send the browser next.
   */
  async completeSignIn(params: URLSearchParams): Promise<string> {
    const state = params.get('state') ?? '';
    const pending = this.pending.get(state);
    this.pending.delete(state);
    if (!pending || pending.expires < this.now()) throw new SignInError('This sign-in link has expired. Start again from Settings.');
    if (params.get('error')) return `${pending.returnTo}/settings?account=cancelled`;
    const code = params.get('code');
    if (!code) throw new SignInError('The sign-in didn’t return a code.');

    const res = await this.fetchFn(`${this.opts.syncUrl}/api/app-auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: pending.verifier, redirect_uri: this.redirectUri }),
    }).catch(() => {
      throw new SignInError('Can’t reach the sync service.');
    });
    const body = (await res.json().catch(() => ({}))) as { token?: string; user?: AccountMeta & { id: string }; error?: string };
    if (!res.ok || !body.token || !body.user) throw new SignInError(body.error ?? 'Signing in failed.');

    const profile: Profile = { id: accountProfileId(body.user.id), kind: 'account', name: body.user.email };
    this.opts.shared.query('INSERT OR REPLACE INTO profile (id, kind, name) VALUES (?, ?, ?)').run(profile.id, profile.kind, profile.name);
    // Store the token in the account's own database before syncing starts.
    const db = this.dbFor(profile.id);
    const accountStore = new AppStore(db, this.opts.shared);
    const firstTime = accountStore.getMeta<string>('account') === null;
    accountStore.setMeta('account', { userId: body.user.id, email: body.user.email, name: body.user.name });
    accountStore.setMeta('syncToken', body.token);
    if (firstTime) accountStore.trackAll();
    if (this.profile?.id === profile.id) this.profile = null; // re-activate so sync restarts with the new token
    this.activate(profile);
    // Pull the account's data before showing the app, so e.g. its chess.com username is already set.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.sync.syncNow().catch(() => {}), new Promise((r) => (timer = setTimeout(r, 8000)))]);
    clearTimeout(timer);
    return `${pending.returnTo}/settings?account=connected`;
  }

  /** Signs this device out (revoking its token) and switches to the guest profile. */
  async signOut(): Promise<Session> {
    if (this.profile?.kind === 'account') {
      const token = this.opts.store.getMeta<string>('syncToken');
      this.sync.stop();
      if (token) {
        await this.fetchFn(`${this.opts.syncUrl}/api/auth/sign-out`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: '{}',
        }).catch(() => {}); // offline: the token just expires
      }
      this.opts.store.setMeta('syncToken', null);
    }
    return this.continueAsGuest();
  }

  async syncNow(): Promise<Session> {
    await this.sync.syncNow().catch(() => {}); // the status carries the error
    return this.session();
  }

  // ---------- Guest data ----------

  /** The guest profile's store, read without switching to it. */
  private guestStore(): AppStore | null {
    const onDisk = !!this.opts.dir && existsSync(join(this.opts.dir, `${GUEST_PROFILE.id}.db`));
    if (!onDisk && !this.dbs.has(GUEST_PROFILE.id)) return null;
    return new AppStore(this.dbFor(GUEST_PROFILE.id), this.opts.shared);
  }

  /** Guest records the account doesn't have yet (null when there are none). */
  private guestDataNotInAccount(): GuestData | null {
    const guest = this.guestStore();
    if (!guest) return null;
    const acct = this.opts.store;
    const counts: GuestData = {
      puzzles: guest.attempts().filter((a) => !acct.getAttempt(a.id)).length,
      rushRuns: guest.rushRuns(100_000).filter((r) => !acct.getRushRun(r.id)).length,
      saved: guest.savedItems().filter((i) => !i.deletedAt && !acct.getSavedItem(i.id)).length,
      follows: guest.followedPlayers().filter((f) => !f.deletedAt && !acct.getFollowed(f.id)).length,
    };
    return counts.puzzles + counts.rushRuns + counts.saved + counts.follows > 0 ? counts : null;
  }

  async importGuestData(): Promise<Session> {
    if (this.profile?.kind !== 'account') throw new SignInError('Sign in to an account first.');
    const guest = this.guestStore();
    if (guest) {
      const changes = [
        ...guest.attempts().map(attemptChange),
        ...guest.rushRuns(100_000).map(rushChange),
        ...guest.savedItems().map(savedChange),
        ...guest.followedPlayers().map(followChange),
      ];
      // Same merge rule as sync; anything taken is queued to upload. Re-importing adds nothing new.
      this.opts.store.personal.transaction(() => {
        for (const c of changes) if (this.opts.store.applyIncoming(c)) this.opts.store.markChanged(c.collection, c.id);
      })();
      this.sync.schedule();
    }
    return this.session();
  }

  close(): void {
    this.sync.stop();
    for (const db of this.dbs.values()) db.close();
  }
}

/**
 * One-time move of personal data from the shared database (before profiles existed) into the
 * guest profile, which becomes active. The old tables are renamed to legacy_<name>, not dropped.
 * Returns true if it migrated anything.
 */
export function migrateToProfiles(shared: Database, dir: string): boolean {
  const has = (t: string) => !!shared.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  const tables = PERSONAL_TABLES.filter(has);
  if (tables.length === 0) return false;
  const guestPath = join(dir, `${GUEST_PROFILE.id}.db`);
  if (existsSync(guestPath)) return false; // never overwrite an existing profile
  mkdirSync(dir, { recursive: true });
  openDb(guestPath).close(); // create it with WAL mode set
  shared.run('ATTACH DATABASE ? AS guest', [guestPath]);
  try {
    shared.transaction(() => {
      for (const t of tables) {
        const sql = shared.query<{ sql: string }, [string]>("SELECT sql FROM main.sqlite_master WHERE type = 'table' AND name = ?").get(t)!.sql;
        shared.run(sql.replace(/^CREATE TABLE (IF NOT EXISTS )?/i, 'CREATE TABLE guest.'));
        shared.run(`INSERT INTO guest.${t} SELECT * FROM main.${t}`);
        shared.run(`ALTER TABLE main.${t} RENAME TO legacy_${t}`);
      }
      // The migrated data becomes the active profile, so existing users skip the welcome screen.
      shared.run('CREATE TABLE IF NOT EXISTS main.app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
      shared.run("INSERT OR REPLACE INTO main.app_meta (key, value) VALUES ('activeProfile', ?)", [GUEST_PROFILE.id]);
    })();
  } finally {
    shared.run('DETACH DATABASE guest');
  }
  return true;
}
