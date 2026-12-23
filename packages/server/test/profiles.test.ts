import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppStore, openDb } from '../src/db.ts';
import { migrateToProfiles, ProfileManager } from '../src/profiles.ts';

const tmp = () => mkdtempSync(join(tmpdir(), 'profiles-'));

/** A shared database shaped like the one from before profiles (personal tables in app.db). */
function legacyDb(): Database {
  const db = openDb(':memory:');
  const store = new AppStore(db); // creates the personal tables in the same database, as before
  store.saveSettings({ username: 'AidenLapp', preAnalyzeCount: 7 });
  store.addAttempt({ id: 'a1', puzzleId: 'p1', mode: 'normal', solved: true, puzzleRating: 1500, puzzleRd: 80, createdAt: 1 });
  store.addRushRun({ id: 'r1', mode: '3min', score: 12, missed: [], createdAt: 2 });
  store.putSavedItem({ id: 's1', kind: 'position', startFen: 'x', moves: [], name: 'n', note: '', createdAt: 1, updatedAt: 1 });
  store.putFollowed({ id: 'follow:hikaru', username: 'Hikaru', createdAt: 1, updatedAt: 1 });
  store.putGames([{ id: 'g1', url: '', endTime: 1, timeClass: 'blitz', timeControl: '180', rated: true, white: { username: 'a', rating: 1, result: 'win' }, black: { username: 'b', rating: 1, result: 'resigned' }, pgn: '' }]);
  return db;
}

describe('ProfileManager', () => {
  test('first visit has no profile; continuing as guest creates and remembers it', async () => {
    const dir = tmp();
    const shared = openDb(':memory:');
    const store = new AppStore(openDb(':memory:'), shared);
    const pm = new ProfileManager({ shared: shared, store: store, dir: dir, syncUrl: 'http://sync.test', port: 4321, syncTimers: false });
    expect(await pm.session()).toEqual({ profile: null });

    expect((await pm.continueAsGuest()).profile).toMatchObject({ id: 'guest', kind: 'guest' });
    expect(existsSync(join(dir, 'guest.db'))).toBe(true);
    store.saveSettings({ username: 'Me' });

    // A restart resumes the guest profile and its data.
    const store2 = new AppStore(openDb(':memory:'), shared);
    const pm2 = new ProfileManager({ shared: shared, store: store2, dir: dir, syncUrl: 'http://sync.test', port: 4321, syncTimers: false });
    expect((await pm2.session()).profile?.id).toBe('guest');
    expect(store2.getSettings().username).toBe('Me');
    pm.close();
    pm2.close();
  });

  test('personal data goes to the profile database; game summaries stay shared', async () => {
    const shared = openDb(':memory:');
    const store = new AppStore(openDb(':memory:'), shared);
    store.saveSettings({ username: 'BeforeProfile' }); // a throwaway in-memory database
    const pm = new ProfileManager({ shared: shared, store: store, dir: null, syncUrl: 'http://sync.test', port: 4321, syncTimers: false });
    await pm.continueAsGuest();
    expect(store.getSettings().username).toBeNull();
    store.putGames([{ id: 'g1', url: '', endTime: 1, timeClass: 'blitz', timeControl: '', rated: true, white: { username: 'a', rating: 1, result: 'win' }, black: { username: 'b', rating: 1, result: 'resigned' }, pgn: '' }]);
    expect(shared.query("SELECT count(*) AS n FROM game_summary").get()).toEqual({ n: 1 });
    expect(shared.query("SELECT name FROM sqlite_master WHERE name = 'saved_item'").get()).toBeNull();
  });
});

describe('migrateToProfiles', () => {
  test('moves personal tables into the guest profile and makes it active', async () => {
    const dir = tmp();
    const shared = legacyDb();
    expect(migrateToProfiles(shared, dir)).toBe(true);

    const store = new AppStore(openDb(':memory:'), shared);
    const pm = new ProfileManager({ shared: shared, store: store, dir: dir, syncUrl: 'http://sync.test', port: 4321, syncTimers: false });
    expect((await pm.session()).profile?.id).toBe('guest'); // existing users skip the welcome screen
    expect(store.getSettings()).toEqual({ username: 'AidenLapp', preAnalyzeCount: 7 });
    expect(store.attempts().map((a) => a.id)).toEqual(['a1']);
    expect(store.rushRuns().map((r) => r.id)).toEqual(['r1']);
    expect(store.savedItems().map((s) => s.id)).toEqual(['s1']);
    expect(store.followedPlayers().map((f) => f.username)).toEqual(['Hikaru']);
    expect(store.getGame('g1')).not.toBeNull(); // shared cache untouched

    // Old tables are kept under a new name, not dropped.
    const tables = shared.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((r) => r.name);
    expect(tables).toContain('legacy_settings');
    expect(tables).toContain('legacy_puzzle_attempt');
    expect(tables).not.toContain('settings');
    pm.close();
  });

  test('runs once, and never overwrites an existing guest profile', () => {
    const dir = tmp();
    const shared = legacyDb();
    expect(migrateToProfiles(shared, dir)).toBe(true);
    expect(migrateToProfiles(shared, dir)).toBe(false);

    const other = legacyDb();
    expect(migrateToProfiles(other, dir)).toBe(false); // guest.db already exists
    expect(other.query("SELECT name FROM sqlite_master WHERE name = 'settings'").get()).not.toBeNull();
  });

  test('a fresh install has nothing to migrate', () => {
    expect(migrateToProfiles(openDb(':memory:'), tmp())).toBe(false);
  });
});

