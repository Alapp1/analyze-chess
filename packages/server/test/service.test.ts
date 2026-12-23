import { describe, expect, test } from 'bun:test';
import { AnalysisScheduler, createOpeningBook, NO_BOOK, parseGame, type OpeningEntry, type GameSource, type GameSummary, type ReviewEvent, importedSummary } from '@app/core';
import { SqliteAnalysisCache } from '../src/cache/sqlite.ts';
import { toSummary } from '../src/chesscom.ts';
import { AppStore, openDb } from '../src/db.ts';
import { BadRequestError, LocalReviewService, NotFoundError } from '../src/service.ts';
import { FakeEngine } from '../../core/test/helpers.ts';
import { ccGame } from './fixtures.ts';

/** Six games, newest first: g0 is the newest. */
function makeGames(): GameSummary[] {
  const first = ['e4', 'd4', 'c4', 'Nf3', 'g3', 'b3'];
  return first.map((m, i) => ({
    ...toSummary(ccGame({ end: 2_000_000 - i * 1000, pgn: `[White "Me"]\n[Black "Opp"]\n\n1. ${m} e5 2. h3 Nc6 *` }))!,
    id: `g${i}`,
  }));
}

class FakeSource implements GameSource {
  calls = 0;
  constructor(public games: GameSummary[]) {}
  async recentGames() {
    this.calls++;
    return this.games;
  }
  async months() {
    return ['2026-12', '2026-11'];
  }
  async monthGames(_user: string, month: string) {
    return month === '2026-11' ? [{ ...this.games[0]!, id: 'nov1' }] : this.games;
  }
}

function setup(opts: { db?: ReturnType<typeof openDb>; preAnalyzeCount?: number; games?: GameSummary[]; quick?: boolean } = {}) {
  const db = opts.db ?? openDb(':memory:');
  const engine = new FakeEngine();
  const cache = new SqliteAnalysisCache(db);
  const store = new AppStore(db);
  const scheduler = new AnalysisScheduler({ engine, cache, isBook: NO_BOOK }, { nodes: opts.quick ? 2 : 1, multiPv: 2 }, opts.quick ? { nodes: 1, multiPv: 2 } : null);
  const source = new FakeSource(opts.games ?? makeGames());
  const service = new LocalReviewService({ source, scheduler, store });
  store.saveSettings({ username: 'Me', preAnalyzeCount: opts.preAnalyzeCount ?? 2 });
  return { db, engine, scheduler, service, source, store };
}

describe('settings', () => {
  test('recentGames requires a username', async () => {
    const { service } = setup();
    await service.saveSettings({ username: null });
    expect(service.recentGames()).rejects.toBeInstanceOf(BadRequestError);
  });

  test('validates and trims the username', async () => {
    const { service } = setup();
    expect((await service.saveSettings({ username: '  AidenLapp ' })).username).toBe('AidenLapp');
    expect(service.saveSettings({ username: 'bad name!' })).rejects.toBeInstanceOf(BadRequestError);
    expect((await service.saveSettings({ username: '' })).username).toBeNull();
  });

  test('validates preAnalyzeCount', async () => {
    const { service } = setup();
    expect((await service.saveSettings({ preAnalyzeCount: 8 })).preAnalyzeCount).toBe(8);
    expect(service.saveSettings({ preAnalyzeCount: -1 })).rejects.toBeInstanceOf(BadRequestError);
  });

  test('settings persist', async () => {
    const db = openDb(':memory:');
    setup({ db });
    expect(await new AppStore(db).getSettings()).toEqual({ username: 'Me', preAnalyzeCount: 2 });
  });
});

describe('recentGames and pre-analysis', () => {
  test('lists games newest first and queues the newest N for pre-analysis', async () => {
    const { service, scheduler } = setup();
    const items = await service.recentGames();
    expect(items.map((i) => i.summary.id)).toEqual(['g0', 'g1', 'g2', 'g3', 'g4', 'g5']);
    expect(items.map((i) => i.analysis.state)).toEqual(['running', 'queued', 'none', 'none', 'none', 'none']);
    expect(scheduler.queue()).toEqual(['g0', 'g1']);
  });

  test('finished games show accuracies, and nothing is queued again', async () => {
    const { service, scheduler, engine } = setup();
    await service.recentGames();
    await scheduler.idle();
    const calls = engine.calls.length;

    const items = await service.recentGames();
    expect(items[0]!.analysis).toMatchObject({ state: 'done', accuracy: { white: expect.any(Number) } });
    expect(items[1]!.analysis.state).toBe('done');
    expect(items[2]!.analysis.state).toBe('none'); // only the newest 2 are pre-analyzed
    await scheduler.idle();
    expect(engine.calls.length).toBe(calls);
  });

  test('analyses survive a restart (new service, same database)', async () => {
    const first = setup();
    await first.service.recentGames();
    await first.scheduler.idle();

    const second = setup({ db: first.db, games: first.source.games });
    const items = await second.service.recentGames();
    expect(items.slice(0, 2).map((i) => i.analysis.state)).toEqual(['done', 'done']);
    expect(second.engine.calls.length).toBe(0);
  });

  test('pre-analysis can be turned off', async () => {
    const { service, scheduler } = setup({ preAnalyzeCount: 0 });
    await service.recentGames();
    expect(scheduler.queue()).toEqual([]);
  });

  test('an unreadable PGN shows as an error instead of failing the list', async () => {
    const games = makeGames();
    games[3] = { ...games[3]!, pgn: '1. e4 e5 2. Ke3 *' };
    const { service } = setup({ games });
    const items = await service.recentGames();
    expect(items[3]!.analysis.state).toBe('error');
    expect(items.length).toBe(6);
  });
});

