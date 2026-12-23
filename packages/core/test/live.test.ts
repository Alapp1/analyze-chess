import { describe, expect, test } from 'bun:test';
import { gamePositions } from '../src/analyze.ts';
import { NO_BOOK } from '../src/book.ts';
import { parseGame } from '../src/pgn.ts';
import type { Engine, EngineSettings, PositionEval } from '../src/ports.ts';
import { AnalysisScheduler } from '../src/scheduler.ts';
import { firstLegalUci, MemoryCache } from './helpers.ts';

/**
 * An engine whose searches stay open until the test calls finish(), or until stop() is called
 * (which returns a "shallow" depth-1 result, like a real engine stopped early).
 */
class ControlledEngine implements Engine {
  readonly id = 'controlled';
  calls: { fen: string; settings: EngineSettings; result?: 'finished' | 'stopped' }[] = [];
  private pending: { fen: string; resolve: (e: PositionEval) => void; onInfo?: (e: PositionEval, nodes: number) => void; call: number } | null = null;

  analyze(fen: string, settings: EngineSettings, onInfo?: (e: PositionEval, nodes: number) => void): Promise<PositionEval> {
    if (this.pending) throw new Error('engine is busy: the scheduler must run one search at a time');
    this.calls.push({ fen, settings });
    return new Promise((resolve) => (this.pending = { fen, resolve, onInfo, call: this.calls.length - 1 }));
  }
  private settle(depth: number, how: 'finished' | 'stopped') {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    this.calls[p.call]!.result = how;
    p.resolve({ fen: p.fen, lines: [{ moves: [firstLegalUci(p.fen)], score: { cp: depth }, depth }] });
  }
  stop() {
    this.settle(1, 'stopped');
  }
  finish() {
    this.settle(20, 'finished');
  }
  info(depth: number) {
    this.pending?.onInfo?.({ fen: this.pending.fen, lines: [{ moves: [firstLegalUci(this.pending.fen)], score: { cp: depth }, depth }] }, depth * 1000);
  }
  get busyWith(): string | null {
    return this.pending?.fen ?? null;
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const settings: EngineSettings = { nodes: 1000, multiPv: 2 };
const GAME = parseGame('1. e4 e5 *');
const [P0, P1, P2] = gamePositions(GAME) as [string, string, string];
const EXPLORE = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1';
const EXPLORE2 = 'rnbqkbnr/pppppppp/8/8/2P5/8/PP1PPPPP/RNBQKBNR b KQkq - 0 1';

function setup() {
  const engine = new ControlledEngine();
  const cache = new MemoryCache();
  const scheduler = new AnalysisScheduler({ engine, cache, isBook: NO_BOOK }, settings);
  return { engine, cache, scheduler };
}

/** Finishes searches until the scheduler is idle. */
async function drain(engine: ControlledEngine, scheduler: AnalysisScheduler) {
  const idle = scheduler.idle();
  let done = false;
  void idle.then(() => (done = true));
  while (!done) {
    await tick();
    engine.finish();
  }
}

describe('live eval', () => {
  test('preempts a running game search, discards its shallow result, and redoes that position', async () => {
    const { engine, cache, scheduler } = setup();
    void scheduler.enqueue('g', GAME, 'background');
    await tick();
    expect(engine.busyWith).toBe(P0);

    const updates: [number, boolean][] = [];
    scheduler.liveEval(EXPLORE, (e, final) => updates.push([e.lines[0]!.depth, final]));
    await tick();
    expect(engine.calls[0]!.result).toBe('stopped');
    expect(engine.busyWith).toBe(EXPLORE);
    expect(cache.positions.size).toBe(0); // the stopped search was not cached

    engine.info(5);
    engine.info(9);
    engine.finish();
    await drain(engine, scheduler);

    expect(updates).toEqual([
      [5, false],
      [9, false],
      [20, true],
    ]);
    expect(engine.calls.map((c) => c.fen)).toEqual([P0, EXPLORE, P0, P1, P2]);
    // Every cached game position is a full-depth result.
    expect([...cache.positions.values()].every((p) => p.lines[0]!.depth === 20)).toBe(true);
  });

  test('uses its own settings (deep, 3 lines by default)', async () => {
    const { engine, scheduler } = setup();
    scheduler.liveEval(EXPLORE, () => {});
    await tick();
    expect(engine.calls[0]!.settings).toEqual({ nodes: 30_000_000, multiPv: 3 });
  });

  test('a new live request replaces the old one', async () => {
    const { engine, scheduler } = setup();
    const first: boolean[] = [];
    const second: boolean[] = [];
    scheduler.liveEval(EXPLORE, (_, final) => first.push(final));
    await tick();
    engine.info(3);
    scheduler.liveEval(EXPLORE2, (_, final) => second.push(final));
    await tick();
    expect(engine.calls[0]!.result).toBe('stopped');
    expect(engine.busyWith).toBe(EXPLORE2);
    engine.finish();
    await drain(engine, scheduler);
    expect(first).toEqual([false]); // got its partial, never a final after being replaced
    expect(second).toEqual([true]);
  });

  test('stopping live eval lets game analysis resume', async () => {
    const { engine, scheduler } = setup();
    const stop = scheduler.liveEval(EXPLORE, () => {});
    void scheduler.enqueue('g', GAME, 'open');
    await tick();
    expect(engine.busyWith).toBe(EXPLORE);
    stop();
    await tick();
    expect(engine.calls[0]!.result).toBe('stopped');
    expect(engine.busyWith).toBe(P0);
    await drain(engine, scheduler);
  });

  test('stopping an old request does not stop a newer one', async () => {
    const { engine, scheduler } = setup();
    const stopFirst = scheduler.liveEval(EXPLORE, () => {});
    await tick();
    scheduler.liveEval(EXPLORE2, () => {});
    await tick();
    stopFirst();
    await tick();
    expect(engine.busyWith).toBe(EXPLORE2);
    await drain(engine, scheduler);
  });

  test('a terminal position answers immediately without the engine', async () => {
    const { engine, scheduler } = setup();
    const got: [PositionEval, boolean][] = [];
    scheduler.liveEval('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3', (e, f) => got.push([e, f]));
    expect(got).toEqual([[{ fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3', lines: [], terminal: 'checkmate' }, true]]);
    expect(engine.calls.length).toBe(0);
  });

  test('progress events carry the new position evaluation', async () => {
    const { engine, scheduler } = setup();
    const positions: PositionEval[] = [];
    scheduler.subscribe((e) => e.type === 'progress' && positions.push(e.position));
    void scheduler.enqueue('g', GAME, 'open');
    await drain(engine, scheduler);
    expect(positions.map((p) => p.fen)).toEqual([P0, P1, P2]);
    expect(scheduler.partialPositions('g')).toEqual([]); // finished jobs leave the queue
  });
});
