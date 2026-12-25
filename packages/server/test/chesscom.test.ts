import { APP_NAME } from '@app/core';
import { describe, expect, test } from 'bun:test';
import { ChessComError, ChessComSource, FRESH_MS, LATEST_FRESH_MS, monthMayChange, toProfile, toSummary } from '../src/chesscom.ts';
import { HttpCache, openDb } from '../src/db.ts';
import { ARCHIVES, ccGame, fakeFetch, MONTH } from './fixtures.ts';

const DEC_15 = Date.UTC(2026, 11, 15);
const t = (day: number, month = 12) => Date.UTC(2026, month - 1, day) / 1000;

function source(routes: Record<string, unknown>, now = DEC_15, cache?: HttpCache) {
  const f = fakeFetch(routes);
  const src = new ChessComSource({ fetch: f.fn, now: () => now, sleep: async () => {}, cache });
  return { src, requests: f.requests };
}

const twoMonths = () => ({
  [ARCHIVES('me')]: { archives: [MONTH('me', 2026, 11), MONTH('me', 2026, 12)] },
  [MONTH('me', 2026, 12)]: { games: [ccGame({ end: t(2) }), ccGame({ end: t(10) }), ccGame({ end: t(5), rules: 'chess960' })] },
  [MONTH('me', 2026, 11)]: { games: [ccGame({ end: t(20, 11) }), ccGame({ end: t(28, 11) })] },
});

