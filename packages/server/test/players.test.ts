import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { AnalysisScheduler, NO_BOOK, type GameSource, type GameSummary, type PlayerProfile, type PlayerSource } from '@app/core';
import { startServer } from '../src/api.ts';
import { SqliteAnalysisCache } from '../src/cache/sqlite.ts';
import { ChessComError, toSummary } from '../src/chesscom.ts';
import { AppStore, openDb } from '../src/db.ts';
import { LocalPlayersService } from '../src/players-service.ts';
import { BadRequestError, LocalReviewService } from '../src/service.ts';
import { FakeEngine } from '../../core/test/helpers.ts';
import { ccGame } from './fixtures.ts';

const g = (id: string, white: string, black: string, end: number, result: [string, string] = ['win', 'resigned']): GameSummary => ({
  ...toSummary(ccGame({ end, white, black, result }))!,
  id,
});

/** Players and their games; "offline" can't be reached. */
class FakeSource implements GameSource, PlayerSource {
  calls: string[] = [];
  games: Record<string, GameSummary[]> = {
    me: [g('m1', 'Me', 'Rival', 50), g('m2', 'Rival', 'Me', 40, ['checkmated', 'win']), g('m3', 'Me', 'Other', 30, ['agreed', 'agreed'])],
    rival: [g('r1', 'Rival', 'Hikaru', 60), g('m1', 'Me', 'Rival', 50)],
    hikaru: [g('h1', 'Hikaru', 'Magnus', 70), g('r1', 'Rival', 'Hikaru', 60)],
  };
  private lookup(u: string) {
    const key = u.toLowerCase();
    if (key === 'offline') throw new ChessComError("couldn't reach chess.com", 503);
    const games = this.games[key];
    if (!games) throw new ChessComError('chess.com user not found', 404);
    return games;
  }
  async recentGames(u: string, n: number) {
    this.calls.push(`recent:${u}`);
    return this.lookup(u).slice(0, Math.max(n, 2));
  }
  async months(u: string) {
    this.lookup(u);
    return ['2026-12', '2026-11'];
  }
  async monthGames(u: string, month: string) {
    const games = this.lookup(u);
    return month === '2026-12' ? games.slice(0, 2) : games.slice(2);
  }
  async profile(u: string): Promise<PlayerProfile> {
    this.lookup(u);
    const canonical = { me: 'Me', rival: 'Rival', hikaru: 'Hikaru' }[u.toLowerCase()]!;
    return { username: canonical, url: `https://www.chess.com/member/${canonical}`, ratings: { blitz: 1500 } };
  }
}

function setup() {
  const db = openDb(':memory:');
  const cache = new SqliteAnalysisCache(db);
  const store = new AppStore(db);
  const scheduler = new AnalysisScheduler({ engine: new FakeEngine(), cache, isBook: NO_BOOK }, { nodes: 1, multiPv: 1 });
  const source = new FakeSource();
  const review = new LocalReviewService({ source, scheduler, cache, store });
  let clock = 1000;
  const players = new LocalPlayersService({ source, store, review, now: () => clock });
  store.saveSettings({ username: 'Me', preAnalyzeCount: 2 });
  return { store, source, review, players, scheduler, tick: (t: number) => (clock = t) };
}

describe('games for any player', () => {
  test("someone else's games are listed but not pre-analyzed", async () => {
    const { review, scheduler } = setup();
    const items = await review.recentGames('Rival');
    expect(items.map((i) => i.summary.id)).toEqual(['r1', 'm1']);
    expect(scheduler.queue()).toEqual([]);
    await review.recentGames('me'); // your own name, any case: pre-analysis as usual
    expect(scheduler.queue().length).toBe(2);
  });

  test('rejects invalid usernames before calling chess.com', async () => {
    const { review, source } = setup();
    expect(review.recentGames('../x')).rejects.toBeInstanceOf(BadRequestError);
    expect(source.calls).toEqual([]);
  });

  test('months and month games for another player', async () => {
    const { review } = setup();
    expect(await review.months('Hikaru')).toEqual(['2026-12', '2026-11']);
    expect((await review.monthGames('2026-12', 'Hikaru')).map((i) => i.summary.id)).toEqual(['h1', 'r1']);
  });
});

