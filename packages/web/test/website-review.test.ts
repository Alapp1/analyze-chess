import { describe, expect, test } from 'bun:test';
import { parseGame, UciEngine, type GameListItem, type GameSummary, type GameView, type ReviewEvent, type ReviewService } from '@app/core';
import { FakeEngine, MemoryCache } from '../../core/test/helpers.ts';
import { BrowserEngine, browserEngines, engineCount } from '../src/website/engine.ts';
import { BrowserReviewService } from '../src/website/review.ts';
import type { Accuracy, BrowserStorage } from '../src/website/storage.ts';

class MemoryStorage extends MemoryCache implements BrowserStorage {
  accuracy = new Map<string, Accuracy>();
  imported = new Map<string, GameSummary>();
  getAccuracy = async (id: string) => this.accuracy.get(id) ?? null;
  putAccuracy = async (id: string, a: Accuracy) => void this.accuracy.set(id, a);
  getImported = async (id: string) => this.imported.get(id) ?? null;
  putImported = async (s: GameSummary) => void this.imported.set(s.id, s);
}

const PGN = '[White "Me"]\n[Black "Rival"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0';
const summary = { id: 'g1', pgn: PGN } as GameSummary;
const item: GameListItem = { summary, analysis: { state: 'none' } };
const http = {
  peekGame: async (id: string): Promise<GameView> => {
    if (id !== 'g1') throw new Error(`unknown game ${id}`);
    return { summary, game: parseGame(PGN), analysis: null, partial: [], partialPositions: [], status: { state: 'none' } };
  },
  recentGames: async () => [item],
  openingBook: async () => [],
  openingTheory: async () => ({ positions: 0, lines: [], moves: [] }),
} as unknown as ReviewService;

const finished = (s: ReviewService, id: string) => new Promise<void>((resolve) => s.subscribe((e: ReviewEvent) => e.type === 'done' && e.gameId === id && resolve()));

describe('reviews in the browser', () => {
  test('opening a game analyzes it here; lists and later visits then have the result', async () => {
    const storage = new MemoryStorage();
    const service = new BrowserReviewService(http, new FakeEngine(), storage);
    expect((await service.recentGames())[0]!.analysis).toEqual({ state: 'none' });
    expect((await service.peekGame('g1')).status.state).toBe('none'); // a preview never starts it
    const done = finished(service, 'g1');
    const view = await service.openGame('g1');
    expect(['queued', 'running']).toContain(view.status.state);
    await done;
    expect((await service.recentGames())[0]!.analysis.state).toBe('done');
    // A new visit: nothing in memory, only what was stored. No searching.
    const engine = new FakeEngine();
    const later = new BrowserReviewService(http, engine, storage);
    expect((await later.recentGames())[0]!.analysis.state).toBe('done');
    expect((await later.openGame('g1')).analysis?.moves).toHaveLength(6);
    expect(engine.calls).toHaveLength(0);
  });

  test('pasted games are kept and reviewed without the server', async () => {
    const service = new BrowserReviewService(http, new FakeEngine(), new MemoryStorage());
    const { id } = await service.importPgn(PGN);
    const done = finished(service, id);
    expect((await service.openGame(id)).summary.white.username).toBe('Me');
    await done;
    expect((await service.peekGame(id)).analysis).not.toBeNull();
    expect(service.importPgn('  ')).rejects.toThrow('empty');
  });

  test('live evaluation stopped before it starts never searches', async () => {
    const engine = new FakeEngine();
    const service = new BrowserReviewService(http, engine, new MemoryStorage());
    service.liveEval(parseGame(PGN).moves[0]!.fenAfter, () => {})();
    await Bun.sleep(5);
    expect(engine.calls).toHaveLength(0);
  });
});

