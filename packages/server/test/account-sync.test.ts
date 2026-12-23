import { describe, expect, test } from 'bun:test';
import { INITIAL_FEN } from '@app/core';
import { AppStore, openDb } from '../src/db.ts';
import { ProfileManager } from '../src/profiles.ts';
import { LocalSavedService } from '../src/saved-service.ts';
import { BASE, setup as syncSetup, signedUp } from '../../sync/test/helpers.ts';

type SyncEnv = Awaited<ReturnType<typeof syncSetup>>;

/** One computer running the local app, talking to the in-process sync service. */
function device(env: SyncEnv) {
  const shared = openDb(':memory:');
  const store = new AppStore(openDb(':memory:'), shared);
  const fetchFn = (url: string, init?: RequestInit) => env.app(new Request(url, init));
  const pm = new ProfileManager({ shared, store, dir: null, syncUrl: BASE, port: 4321, fetch: fetchFn, syncTimers: false });
  const saved = new LocalSavedService(store);
  return { pm, store, saved };
}

/** Runs the browser handoff: the local app asks to sign in, the signed-in browser approves. */
async function signIn(d: ReturnType<typeof device>, browser: Awaited<ReturnType<typeof signedUp>>['c']) {
  const { url } = await d.pm.signIn('http://localhost:4321');
  const u = new URL(url);
  expect(u.pathname).toBe('/app-login');
  const { body } = await browser.call('/api/app-auth/code', { body: { redirect_uri: u.searchParams.get('redirect_uri'), code_challenge: u.searchParams.get('code_challenge') } });
  return d.pm.completeSignIn(new URLSearchParams({ code: body.code, state: u.searchParams.get('state')! }));
}

const attempt = (id: string, t: number) => ({ id, puzzleId: 'p' + id, mode: 'normal' as const, solved: true, puzzleRating: 1500, puzzleRd: 80, createdAt: t });

describe('signing the local app in', () => {
  test('browser handoff switches to the account profile and lands on Settings', async () => {
    const env = await syncSetup();
    const { c } = await signedUp(env);
    const mac = device(env);
    await mac.pm.continueAsGuest();
    expect(await signIn(mac, c)).toBe('http://localhost:4321/settings?account=connected');
    const s = await mac.pm.session();
    expect(s.profile?.kind).toBe('account');
    expect(s.account?.email).toBe('me@example.com');
    expect(s.account?.manageUrl).toBe(`${BASE}/account`);
  });

  test('a stale or unknown state is refused; a cancelled sign-in goes back to Settings', async () => {
    const env = await syncSetup();
    const mac = device(env);
    await expect(mac.pm.completeSignIn(new URLSearchParams({ code: 'x', state: 'nope' }))).rejects.toThrow('expired');
    const { url } = await mac.pm.signIn('http://localhost:4321');
    const state = new URL(url).searchParams.get('state')!;
    expect(await mac.pm.completeSignIn(new URLSearchParams({ error: 'access_denied', state }))).toBe('http://localhost:4321/settings?account=cancelled');
    await expect(mac.pm.signIn('https://evil.example')).rejects.toThrow('returnTo');
  });
});