describe('following', () => {
  test('follow uses the canonical spelling, is idempotent, and unknown players fail', async () => {
    const { players } = setup();
    const a = await players.follow('rival');
    expect(a.username).toBe('Rival');
    expect(await players.follow('RIVAL')).toEqual(a);
    expect(await players.followedNames()).toEqual(['Rival']);
    expect(players.follow('nobody')).rejects.toMatchObject({ status: 404 });
    expect(players.follow('bad name')).rejects.toBeInstanceOf(BadRequestError);
  });

  test('unfollow leaves a tombstone, and following again brings the record back', async () => {
    const { players, store, tick } = setup();
    await players.follow('Rival');
    tick(2000);
    await players.unfollow('rival');
    expect(await players.followedNames()).toEqual([]);
    expect(store.followedPlayers()[0]!.deletedAt).toBe(2000);
    await players.unfollow('rival'); // twice is fine
    tick(3000);
    await players.follow('Rival');
    expect(store.followedPlayers()).toEqual([{ id: 'follow:rival', username: 'Rival', createdAt: 1000, updatedAt: 3000 }]);
  });

  test('following lists profiles and last games, most recently active first', async () => {
    const { players } = setup();
    await players.follow('Rival');
    await players.follow('Hikaru');
    const list = await players.following();
    expect(list.map((f) => [f.username, f.lastGame?.id])).toEqual([
      ['Hikaru', 'h1'],
      ['Rival', 'r1'],
    ]);
    expect(list[0]!.profile?.ratings.blitz).toBe(1500);
  });
});

describe('feed', () => {
  test('merges followed players, dedupes shared games, and tracks when it was seen', async () => {
    const { players, tick } = setup();
    await players.follow('Rival');
    await players.follow('Hikaru');
    const feed = await players.feed();
    expect(feed.items.map((i) => i.summary.id)).toEqual(['h1', 'r1', 'm1']);
    expect(feed.seenAt).toBe(0);
    tick(5000);
    await players.markFeedSeen();
    expect((await players.feed()).seenAt).toBe(5000);
  });

  test('the newest feed games are queued for analysis, so accuracy can show', async () => {
    const { players, scheduler } = setup();
    await players.follow('Hikaru');
    await players.feed();
    expect(scheduler.queue()).toEqual(['h1', 'r1']);
  });

  test('a player chess.com cannot reach is skipped, not fatal', async () => {
    const { players, store } = setup();
    await players.follow('Hikaru');
    store.putFollowed({ id: 'follow:offline', username: 'offline', createdAt: 1, updatedAt: 1 });
    expect((await players.feed()).items.map((i) => i.summary.id)).toEqual(['h1', 'r1']);
    const following = await players.following();
    expect(following.find((f) => f.username === 'offline')).toMatchObject({ profile: null, lastGame: null });
  });
});

describe('opponents and head to head', () => {
  test('recent opponents from your games', async () => {
    const { players } = setup();
    const opps = await players.recentOpponents();
    expect(opps.map((o) => [o.username, o.games, o.wins, o.draws, o.losses])).toEqual([
      ['Rival', 2, 2, 0, 0],
      ['Other', 1, 0, 1, 0],
    ]);
  });

  test('head to head searches your months for games against them', async () => {
    const { players } = setup();
    expect((await players.headToHead('rival')).map((i) => i.summary.id)).toEqual(['m1', 'm2']);
    expect(await players.headToHead('Hikaru')).toEqual([]);
  });
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const get = async (url: string, init?: RequestInit): Promise<any> => (await fetch(url, init)).json();

describe('players API', () => {
  let base: string;
  let stop: () => void;
  beforeAll(() => {
    const { review, players } = setup();
    const s = startServer(review, { port: 0, players });
    base = `http://127.0.0.1:${s.server.port}`;
    stop = s.stop;
  });
  afterAll(() => stop?.());

  test('profile, follow, feed, unfollow', async () => {
    expect((await get(`${base}/api/player/rival`)).username).toBe('Rival');
    expect((await fetch(`${base}/api/player/nobody`)).status).toBe(404);
    expect((await get(`${base}/api/players/following/rival`, { method: 'PUT' })).username).toBe('Rival');
    expect(await get(`${base}/api/players/followed-names`)).toEqual(['Rival']);
    const feed = await get(`${base}/api/players/feed`);
    expect(feed.items.map((i: { summary: { id: string } }) => i.summary.id)).toEqual(['r1', 'm1']);
    expect((await fetch(`${base}/api/players/feed/seen`, { method: 'POST' })).status).toBe(200);
    expect((await fetch(`${base}/api/players/following/rival`, { method: 'DELETE' })).status).toBe(200);
    expect(await get(`${base}/api/players/followed-names`)).toEqual([]);
  });

  test('games for another user via ?user=, opponents and head to head', async () => {
    const games = await get(`${base}/api/games/recent?user=Hikaru`);
    expect(games.map((i: { summary: { id: string } }) => i.summary.id)).toEqual(['h1', 'r1']);
    expect((await fetch(`${base}/api/games/recent?user=bad%20name`)).status).toBe(400);
    expect((await get(`${base}/api/players/opponents`))[0].username).toBe('Rival');
    expect((await get(`${base}/api/player/rival/head-to-head`)).length).toBe(2);
  });
});