describe('openGame', () => {
  test('unknown ids are NotFound', async () => {
    const { service } = setup();
    expect(service.openGame('nope')).rejects.toBeInstanceOf(NotFoundError);
  });

  test('opening a game moves it to the front of the queue and streams its analysis', async () => {
    const { service, scheduler } = setup();
    await service.recentGames(); // queues g0, g1
    const events: ReviewEvent[] = [];
    service.subscribe((e) => events.push(e));

    const view = await service.openGame('g4');
    expect(view.game.moves.length).toBeGreaterThan(0);
    expect(view.analysis).toBeNull();
    expect(scheduler.queue()[0]).toBe('g4');

    await scheduler.idle();
    const g4 = events.filter((e) => e.gameId === 'g4');
    expect(g4.some((e) => e.type === 'progress')).toBe(true);
    expect(g4.find((e) => e.type === 'done')).toBeDefined();
    expect(g4.at(-1)).toMatchObject({ type: 'status', status: { state: 'done' } });

    const again = await service.openGame('g4');
    expect(again.analysis).not.toBeNull();
    expect(again.status.state).toBe('done');
  });
});

describe('a game being refined', () => {
  test('lists keep the quick accuracy, and peeking neither starts nor reorders analysis', async () => {
    const { service, scheduler } = setup({ preAnalyzeCount: 0, quick: true });
    expect((await service.peekGame('g1').catch((e: unknown) => e)) instanceof NotFoundError).toBe(true);
    await service.recentGames();
    expect((await service.peekGame('g1')).analysis).toBeNull();
    expect(scheduler.queue()).toEqual([]);

    const ready = new Promise<void>((resolve) => service.subscribe((e) => e.type === 'provisional' && e.gameId === 'g1' && resolve()));
    await service.openGame('g1');
    await ready;
    await service.openGame('g2');
    const queue = scheduler.queue();
    const item = (await service.recentGames())[1]!;
    expect(item.analysis).toMatchObject({ phase: 'refining', accuracy: { white: expect.any(Number), black: expect.any(Number) } });
    expect((await service.peekGame('g1')).analysis?.provisional).toBe(true);
    expect(scheduler.queue()).toEqual(queue);
    await scheduler.idle();
    expect((await service.recentGames())[1]!.analysis.state).toBe('done');
  });
});

describe('months', () => {
  test('lists months and a month\'s games, without pre-analysis', async () => {
    const { service, scheduler } = setup();
    expect(await service.months()).toEqual(['2026-12', '2026-11']);
    const nov = await service.monthGames('2026-11');
    expect(nov.map((i) => i.summary.id)).toEqual(['nov1']);
    expect(scheduler.queue()).toEqual([]);
  });

  test('games from a month can be opened', async () => {
    const { service } = setup();
    await service.monthGames('2026-11');
    expect((await service.openGame('nov1')).summary.id).toBe('nov1');
  });
});