describe('ChessComSource.recentGames', () => {
  test('returns standard-chess games newest first, skipping variants', async () => {
    const { src } = source(twoMonths());
    const games = await src.recentGames('me', 2);
    expect(games.map((g) => g.endTime)).toEqual([t(10) * 1000, t(2) * 1000]);
  });

  test('reaches back into earlier months until it has enough games', async () => {
    const { src, requests } = source(twoMonths());
    const games = await src.recentGames('me', 3);
    expect(games.length).toBe(4);
    expect(games.map((g) => g.endTime)).toEqual([t(10), t(2), t(28, 11), t(20, 11)].map((x) => x * 1000));
    expect(requests.map((r) => r.url)).toEqual([ARCHIVES('me'), MONTH('me', 2026, 12), MONTH('me', 2026, 11)]);
  });

  test('stops early when the newest month is enough', async () => {
    const { src, requests } = source(twoMonths());
    await src.recentGames('me', 1);
    expect(requests.length).toBe(2);
  });

  test('lowercases the username in URLs and sends a generic User-Agent', async () => {
    const { src, requests } = source(twoMonths());
    await src.recentGames('  Me ', 1);
    expect(requests[0]!.url).toBe(ARCHIVES('me'));
    expect(requests[0]!.headers['user-agent']).toBe(`${APP_NAME} (local app)`);
  });

  test('a player with no games returns an empty list', async () => {
    const { src } = source({ [ARCHIVES('me')]: { archives: [] } });
    expect(await src.recentGames('me', 10)).toEqual([]);
  });

  test('an unknown user is a 404 ChessComError', async () => {
    const { src } = source({});
    const err = await src.recentGames('nobody', 5).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ChessComError);
    expect((err as ChessComError).status).toBe(404);
  });

  test('retries after 429 Too Many Requests', async () => {
    let calls = 0;
    const routes = twoMonths();
    const f = fakeFetch(routes);
    const src = new ChessComSource({
      now: () => DEC_15,
      sleep: async () => {},
      fetch: async (url, init) => (url === ARCHIVES('me') && calls++ === 0 ? new Response('', { status: 429 }) : f.fn(url, init)),
    });
    expect((await src.recentGames('me', 1)).length).toBe(2);
    expect(calls).toBe(2);
  });

  describe('caching', () => {
    test('finished months are never refetched; the current month is refetched after it goes stale', async () => {
      const cache = new HttpCache(openDb(':memory:'));
      const first = source(twoMonths(), DEC_15, cache);
      await first.src.recentGames('me', 3);

      const soon = source(twoMonths(), DEC_15 + 60_000, cache);
      await soon.src.recentGames('me', 3);
      expect(soon.requests.length).toBe(0);

      const later = source(twoMonths(), DEC_15 + FRESH_MS + 1, cache);
      await later.src.recentGames('me', 3);
      expect(later.requests.map((r) => r.url)).toEqual([ARCHIVES('me'), MONTH('me', 2026, 12)]);
    });

    test('someone waiting for a new game gets it sooner, and an unchanged month isn’t downloaded again', async () => {
      const cache = new HttpCache(openDb(':memory:'));
      const month = MONTH('me', 2026, 12);
      const at = (now: number, answer: () => Response) => source({ ...twoMonths(), [month]: answer() }, now, cache);
      await at(DEC_15, () => Response.json({ games: [ccGame({ end: t(10) })] }, { headers: { ETag: 'W/"1"' } })).src.recentGames('me', 1, true);

      const later = DEC_15 + LATEST_FRESH_MS + 1;
      const others = at(later, () => new Response(null, { status: 304 }));
      await others.src.recentGames('me', 1);
      expect(others.requests).toHaveLength(0); // no hurry: still fresh enough

      const same = at(later, () => new Response(null, { status: 304 }));
      expect(await same.src.recentGames('me', 1, true)).toHaveLength(1);
      expect(same.requests.map((r) => [r.url, r.headers['if-none-match']])).toEqual([[month, 'W/"1"']]);
      await same.src.recentGames('me', 1, true);
      expect(same.requests).toHaveLength(1); // the answer counts as a new check

      const played = at(later + LATEST_FRESH_MS + 1, () => Response.json({ games: [ccGame({ end: t(10) }), ccGame({ end: t(14) })] }));
      expect((await played.src.recentGames('me', 1, true))[0]!.endTime).toBe(t(14) * 1000);
    });

    test('a cache database from before versions were kept still works', () => {
      const db = openDb(':memory:');
      db.run('CREATE TABLE http_cache (url TEXT PRIMARY KEY, json TEXT NOT NULL, fetched_at INTEGER NOT NULL)');
      db.run(`INSERT INTO http_cache VALUES ('a', '1', 5)`);
      expect(new HttpCache(db).get('a')).toEqual({ json: 1, fetchedAt: 5, etag: null });
      expect(new HttpCache(db).get('a')?.json).toBe(1);
    });

    test('falls back to cached data when chess.com is unreachable', async () => {
      const cache = new HttpCache(openDb(':memory:'));
      await source(twoMonths(), DEC_15, cache).src.recentGames('me', 1);
      const offline = new ChessComSource({
        cache,
        now: () => DEC_15 + FRESH_MS + 1,
        fetch: async () => {
          throw new Error('network down');
        },
      });
      expect((await offline.recentGames('me', 1)).length).toBe(2);
    });
  });
});

describe('months and monthGames', () => {
  test('lists months newest first as YYYY-MM', async () => {
    const { src } = source(twoMonths());
    expect(await src.months('me')).toEqual(['2026-12', '2026-11']);
  });
  test('fetches one month, newest first, variants skipped', async () => {
    const { src, requests } = source(twoMonths());
    const games = await src.monthGames('Me', '2026-12');
    expect(games.map((g) => g.endTime)).toEqual([t(10) * 1000, t(2) * 1000]);
    expect(requests.map((r) => r.url)).toEqual([MONTH('me', 2026, 12)]);
  });
  test('rejects a malformed month', async () => {
    const { src } = source(twoMonths());
    expect(src.monthGames('me', '2026-1')).rejects.toBeInstanceOf(ChessComError);
  });
});