describe('syncing between two computers', () => {
  test('records made on one appear on the other; conflicting edits converge', async () => {
    const env = await syncSetup();
    const { c } = await signedUp(env);
    const mac = device(env);
    const phone = device(env);
    await signIn(mac, c);
    await signIn(phone, c);

    // The Mac saves a line, solves a puzzle and sets the username.
    const item = await mac.saved.saveItem({ kind: 'position', startFen: INITIAL_FEN, moves: [], name: 'Start' });
    mac.store.addAttempt(attempt('a1', 10));
    mac.store.saveSettings({ username: 'AidenLapp' });
    await mac.pm.syncNow();
    expect((await mac.pm.session()).account?.sync).toMatchObject({ state: 'idle', pending: 0 });

    await phone.pm.syncNow();
    expect(phone.store.getSavedItem(item.id)?.name).toBe('Start');
    expect(phone.store.attempts().map((a) => a.id)).toEqual(['a1']);
    expect(phone.store.getSettings().username).toBe('AidenLapp');

    // Both edit the same item offline; the later edit wins on both.
    mac.store.putSavedItem({ ...mac.store.getSavedItem(item.id)!, name: 'Mac name', updatedAt: item.updatedAt + 1000 });
    phone.store.putSavedItem({ ...phone.store.getSavedItem(item.id)!, name: 'Phone name', updatedAt: item.updatedAt + 2000 });
    await mac.pm.syncNow();
    await phone.pm.syncNow();
    await mac.pm.syncNow();
    expect(mac.store.getSavedItem(item.id)?.name).toBe('Phone name');
    expect(phone.store.getSavedItem(item.id)?.name).toBe('Phone name');

    // A deletion syncs as a tombstone.
    await phone.saved.deleteSaved(item.id);
    await phone.pm.syncNow();
    await mac.pm.syncNow();
    expect(await mac.saved.listSaved()).toEqual([]);
  });

  test('an edit that loses to a newer one on the server is corrected locally', async () => {
    const env = await syncSetup();
    const { c } = await signedUp(env);
    const mac = device(env);
    const phone = device(env);
    await signIn(mac, c);
    await signIn(phone, c);
    const item = await mac.saved.saveItem({ kind: 'position', startFen: INITIAL_FEN, moves: [], name: 'v1' });
    await mac.pm.syncNow();
    await phone.pm.syncNow();
    phone.store.putSavedItem({ ...item, name: 'newer', updatedAt: item.updatedAt + 500 });
    await phone.pm.syncNow();
    await mac.pm.syncNow(); // now caught up past the phone's change
    mac.store.putSavedItem({ ...item, name: 'stale', updatedAt: item.updatedAt + 100 }); // made with a slow clock
    await mac.pm.syncNow();
    expect(mac.store.getSavedItem(item.id)?.name).toBe('newer');
  });

  test('a change made while a sync is in flight is not lost', async () => {
    const env = await syncSetup();
    const { c } = await signedUp(env);
    const mac = device(env);
    await signIn(mac, c);
    const item = await mac.saved.saveItem({ kind: 'position', startFen: INITIAL_FEN, moves: [], name: 'v1' });
    const { seqs } = mac.store.pendingChanges(500);
    mac.store.putSavedItem({ ...item, name: 'v2', updatedAt: item.updatedAt + 1 }); // re-noted after being read
    mac.store.clearPending(seqs);
    expect(mac.store.pendingCount()).toBe(1);
  });
});

describe('guest data and signing out', () => {
  test('guest data can be brought into the account once, then syncs', async () => {
    const env = await syncSetup();
    const { c } = await signedUp(env);
    const mac = device(env);
    await mac.pm.continueAsGuest();
    mac.store.addAttempt(attempt('g1', 1));
    await mac.saved.saveItem({ kind: 'position', startFen: INITIAL_FEN, moves: [], name: 'Guest line' });
    await signIn(mac, c);
    expect((await mac.pm.session()).guestData).toEqual({ puzzles: 1, rushRuns: 0, saved: 1, follows: 0 });

    const after = await mac.pm.importGuestData();
    expect(after.guestData).toBeNull();
    expect(mac.store.attempts().map((a) => a.id)).toEqual(['g1']);
    await mac.pm.importGuestData(); // again: nothing new
    expect(mac.store.attempts().length).toBe(1);

    await mac.pm.syncNow();
    const phone = device(env);
    await signIn(phone, c);
    await phone.pm.syncNow();
    expect(phone.store.savedItems().map((i) => i.name)).toEqual(['Guest line']);
  });

  test('signing out revokes the token and goes back to the guest profile', async () => {
    const env = await syncSetup();
    const { c } = await signedUp(env);
    const mac = device(env);
    await mac.pm.continueAsGuest();
    mac.store.saveSettings({ username: 'GuestName' });
    await signIn(mac, c);
    const token = mac.store.getMeta<string>('syncToken')!;
    const s = await mac.pm.signOut();
    expect(s.profile?.kind).toBe('guest');
    expect(mac.store.getSettings().username).toBe('GuestName');
    const res = await env.app(new Request(`${BASE}/api/sync`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{"cursor":0,"changes":[]}' }));
    expect(res.status).toBe(401);
  });

  test('a token revoked elsewhere shows as signed out', async () => {
    const env = await syncSetup();
    const { c } = await signedUp(env);
    const mac = device(env);
    await signIn(mac, c);
    const token = mac.store.getMeta<string>('syncToken')!;
    await env.app(new Request(`${BASE}/api/auth/sign-out`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' }));
    const s = await mac.pm.syncNow();
    expect(s.account?.sync.state).toBe('signed-out');
    expect(mac.store.getMeta('syncToken')).toBeNull();
  });

  test('if the server lost data (cursor past its end), everything is sent again', async () => {
    const env = await syncSetup();
    const { c } = await signedUp(env);
    const mac = device(env);
    await signIn(mac, c);
    mac.store.addAttempt(attempt('a1', 1));
    await mac.pm.syncNow();
    env.db.run('DELETE FROM sync_record'); // simulate a restore from an older backup
    mac.store.setMeta('syncCursor', 50);
    await mac.pm.syncNow();
    const count = env.db.query<{ n: number }, []>('SELECT count(*) AS n FROM sync_record').get()!.n;
    expect(count).toBeGreaterThanOrEqual(1);
  });
});