/** A worker that answers like Stockfish. */
function fakeWorker() {
  const sent: string[] = [];
  const w = {
    sent,
    onmessage: null as ((e: { data: string }) => void) | null,
    onerror: null as (() => void) | null,
    terminated: false,
    terminate: () => void (w.terminated = true),
    postMessage(command: string) {
      sent.push(command);
      const say = (line: string) => queueMicrotask(() => w.onmessage?.({ data: line }));
      if (command === 'uci') say('uciok');
      if (command === 'isready') say('readyok');
      if (command.startsWith('go')) {
        say('info depth 5 multipv 1 score cp 30 nodes 900 pv e2e4 e7e5');
        say('bestmove e2e4');
      }
    },
  };
  return w;
}
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('BrowserEngine', () => {
  test('starts on the first search and reuses the worker', async () => {
    const workers: ReturnType<typeof fakeWorker>[] = [];
    const engine = new BrowserEngine(() => (workers.push(fakeWorker()), workers.at(-1) as unknown as Worker));
    expect(workers).toHaveLength(0);
    const r = await engine.analyze(START, { nodes: 1000, multiPv: 1 });
    expect(r.lines[0]).toEqual({ moves: ['e2e4', 'e7e5'], score: { cp: 30 }, depth: 5 });
    await engine.analyze(START, { nodes: 1000, multiPv: 1 });
    expect(workers).toHaveLength(1);
  });

  test('a crash fails the search with a clear message, and the next one starts a new worker', async () => {
    const workers: ReturnType<typeof fakeWorker>[] = [];
    const engine = new BrowserEngine(() => (workers.push(fakeWorker()), workers.at(-1) as unknown as Worker));
    await engine.analyze(START, { nodes: 1000, multiPv: 1 });
    const post = workers[0]!.postMessage;
    workers[0]!.postMessage = (c) => (c.startsWith('go') ? queueMicrotask(() => workers[0]!.onerror?.()) : post(c));
    expect(engine.analyze(START, { nodes: 1000, multiPv: 1 })).rejects.toThrow('Reload the page');
    await Bun.sleep(5);
    expect(workers[0]!.terminated).toBe(true);
    expect((await engine.analyze(START, { nodes: 1000, multiPv: 1 })).lines).toHaveLength(1);
    expect(workers).toHaveLength(2);
  });

  test('stopping while it is still starting cancels that search', async () => {
    const w = fakeWorker();
    const engine = new BrowserEngine(() => w as unknown as Worker);
    const search = engine.analyze(START, { nodes: 1000, multiPv: 1 });
    engine.stop();
    expect((await search).lines).toEqual([]);
    expect(w.sent.some((c) => c.startsWith('go'))).toBe(false);
  });
});

describe('several engines', () => {
  test('two cores stay free, and phones run fewer', () => {
    expect([undefined, 1, 2, 4, 8, 10, 32].map((c) => engineCount(c, false))).toEqual([1, 1, 1, 2, 6, 8, 8]);
    expect([undefined, 4, 6, 8].map((c) => engineCount(c, true))).toEqual([1, 2, 3, 3]);
  });

  test('helpers wait for the main engine, so it is downloaded once', async () => {
    const workers: ReturnType<typeof fakeWorker>[] = [];
    let release = () => {};
    const { engine, helpers } = browserEngines(2, () => {
      const w = fakeWorker();
      if (workers.push(w) === 1) {
        const post = w.postMessage;
        w.postMessage = (c) => (c === 'uci' ? void (release = () => post(c)) : post(c));
      }
      return w as unknown as Worker;
    });
    const searches = [engine, helpers[0]!].map((e) => e.analyze(START, { nodes: 1000, multiPv: 1 }));
    await Bun.sleep(5);
    expect(workers).toHaveLength(1);
    release();
    for (const r of await Promise.all(searches)) expect(r.lines).toHaveLength(1);
    expect(workers).toHaveLength(2);
  });
});

test('an engine that has failed refuses later searches', async () => {
  const engine = new UciEngine('x', () => {});
  engine.fail(new Error('gone'));
  expect(engine.analyze(START, { nodes: 1, multiPv: 1 })).rejects.toThrow('gone');
});