describe('importPgn', () => {
  const PGN = '[White "Morphy"]\n[Black "Duke"]\n[Result "1-0"]\n[Date "1858.11.02"]\n\n1. e4 e5 2. Nf3 d6 1-0';

  test('stores the game so it can be opened and analyzed', async () => {
    const { service, scheduler } = setup();
    const { id } = await service.importPgn(PGN);
    expect(id).toMatch(/^pgn-/);
    const view = await service.openGame(id);
    expect(view.summary.white.username).toBe('Morphy');
    expect(view.game.moves.length).toBe(4);
    await scheduler.idle();
    expect((await service.openGame(id)).analysis).not.toBeNull();
  });

  test('importing the same game twice gives the same id', async () => {
    const { service } = setup();
    expect((await service.importPgn(PGN)).id).toBe((await service.importPgn(PGN + '\n')).id);
  });

  test('rejects empty, unreadable and move-less PGNs', async () => {
    const { service } = setup();
    expect(service.importPgn('')).rejects.toBeInstanceOf(BadRequestError);
    expect(service.importPgn('1. e4 e5 2. Ke3')).rejects.toThrow(/Ke3/);
    expect(service.importPgn('[White "x"]\n\n*')).rejects.toThrow(/no moves/);
  });

  test('importedSummary reads players, ratings, result and date from headers', () => {
    const s = importedSummary(parseGame('[White "A"]\n[Black "B"]\n[WhiteElo "1500"]\n[Result "0-1"]\n[UTCDate "2026.12.01"]\n\n1. e4 *'), 'x', 0);
    expect(s).toMatchObject({
      white: { username: 'A', rating: 1500, result: 'lose' },
      black: { username: 'B', rating: 0, result: 'win' },
      timeClass: 'imported',
      endTime: Date.UTC(2026, 11, 1, 12),
    });
    const anon = importedSummary(parseGame('1. e4 *'), 'x', 42);
    expect(anon).toMatchObject({ white: { username: 'White' }, black: { username: 'Black' }, endTime: 42 });
  });
});

describe('liveEval', () => {
  test('streams an evaluation for any position', async () => {
    const { service, scheduler } = setup();
    const got: boolean[] = [];
    service.liveEval('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', (_, final) => got.push(final));
    await scheduler.idle();
    expect(got.at(-1)).toBe(true);
  });

  test('progress events carry position evaluations for the eval bar and graph', async () => {
    const { service, scheduler } = setup();
    await service.recentGames();
    const view = await service.openGame('g3');
    expect(view.partialPositions).toEqual([]);
    const events: ReviewEvent[] = [];
    service.subscribe((e) => events.push(e));
    await scheduler.idle();
    const progress = events.filter((e) => e.type === 'progress' && e.gameId === 'g3');
    expect(progress.every((e) => e.type === 'progress' && e.position.lines.length > 0 || (e.type === 'progress' && !!e.position.terminal))).toBe(true);
  });
});

describe('openings', () => {
  test('list items carry the most specific opening the game reached', async () => {
    const after = (pgn: string) => parseGame(pgn).moves.at(-1)!.fenAfter;
    const entries = [[after('1. e4'), 'B00', "King's Pawn Game"], [after('1. d4'), 'A40', "Queen's Pawn Game"], [after('1. e4 e5')]] as OpeningEntry[];
    const db = openDb(':memory:');
    const base = setup({ db });
    const service = new LocalReviewService({
      source: base.source,
      scheduler: base.scheduler,
      store: base.store,
      openings: { book: createOpeningBook(entries), entries },
    });
    const items = await service.recentGames();
    expect(items[0]!.opening).toEqual({ eco: 'B00', name: "King's Pawn Game", ply: 1 }); // 1. e4 e5 2. h3 …
    expect(items[1]!.opening?.eco).toBe('A40'); // 1. d4 …
    expect(items[2]!.opening).toBeNull(); // 1. c4 … isn't in this small book
    expect(await service.openingBook()).toEqual(entries);
  });

  test("chess.com's own opening name wins, with the ply its moves reach", async () => {
    const after = (pgn: string) => parseGame(pgn).moves.at(-1)!.fenAfter;
    const entries = [[after('1. e4'), 'B00', "King's Pawn Game"], [after('1. e4 c6'), 'B10', 'Caro-Kann Defense']] as OpeningEntry[];
    const theory = { positions: entries.length, lines: [['B10', 'Caro-Kann Defense', 'e4 c6'] as [string, string, string]], edges: [] };
    const db = openDb(':memory:');
    const base = setup({ db });
    const service = new LocalReviewService({
      source: base.source,
      scheduler: base.scheduler,
      store: base.store,
      openings: { book: createOpeningBook(entries), entries, theory },
    });
    const pgn = (ecoUrl: string) => `[ECO "B12"]\n[ECOUrl "${ecoUrl}"]\n\n1. e4 c6 2. Nc3 d5 3. Nf3 *`;
    const { id } = await service.importPgn(pgn('https://www.chess.com/openings/Caro-Kann-Defense-2.Nc3-d5'));
    expect((await service.openGame(id)).opening).toEqual({ eco: 'B12', name: 'Caro-Kann Defense: 2.Nc3 d5', ply: 4 });
    // A name without moves only gets a depth when it matches the Lichess name.
    const plain = await service.importPgn(pgn('https://www.chess.com/openings/Caro-Kann-Defense'));
    expect((await service.openGame(plain.id)).opening).toEqual({ eco: 'B12', name: 'Caro-Kann Defense', ply: 2 });
  });

  test('without opening data, openings are null and the book is empty', async () => {
    const { service } = setup();
    expect((await service.recentGames())[0]!.opening).toBeNull();
    expect(await service.openingBook()).toEqual([]);
  });
});
