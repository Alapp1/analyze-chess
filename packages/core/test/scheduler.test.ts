import { describe, expect, test } from 'bun:test';
import { analyzeGame, gamePositions } from '../src/analyze.ts';
import { NO_BOOK } from '../src/book.ts';
import { parseGame, type ParsedGame } from '../src/pgn.ts';
import type { EngineSettings, PositionEval } from '../src/ports.ts';
import { AnalysisScheduler, type SchedulerEvent } from '../src/scheduler.ts';
import { FakeEngine, MemoryCache } from './helpers.ts';

const settings: EngineSettings = { nodes: 1000, multiPv: 2 };
const A = parseGame('1. e4 e5 2. Nf3 Nc6 3. Bb5 *'); // 6 positions
const B = parseGame('1. d4 d5 2. c4 *'); // 4 positions, shares the start position with A
const C = parseGame('1. c4 e5 *'); // 3 positions

function setup(engine = new FakeEngine()) {
  const cache = new MemoryCache();
  const scheduler = new AnalysisScheduler({ engine, cache, isBook: NO_BOOK }, settings);
  const events: SchedulerEvent[] = [];
  scheduler.subscribe((e) => events.push(e));
  return { engine, cache, scheduler, events };
}

const fensOf = (engine: FakeEngine) => engine.calls.map((c) => c.fen);
/** Position i of a game's positions (start position = 0). */
const at = (g: ParsedGame) => (i: number) => gamePositions(g)[i]!;