describe('session API', () => {
  test('GET /api/session, then POST /api/session/guest', async () => {
    const { startServer } = await import('../src/api.ts');
    const { LocalReviewService } = await import('../src/service.ts');
    const { AnalysisScheduler, NO_BOOK } = await import('@app/core');
    const { SqliteAnalysisCache } = await import('../src/cache/sqlite.ts');
    const { FakeEngine } = await import('../../core/test/helpers.ts');
    const shared = openDb(':memory:');
    const cache = new SqliteAnalysisCache(shared);
    const store = new AppStore(openDb(':memory:'), shared);
    const scheduler = new AnalysisScheduler({ engine: new FakeEngine(), cache, isBook: NO_BOOK }, { nodes: 1, multiPv: 1 });
    const source = { recentGames: async () => [], months: async () => [], monthGames: async () => [] };
    const review = new LocalReviewService({ source, scheduler, cache, store });
    const s = startServer(review, { port: 0, session: new ProfileManager({ shared: shared, store: store, dir: null, syncUrl: 'http://sync.test', port: 4321, syncTimers: false }) });
    const base = `http://127.0.0.1:${s.server.port}`;
    try {
      expect(await (await fetch(`${base}/api/session`)).json()).toEqual({ profile: null });
      const started = (await (await fetch(`${base}/api/session/guest`, { method: 'POST' })).json()) as { profile: { id: string } };
      expect(started.profile.id).toBe('guest');
      expect(((await (await fetch(`${base}/api/session`)).json()) as { profile: { id: string } }).profile.id).toBe('guest');
    } finally {
      s.stop();
    }
  });
});

describe('account routes', () => {
  test('sign-in returns the hosted page; a bad callback shows an error page; sign-out goes to guest', async () => {
    const { startServer } = await import('../src/api.ts');
    const { LocalReviewService } = await import('../src/service.ts');
    const { AnalysisScheduler, NO_BOOK } = await import('@app/core');
    const { SqliteAnalysisCache } = await import('../src/cache/sqlite.ts');
    const { FakeEngine } = await import('../../core/test/helpers.ts');
    const shared = openDb(':memory:');
    const cache = new SqliteAnalysisCache(shared);
    const store = new AppStore(openDb(':memory:'), shared);
    const scheduler = new AnalysisScheduler({ engine: new FakeEngine(), cache, isBook: NO_BOOK }, { nodes: 1, multiPv: 1 });
    const review = new LocalReviewService({ source: { recentGames: async () => [], months: async () => [], monthGames: async () => [] }, scheduler, cache, store });
    const pm = new ProfileManager({ shared, store, dir: null, syncUrl: 'http://sync.test', port: 4321, syncTimers: false });
    const s = startServer(review, { port: 0, session: pm, authCallback: (p) => pm.completeSignIn(p) });
    const base = `http://127.0.0.1:${s.server.port}`;
    try {
      const res = await fetch(`${base}/api/session/sign-in`, { method: 'POST', body: JSON.stringify({ returnTo: 'http://localhost:4321' }) });
      const { url } = (await res.json()) as { url: string };
      const u = new URL(url);
      expect(u.origin + u.pathname).toBe('http://sync.test/app-login');
      expect(u.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:4321/auth/callback');
      expect(u.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect((await fetch(`${base}/api/session/sign-in`, { method: 'POST', body: JSON.stringify({ returnTo: 'https://evil.example' }) })).status).toBe(400);

      const bad = await fetch(`${base}/auth/callback?code=x&state=<script>`, { redirect: 'manual' });
      expect(bad.status).toBe(400);
      const html = await bad.text();
      expect(html).toContain('expired');
      expect(html).not.toContain('<script>');

      const out = (await (await fetch(`${base}/api/session/sign-out`, { method: 'POST' })).json()) as { profile: { id: string } };
      expect(out.profile.id).toBe('guest');
    } finally {
      s.stop();
    }
  });
});
