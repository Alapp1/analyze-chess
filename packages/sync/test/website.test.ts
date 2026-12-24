import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOpeningBook, EMPTY_THEORY, type GameSummary, type PlayerProfile } from '@app/core';
import { GameSummaries } from '@app/server/src/db.ts';
import { IPHONE_REDIRECT, pkceChallenge } from '../src/app-auth.ts';
import { createApp } from '../src/app.ts';
import { GUEST_TTL_MS, Guests, MAX_GUEST_RECORDS } from '../src/guests.ts';
import { RateLimiter } from '../src/rate-limit.ts';
import { WebApp } from '../src/static.ts';
import { createWebsite } from '../src/website.ts';
import { BASE, setup, signedUp } from './helpers.ts';

const game = (id: string, white: string): GameSummary => ({
  id, url: `https://www.chess.com/game/${id}`, endTime: 1_760_000_000_000, timeClass: 'blitz', timeControl: '300', rated: true,
  white: { username: white, rating: 1200, result: 'win' }, black: { username: 'Rival', rating: 1210, result: 'resigned' },
  pgn: '[White "x"]\n[Black "y"]\n\n1. e4 e5 2. Nf3 1-0',
});
const source = {
  recentGames: async (u: string) => [game(`${u}-1`, u)],
  months: async () => ['2026-12'],
  monthGames: async (u: string) => [game(`${u}-1`, u)],
  profile: async (u: string): Promise<PlayerProfile> => ({ username: u, url: `https://www.chess.com/member/${u}`, ratings: {} }),
};
const explorer = { masters: async () => ({ white: 1, draws: 0, black: 0, opening: null, moves: [] }), mainLine: async () => [] };