describe('AnalysisScheduler', () => {
  test('analyzes a game and produces the same result as analyzeGame', async () => {
    const { scheduler, events } = setup();
    const a = await scheduler.enqueue('a', A, 'background');
    const direct = await analyzeGame(A, { engine: new FakeEngine(), isBook: NO_BOOK }, settings);
    expect(a).toEqual(direct);
    expect(events.map((e) => e.type)).toEqual(['queued', 'progress', 'progress', 'progress', 'progress', 'progress', 'progress', 'done']);
  });

  test('progress events carry labels for the moves analyzed so far', async () => {
    const { scheduler, events } = setup();
    await scheduler.enqueue('a', A, 'background');
    const progress = events.filter((e) => e.type === 'progress');
    expect(progress.map((e) => e.moves.length)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(progress.map((e) => e.done)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test('an opened game preempts pre-analysis, which then resumes where it stopped', async () => {
    const { scheduler, engine } = setup();
    scheduler.subscribe((e) => {
      if (e.type === 'progress' && e.gameId === 'a' && e.done === 2) void scheduler.enqueue('b', B, 'open');
    });
    void scheduler.enqueue('a', A, 'background');
    await scheduler.idle();

    const a = at(A);
    const b = at(B);
    // B's start position is the same as A's and comes from the position cache.
    expect(fensOf(engine)).toEqual([a(0), a(1), b(1), b(2), b(3), a(2), a(3), a(4), a(5)]);
  });

  test('no position is ever analyzed twice', async () => {
    const { scheduler, engine } = setup();
    scheduler.subscribe((e) => {
      if (e.type === 'progress' && e.gameId === 'a' && e.done === 3) void scheduler.enqueue('b', B, 'open');
    });
    void scheduler.enqueue('a', A, 'background');
    void scheduler.enqueue('c', C, 'background');
    await scheduler.idle();
    const fens = fensOf(engine);
    expect(new Set(fens).size).toBe(fens.length);
  });

  test('opening a queued pre-analysis job promotes it and keeps one promise', async () => {
    const { scheduler, engine } = setup();
    const pa = scheduler.enqueue('a', A, 'background');
    const pb = scheduler.enqueue('b', B, 'background');
    let promoted: Promise<unknown> | undefined;
    scheduler.subscribe((e) => {
      if (e.type === 'progress' && e.gameId === 'a' && e.done === 1) promoted = scheduler.enqueue('b', B, 'open');
    });
    await Promise.all([pa, pb]);
    expect(promoted).toBe(pb);
    const b = at(B);
    const a = at(A);
    expect(fensOf(engine)).toEqual([a(0), b(1), b(2), b(3), a(1), a(2), a(3), a(4), a(5)]);
  });

  test('opening a half-analyzed game keeps its progress', async () => {
    const { scheduler, engine } = setup();
    scheduler.subscribe((e) => {
      if (e.type === 'progress' && e.gameId === 'a' && e.done === 3) {
        void scheduler.enqueue('c', C, 'open');
        void scheduler.enqueue('a', A, 'open'); // re-opened after C: most recent open runs first
      }
    });
    void scheduler.enqueue('a', A, 'background');
    await scheduler.idle();
    expect(engine.calls.length).toBe(6 + 2); // A's 6 positions + C's 2 new ones, nothing redone
    const a = at(A);
    expect(fensOf(engine).slice(3, 6)).toEqual([a(3), a(4), a(5)]); // A continued straight away
  });

  test('the most recently opened game runs first', async () => {
    const { scheduler, engine } = setup();
    void scheduler.enqueue('a', A, 'background');
    void scheduler.enqueue('b', B, 'open');
    void scheduler.enqueue('c', C, 'open');
    await scheduler.idle();
    const c = at(C);
    const b = at(B);
    // A's cache check ran first; then C (opened last), then B, then A.
    expect(fensOf(engine).slice(0, 5)).toEqual([c(0), c(1), c(2), b(1), b(2)]);
  });

  test('enqueuing the same game twice does the work once', async () => {
    const { scheduler, engine } = setup();
    const p1 = scheduler.enqueue('a', A, 'background');
    const p2 = scheduler.enqueue('a', A, 'background');
    expect(p2).toBe(p1);
    await p1;
    expect(engine.calls.length).toBe(6);
  });

  test('a game with a cached analysis finishes without engine calls', async () => {
    const { scheduler, engine, cache, events } = setup();
    await analyzeGame(A, { engine: new FakeEngine(), cache, isBook: NO_BOOK }, settings);
    const a = await scheduler.enqueue('a', A, 'background');
    expect(engine.calls.length).toBe(0);
    expect(a.moves.length).toBe(5);
    expect(events.map((e) => e.type)).toEqual(['queued', 'done']);
  });

  test('stores finished analyses under keyFor(game)', async () => {
    const { scheduler, cache } = setup();
    await scheduler.enqueue('a', A, 'background');
    expect(await cache.getGame(scheduler.keyFor(A))).not.toBeNull();
  });

  test('an engine error fails that job only; the queue keeps going', async () => {
    class Flaky extends FakeEngine {
      override async analyze(fen: string, s: EngineSettings): Promise<PositionEval> {
        if (fen === gamePositions(A)[2]) throw new Error('engine crashed');
        return super.analyze(fen, s);
      }
    }
    const { scheduler, events } = setup(new Flaky());
    const pa = scheduler.enqueue('a', A, 'background');
    const pb = scheduler.enqueue('b', B, 'background');
    await expect(pa).rejects.toThrow('engine crashed');
    expect((await pb).moves.length).toBe(3);
    expect(events).toContainEqual({ type: 'error', gameId: 'a', message: 'engine crashed' });
  });

  test('status and partial labels while running', async () => {
    const { scheduler } = setup();
    const seen: unknown[] = [];
    scheduler.subscribe((e) => {
      if (e.type === 'progress' && e.gameId === 'a' && e.done === 3) {
        seen.push(scheduler.status('a'), scheduler.status('b'), scheduler.partial('a').length, scheduler.queue());
      }
    });
    void scheduler.enqueue('a', A, 'background');
    void scheduler.enqueue('b', B, 'background');
    await scheduler.idle();
    expect(seen).toEqual([
      { state: 'running', priority: 'background', phase: 'full', done: 3, total: 6 },
      { state: 'queued', priority: 'background', phase: 'full', done: 0, total: 4 },
      2,
      ['a', 'b'],
    ]);
    expect(scheduler.status('a')).toBeNull(); // finished jobs leave the queue
  });

  test('idle() resolves immediately when there is nothing to do', async () => {
    const { scheduler } = setup();
    await scheduler.idle();
  });

  test('a throwing listener does not break analysis', async () => {
    const { scheduler } = setup();
    scheduler.subscribe(() => {
      throw new Error('listener bug');
    });
    expect((await scheduler.enqueue('c', C, 'background')).moves.length).toBe(2);
  });
});