describe('monthMayChange', () => {
  const url = MONTH('me', 2026, 11);
  test('the current month can change', () => expect(monthMayChange(url, Date.UTC(2026, 10, 20))).toBe(true));
  test('last month can change for 2 days into the new month', () => {
    expect(monthMayChange(url, Date.UTC(2026, 11, 1, 12))).toBe(true);
    expect(monthMayChange(url, Date.UTC(2026, 11, 3, 1))).toBe(false);
  });
  test('December rolls over to January', () => {
    expect(monthMayChange(MONTH('me', 2026, 12), Date.UTC(2027, 0, 1))).toBe(true);
    expect(monthMayChange(MONTH('me', 2026, 12), Date.UTC(2027, 0, 5))).toBe(false);
  });
});

describe('toSummary', () => {
  test('maps fields and keeps chess.com accuracies', () => {
    const s = toSummary(ccGame({ end: t(1), accuracies: true }))!;
    expect(s).toMatchObject({ timeClass: 'rapid', rated: true, endTime: t(1) * 1000, sourceAccuracy: { white: 81.2, black: 64.5 } });
    expect(s.id).toMatch(/^uuid-/);
  });
  test('falls back to the URL id when there is no uuid', () => {
    const g = { ...ccGame({ end: t(1) }), uuid: undefined };
    expect(toSummary(g)!.id).toBe(g.url.split('/').pop()!);
  });
  test('skips variants', () => expect(toSummary(ccGame({ end: t(1), rules: 'crazyhouse' }))).toBeNull());
});

describe('profiles', () => {
  const P = 'https://api.chess.com/pub/player/hikaru';
  const profileJson = {
    username: 'hikaru', // the API lowercases it
    name: 'Hikaru Nakamura',
    title: 'GM',
    avatar: 'https://images.chesscomfiles.com/x.png',
    country: 'https://api.chess.com/pub/country/US',
    joined: 1389043258,
    url: 'https://www.chess.com/member/Hikaru',
  };
  const stats = { chess_blitz: { last: { rating: 3300 } }, chess_bullet: { last: { rating: 3250 } }, tactics: { highest: { rating: 3000 } } };

  test('toProfile maps fields, the spelling from the URL, the country code and ratings', () => {
    expect(toProfile(profileJson, stats)).toEqual({
      username: 'Hikaru',
      name: 'Hikaru Nakamura',
      title: 'GM',
      avatar: profileJson.avatar,
      country: 'US',
      joined: 1389043258000,
      url: profileJson.url,
      ratings: { blitz: 3300, bullet: 3250 },
    });
    expect(toProfile({ username: 'x1', url: 'u' }, {})).toEqual({ username: 'x1', url: 'u', ratings: {} });
  });

  test('profile fetches the profile and stats (lowercased URL); unknown players are 404', async () => {
    const { src, requests } = source({ [P]: profileJson, [`${P}/stats`]: stats });
    expect((await src.profile('HIKARU')).ratings.blitz).toBe(3300);
    expect(requests.map((r) => r.url)).toEqual([P, `${P}/stats`]);
    expect(src.profile('nobody')).rejects.toMatchObject({ status: 404 });
  });

  test('missing stats still give a profile', async () => {
    const { src } = source({ [P]: profileJson });
    expect((await src.profile('hikaru')).ratings).toEqual({});
  });

  test('requests go one at a time, and a queued duplicate is served from the cache', async () => {
    let active = 0;
    let maxActive = 0;
    const urls: string[] = [];
    const cache = new HttpCache(openDb(':memory:'));
    const src = new ChessComSource({
      cache,
      now: () => DEC_15,
      fetch: async (url) => {
        urls.push(url);
        active++;
        maxActive = Math.max(maxActive, active);
        await Bun.sleep(5);
        active--;
        return Response.json(url.endsWith('/stats') ? stats : profileJson);
      },
    });
    await Promise.all([src.profile('hikaru'), src.profile('hikaru'), src.profile('hikaru')]);
    expect(maxActive).toBe(1);
    expect(urls).toEqual([P, `${P}/stats`]);
  });
});