function dist() {
  const dir = mkdtempSync(join(tmpdir(), 'dist-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><head><title>App</title></head></html>');
  writeFileSync(join(dir, 'assets', 'a-123.js'), 'console.log(1);'.repeat(200));
  return dir;
}

async function site(opts: { rateLimit?: boolean } = {}) {
  const env = await setup();
  const guests = new Guests(env.db, env.store, false);
  const website = createWebsite({
    auth: env.auth, store: env.store, guests, games: new GameSummaries(new Database(':memory:')), source, explorer,
    openings: { book: createOpeningBook([]), entries: [], theory: EMPTY_THEORY }, puzzles: null, web: new WebApp(dist()), rateLimit: opts.rateLimit ?? false,
  });
  // The same app as `setup`, with the website behind it.
  const app = createApp(env.auth, env.store, env.appAuth, { website });
  const visitor = (jar = new Map<string, string>()) => {
    const call = async (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = { Origin: BASE }) => {
      const res = await app(new Request(BASE + path, { method, headers: { ...headers, Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }, body: body === undefined ? undefined : JSON.stringify(body) }));
      for (const c of res.headers.getSetCookie()) {
        const [k, v] = c.split(';')[0]!.split('=');
        if (v) jar.set(k!, v);
        else jar.delete(k!);
      }
      const text = await res.text();
      return { status: res.status, headers: res.headers, text, body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : null };
    };
    return { call, jar };
  };
  return { ...env, app, guests, visitor };
}

const line = (name: string) => ({ kind: 'position', name, startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', moves: [] });

describe('the website', () => {
  test('asks a first-time visitor how to start, then remembers a guest', async () => {
    const { visitor } = await site();
    const v = visitor();
    expect((await v.call('/api/session')).body).toEqual({ profile: null });
    expect((await v.call('/api/settings')).status).toBe(401);
    expect((await v.call('/api/session/guest', 'POST')).body.profile.kind).toBe('guest');
    expect((await v.call('/api/settings')).body.username).toBeNull();
    expect((await v.call('/api/settings', 'PUT', { username: 'SomePlayer' })).status).toBe(200);
    expect((await v.call('/api/settings')).body.username).toBe('SomePlayer');
    const games = (await v.call('/api/games/recent')).body;
    expect(games[0].analysis).toEqual({ state: 'none' });
    const view = (await v.call(`/api/games/${games[0].summary.id}`)).body;
    expect(view.game.moves).toHaveLength(3);
    expect(view.analysis).toBeNull();
  });

  test('the iPhone app uses it with its own token, and can bring its guest’s data along', async () => {
    const env = await site();
    const { token: browser } = await signedUp(env);
    const verifier = 'v'.repeat(43);
    const { body } = await env.client().call('/api/app-auth/code', { body: { redirect_uri: IPHONE_REDIRECT, code_challenge: pkceChallenge(verifier) }, token: browser });
    const { token } = (await env.client().call('/api/app-auth/token', { body: { code: body.code, code_verifier: verifier, redirect_uri: IPHONE_REDIRECT } })).body;

    const phone = env.visitor();
    await phone.call('/api/session/guest', 'POST');
    expect((await phone.call('/api/saved/11111111-1111-4111-8111-111111111111', 'PUT', line('Mine'))).status).toBe(200);
    const signedIn = { Origin: BASE, Authorization: `Bearer ${token}` };
    const session = (await phone.call('/api/session', 'GET', undefined, signedIn)).body;
    expect(session.profile.kind).toBe('account');
    expect(session.guestData.saved).toBe(1);
    await phone.call('/api/session/import-guest', 'POST', undefined, signedIn);
    expect((await phone.call('/api/saved', 'GET', undefined, signedIn)).body).toHaveLength(1);
    expect(phone.jar.has('guest')).toBe(false);
    // Signing out ends this token; the browser it was approved in stays signed in.
    await phone.call('/api/session/sign-out', 'POST', undefined, signedIn);
    expect((await env.visitor().call('/api/session', 'GET', undefined, signedIn)).body.profile).toBeNull();
    expect((await env.visitor().call('/api/session', 'GET', undefined, { Authorization: `Bearer ${browser}` })).body.profile.kind).toBe('account');
  });

  test('people never see each other’s data', async () => {
    const { visitor } = await site();
    const [a, b] = [visitor(), visitor()];
    await a.call('/api/session/guest', 'POST');
    await b.call('/api/session/guest', 'POST');
    const id = crypto.randomUUID();
    expect((await a.call(`/api/saved/${id}`, 'PUT', line('Mine'))).status).toBe(200);
    expect((await a.call('/api/saved')).body).toHaveLength(1);
    expect((await b.call('/api/saved')).body).toEqual([]);
    expect((await b.call(`/api/saved/${id}`)).status).toBe(404);
    expect((await visitor(new Map([['guest', 'A'.repeat(43)]])).call('/api/saved')).status).toBe(401);
  });

  test('an account’s changes on the website reach its devices, and the other way round', async () => {
    const env = await site();
    const { token, c } = await signedUp(env);
    const v = env.visitor(c.jar);
    expect((await v.call('/api/session')).body.account.email).toBe('me@example.com');
    await v.call(`/api/saved/${crypto.randomUUID()}`, 'PUT', line('From the website'));
    await v.call('/api/settings', 'PUT', { username: 'SomePlayer' });
    const device = await c.call('/api/sync', { token, body: { cursor: 0, changes: [] } });
    expect(device.body.changes.map((x: { collection: string }) => x.collection).sort()).toEqual(['saved_item', 'settings']);
    const follow = { id: 'follow:rival', username: 'Rival', createdAt: 1, updatedAt: 1 };
    await c.call('/api/sync', { token, body: { cursor: device.body.cursor, changes: [{ collection: 'followed_player', id: 'follow:rival', updatedAt: 1, deleted: false, data: follow }] } });
    expect((await v.call('/api/players/followed-names')).body).toEqual(['Rival']);
  });

  test('a guest’s data moves into their account, and signing out leaves nothing behind', async () => {
    const env = await site();
    const { c } = await signedUp(env);
    const v = env.visitor();
    await v.call('/api/session/guest', 'POST');
    await v.call(`/api/saved/${crypto.randomUUID()}`, 'PUT', line('Before signing up'));
    for (const [k, val] of c.jar) v.jar.set(k, val);
    expect((await v.call('/api/session')).body.guestData).toEqual({ puzzles: 0, rushRuns: 0, saved: 1, follows: 0 });
    const after = (await v.call('/api/session/import-guest', 'POST')).body;
    expect(after.guestData).toBeNull();
    expect(v.jar.has('guest')).toBe(false);
    expect((await v.call('/api/saved')).body[0].name).toBe('Before signing up');
    expect((await v.call('/api/session/sign-out', 'POST')).body).toEqual({ profile: null });
    expect((await v.call('/api/saved')).status).toBe(401);
  });

  test('other sites can’t make changes, and oversized or malformed requests are refused', async () => {
    const { visitor } = await site();
    const v = visitor();
    await v.call('/api/session/guest', 'POST');
    for (const headers of [{ Origin: 'https://evil.example' }, {}] as Record<string, string>[]) {
      expect((await v.call('/api/settings', 'PUT', { username: 'Hacked' }, headers)).status).toBe(403);
    }
    expect((await v.call(`/api/saved/${crypto.randomUUID()}`, 'PUT', { ...line('x'), note: 'n'.repeat(300_000) })).status).toBe(413);
    expect((await v.call('/api/games/import', 'POST', { pgn: '1. e4' })).status).toBe(404);
    expect((await v.call('/api/events')).status).toBe(404);
  });

  test('deleting the account removes what the website stored', async () => {
    const env = await site();
    const { c } = await signedUp(env);
    const v = env.visitor(c.jar);
    await v.call('/api/players/feed/seen', 'POST');
    await v.call('/api/settings', 'PUT', { username: 'SomePlayer' });
    const n = (t: string) => env.db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${t}`).get()!.n;
    expect([n('user_meta'), n('sync_record')]).toEqual([1, 1]);
    await c.call('/api/auth/delete-user', { body: { password: 'correct horse battery' } });
    expect([n('user_meta'), n('sync_record')]).toEqual([0, 0]);
    expect((await v.call('/api/settings')).status).toBe(401);
  });

  test('an account keeps reviews and an unfinished run; guests and others can’t reach them', async () => {
    const env = await site();
    const { c } = await signedUp(env);
    const me = env.visitor(c.jar);
    const key = encodeURIComponent('v2|sf/1000|abc');
    expect((await me.call(`/api/kept/game/${key}`)).body).toEqual({ value: null });
    expect((await me.call(`/api/kept/game/${key}`, 'PUT', { moves: 'x'.repeat(500_000) })).status).toBe(200);
    expect((await env.visitor(new Map(c.jar)).call(`/api/kept/game/${key}`)).body.value.moves).toHaveLength(500_000);
    await me.call('/api/kept/accuracy/g1', 'PUT', { white: 90, black: null });
    expect((await me.call('/api/kept/accuracy')).body).toEqual({ g1: { white: 90, black: null } });
    await me.call('/api/kept/climb/run?at=200', 'PUT', { n: 2 });
    await me.call('/api/kept/climb/run?at=100', 'PUT', { n: 1 });
    expect((await me.call('/api/kept/climb/run')).body).toEqual({ value: { n: 2 } });

    expect((await me.call(`/api/kept/game/${key}`, 'PUT', 'x'.repeat(1_100_000))).status).toBe(413);
    expect((await me.call('/api/kept/climb/run?at=soon', 'PUT', {})).status).toBe(400);
    expect((await me.call(`/api/kept/game/${'k'.repeat(301)}`, 'PUT', {})).status).toBe(400);
    expect((await me.call('/api/kept/climb/run', 'PUT', {}, { Origin: 'https://evil.example' })).status).toBe(403);
    for (const path of ['/api/kept/other/a', '/api/kept/game', '/api/kept/game/a/b']) expect((await me.call(path)).status).toBe(404);

    const guest = env.visitor();
    await guest.call('/api/session/guest', 'POST');
    expect((await guest.call('/api/kept/accuracy')).status).toBe(401);
    expect((await guest.call('/api/kept/climb/run', 'PUT', {})).status).toBe(401);
    const other = await signedUp(env, 'other@example.com');
    expect((await env.visitor(other.c.jar).call('/api/kept/climb/run')).body).toEqual({ value: null });
  });

  test('serves the app, compressed, and marks it as the website', async () => {
    const { visitor } = await site();
    const v = visitor();
    for (const path of ['/', '/openings', '/game/abc']) {
      const page = await v.call(path);
      expect(page.text).toContain('name="app-mode" content="website"');
      expect(page.headers.get('cache-control')).toBe('no-cache');
      expect(page.headers.get('x-frame-options')).toBe('DENY');
    }
    const asset = await v.call('/assets/a-123.js', 'GET', undefined, { 'Accept-Encoding': 'gzip' });
    expect(asset.headers.get('content-encoding')).toBe('gzip');
    expect(asset.headers.get('cache-control')).toContain('immutable');
    expect((await v.call('/assets/gone.js')).status).toBe(404);
    expect((await v.call('/%2e%2e/%2e%2e/package.json')).text).toContain('app-mode');
  });

  test('limits how fast one address can go', async () => {
    const { visitor } = await site({ rateLimit: true });
    const v = visitor();
    const codes = new Set<number>();
    for (let i = 0; i < 320; i++) codes.add((await v.call('/api/openings')).status);
    expect([...codes]).toEqual([200, 429]);
    let t = 0;
    const r = new RateLimiter(2, 1, () => t);
    expect([r.take('a'), r.take('a'), r.take('a'), r.take('b')]).toEqual([true, true, false, true]);
    t = 1000;
    expect([r.take('a'), r.take('a')]).toEqual([true, false]);
  });
});

test('guests are limited, renewed while they visit, and deleted once they stop', async () => {
  const { db, store } = await setup();
  let now = 1_000_000_000_000;
  const guests = new Guests(db, store, true, () => now);
  const { id, cookie } = guests.create();
  expect(cookie).toContain('; Secure');
  expect(cookie).toContain('HttpOnly');
  const req = new Request(BASE, { headers: { Cookie: `x=1; ${cookie.split(';')[0]}` } });
  expect(guests.find(req)).toEqual({ id });
  const attempt = (i: number) => ({ collection: 'puzzle_attempt' as const, id: `a-${i}`, updatedAt: 1, deleted: false, data: {} });
  store.put(id, [attempt(1)], MAX_GUEST_RECORDS);
  expect(() => store.put(id, [attempt(2)], 1)).toThrow();
  now += GUEST_TTL_MS - 1;
  expect(guests.find(req)?.cookie).toBeString();
  now += GUEST_TTL_MS - 1;
  expect(guests.removeExpired()).toBe(0);
  now += 2;
  expect(guests.removeExpired()).toBe(1);
  expect(store.count(id)).toBe(0);
  expect(guests.find(req)).toBeNull();
});

describe('old addresses', () => {
  test('pages lead to the current one, and the API still answers', async () => {
    const env = await setup();
    const app = createApp(env.auth, env.store, undefined, { oldHosts: ['old.example'], website: async () => new Response('page') });
    const open = (url: string, accept = 'text/html,*/*') => app(new Request(url, { headers: { accept } }));
    const res = await open('http://old.example/game/1?ply=4');
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe(`${BASE}/game/1?ply=4`);
    expect(await (await open('http://old.example/api/config')).json()).toMatchObject({ moved: BASE });
    expect((await open('http://old.example/api/sync')).status).toBe(405);
    expect(await (await open('http://old.example/assets/a.js', '*/*')).text()).toBe('page');
    // The site's own address, and Fly's health check at an internal one, are left alone.
    expect(await (await open(`${BASE}/`)).text()).toBe('page');
    expect(await (await open(`${BASE}/api/config`)).json()).not.toHaveProperty('moved');
    expect((await open('http://172.19.0.2/api/health')).status).toBe(200);
  });
});
