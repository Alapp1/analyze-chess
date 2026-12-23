import { describe, expect, test } from 'bun:test';
import { INITIAL_FEN, mainLine, playSan, playUci, type ExplorerResult, type OpeningExplorer } from '@app/core';
import { HttpCache, openDb } from '../src/db.ts';
import { EXPLORER_FRESH_MS, ExplorerUnavailableError, LichessExplorer, RATE_LIMIT_PAUSE_MS } from '../src/explorer.ts';

const move = (uci: string, san: string, games: number) => ({ uci, san, white: games / 2, draws: games / 4, black: games / 4, averageRating: 2400, game: null, opening: null });

function setup(responder: (url: string) => Response | Promise<Response>) {
  let clock = 1_000_000;
  const calls: string[] = [];
  const cache = new HttpCache(openDb(':memory:'));
  const ex = new LichessExplorer({
    cache,
    now: () => clock,
    fetch: async (url) => {
      calls.push(url);
      return responder(url);
    },
  });
  return { ex, calls, tick: (ms: number) => (clock += ms) };
}

const ok = (body: object) => Response.json(body);

describe('LichessExplorer', () => {
  test('asks the Masters endpoint by position, ignoring move counters, and caches', async () => {
    const { ex, calls } = setup(() => ok({ white: 1, draws: 1, black: 1, moves: [move('e2e4', 'e4', 100)] }));
    await ex.masters(INITIAL_FEN);
    await ex.masters(INITIAL_FEN.replace(' 0 1', ' 7 30'));
    expect(calls.length).toBe(1);
    expect(calls[0]).toStartWith('https://explorer.lichess.ovh/masters?fen=');
    expect(decodeURIComponent(calls[0]!)).toContain('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  });

  test("castling comes back as standard UCI; moves that aren't legal are dropped", async () => {
    const fen = playSan(INITIAL_FEN, 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6'.split(' ')).at(-1)!.fenAfter;
    const { ex } = setup(() => ok({ white: 1, draws: 1, black: 1, moves: [move('e1h1', 'O-O', 50), move('a1a8', 'Ra8', 1)] }));
    const r = await ex.masters(fen);
    expect(r.moves.map((m) => m.uci)).toEqual(['e1g1']);
  });

  test('refreshes after 30 days', async () => {
    const { ex, calls, tick } = setup(() => ok({ white: 0, draws: 0, black: 0, moves: [] }));
    await ex.masters(INITIAL_FEN);
    tick(EXPLORER_FRESH_MS + 1);
    await ex.masters(INITIAL_FEN);
    expect(calls.length).toBe(2);
  });

  test('a 429 pauses network lookups for a minute; cached positions still work', async () => {
    let limited = false;
    const { ex, calls, tick } = setup(() => (limited ? new Response('', { status: 429 }) : ok({ white: 1, draws: 0, black: 0, moves: [] })));
    await ex.masters(INITIAL_FEN); // cached
    limited = true;
    const other = playSan(INITIAL_FEN, ['e4'])[0]!.fenAfter;
    await expect(ex.masters(other)).rejects.toBeInstanceOf(ExplorerUnavailableError);
    const before = calls.length;
    await expect(ex.masters(playSan(INITIAL_FEN, ['d4'])[0]!.fenAfter)).rejects.toBeInstanceOf(ExplorerUnavailableError);
    expect(calls.length).toBe(before); // paused: no request sent
    expect((await ex.masters(INITIAL_FEN)).white).toBe(1);
    limited = false;
    tick(RATE_LIMIT_PAUSE_MS + 1);
    await ex.masters(other);
    expect(calls.length).toBe(before + 1);
  });

  test('offline: stale cache is used, otherwise a clear error', async () => {
    let online = true;
    const { ex, tick } = setup(() => {
      if (!online) throw new TypeError('network down');
      return ok({ white: 5, draws: 0, black: 0, moves: [] });
    });
    await ex.masters(INITIAL_FEN);
    online = false;
    tick(EXPLORER_FRESH_MS + 1);
    expect((await ex.masters(INITIAL_FEN)).white).toBe(5);
    await expect(ex.masters(playSan(INITIAL_FEN, ['c4'])[0]!.fenAfter)).rejects.toThrow("Can't reach");
  });

  test('requests go one at a time', async () => {
    let active = 0;
    let max = 0;
    const { ex } = setup(async () => {
      active++;
      max = Math.max(max, active);
      await Bun.sleep(5);
      active--;
      return ok({ white: 0, draws: 0, black: 0, moves: [] });
    });
    await Promise.all(['e4', 'd4', 'c4', 'Nf3'].map((m) => ex.masters(playSan(INITIAL_FEN, [m])[0]!.fenAfter)));
    expect(max).toBe(1);
  });
});

describe('mainLine', () => {
  /** A fake database: e4 (900 games) → e5 (800) → Nf3 (700) → Nc6 (10, too few). */
  const db: Record<string, ExplorerResult['moves']> = {
    '': [move('e2e4', 'e4', 900), move('d2d4', 'd4', 600)],
    e4: [move('e7e5', 'e5', 800)],
    'e4 e5': [move('g1f3', 'Nf3', 700)],
    'e4 e5 Nf3': [move('b8c6', 'Nc6', 10)],
  };
  const fenOf = (sans: string) => (sans ? playSan(INITIAL_FEN, sans.split(' ')).at(-1)!.fenAfter : INITIAL_FEN);
  const fake: OpeningExplorer = {
    async masters(fen) {
      const key = Object.keys(db).find((k) => fenOf(k).split(' ').slice(0, 4).join(' ') === fen.split(' ').slice(0, 4).join(' '));
      return { white: 0, draws: 0, black: 0, moves: key === undefined ? [] : db[key]! };
    },
  };
  const play = (f: string, u: string) => playUci(f, u).fenAfter;

  test('follows the most-played move until games get too few', async () => {
    expect(await mainLine(fake, INITIAL_FEN, play, 60, 300)).toEqual(['e2e4', 'e7e5', 'g1f3']);
  });

  test('respects the ply limit and the minimum', async () => {
    expect(await mainLine(fake, INITIAL_FEN, play, 2, 300)).toEqual(['e2e4', 'e7e5']);
    expect(await mainLine(fake, INITIAL_FEN, play, 60, 5)).toEqual(['e2e4', 'e7e5', 'g1f3', 'b8c6']);
    expect(await mainLine(fake, fenOf('e4 e5 Nf3 Nc6'), play)).toEqual([]);
  });
});
