import { describe, expect, test } from 'bun:test';
import { analysisBudget, analysisKey, analyzeGame, EarlyStop, gamePositions, uniformSettings } from '../src/analyze.ts';
import { NO_BOOK } from '../src/book.ts';
import { parseGame } from '../src/pgn.ts';
import type { EngineSettings, PositionEval } from '../src/ports.ts';
import { AnalysisScheduler, type SchedulerEvent } from '../src/scheduler.ts';
import { FakeEngine, MemoryCache } from './helpers.ts';

const full: EngineSettings = { nodes: 1000, multiPv: 2 };
const quick: EngineSettings = { nodes: 100, multiPv: 2 };
const A = parseGame('1. e4 e5 2. Nf3 Nc6 3. Bb5 *'); // 6 positions

function setup(engine = new FakeEngine(), settings = full, isBook = NO_BOOK) {
  const cache = new MemoryCache();
  const scheduler = new AnalysisScheduler({ engine, cache, isBook }, settings, quick);
  const events: SchedulerEvent[] = [];
  scheduler.subscribe((e) => events.push(e));
  return { engine, cache, scheduler, events };
}

describe('quick pass', () => {
  test('an opened game gets a quick pass, a provisional review, then the full analysis', async () => {
    const { scheduler, events, engine } = setup();
    const result = await scheduler.enqueue('a', A, 'open');
    expect(engine.calls.map((c) => c.settings.nodes)).toEqual([100, 100, 100, 100, 100, 100, 1000, 1000, 1000, 1000, 1000, 1000]);
    const kinds = events.map((e) => (e.type === 'progress' ? e.phase : e.type));
    expect(kinds).toEqual(['queued', 'quick', 'quick', 'quick', 'quick', 'quick', 'quick', 'provisional', 'refining', 'refining', 'refining', 'refining', 'refining', 'refining', 'done']);
    const provisional = events.find((e) => e.type === 'provisional');
    expect(provisional?.type === 'provisional' && provisional.analysis.provisional).toBe(true);
    expect(provisional?.type === 'provisional' && provisional.analysis.moves.length).toBe(5);
    // Refining progress carries labels for the whole game (full where done, else quick).
    expect(events.filter((e) => e.type === 'progress' && e.phase === 'refining').map((e) => e.type === 'progress' && e.moves.length)).toEqual([5, 5, 5, 5, 5, 5]);
    // The final result is exactly the full analysis.
    expect(result).toEqual(await analyzeGame(A, { engine: new FakeEngine(), isBook: NO_BOOK }, full));
    expect(result.provisional).toBeUndefined();
  });

  test('while refining, status, partial results and the provisional analysis are available', async () => {
    const { scheduler } = setup();
    const seen: unknown[] = [];
    scheduler.subscribe((e) => {
      if (e.type === 'progress' && e.phase === 'refining' && e.done === 2) {
        seen.push(scheduler.status('a'), scheduler.partial('a').length, scheduler.partialPositions('a').length, !!scheduler.provisional('a'));
      }
    });
    await scheduler.enqueue('a', A, 'open');
    expect(seen).toEqual([{ state: 'running', priority: 'open', phase: 'refining', done: 2, total: 6 }, 5, 6, true]);
    expect(scheduler.provisional('a')).toBeNull();
  });

  test('background games skip the quick pass', async () => {
    const { scheduler, engine, events } = setup();
    await scheduler.enqueue('a', A, 'background');
    expect(engine.calls.every((c) => c.settings.nodes === 1000)).toBe(true);
    expect(events.some((e) => e.type === 'provisional')).toBe(false);
  });

  test('a background game opened midway gets a quick pass for the rest only', async () => {
    const { scheduler, engine } = setup();
    scheduler.subscribe((e) => {
      if (e.type === 'progress' && e.done === 2 && e.phase === 'full') void scheduler.enqueue('a', A, 'open');
    });
    await scheduler.enqueue('a', A, 'background');
    expect(engine.calls.map((c) => c.settings.nodes)).toEqual([1000, 1000, 100, 100, 100, 100, 1000, 1000, 1000, 1000]);
  });

  test('cached results are used by both passes', async () => {
    const { scheduler, engine } = setup();
    await scheduler.enqueue('a', A, 'background');
    const calls = engine.calls.length;
    const B = parseGame('1. e4 e5 2. Nf3 Nc6 3. Bc4 *'); // shares 5 positions with A
    await scheduler.enqueue('b', B, 'open');
    // Only the position after 3. Bc4 is new: one quick search, then one full search.
    expect(engine.calls.slice(calls).map((c) => c.settings.nodes)).toEqual([100, 1000]);
  });
});

describe('easy positions', () => {
  const easy: EngineSettings = { ...full, easy: { nodes: 300, stopAfter: 400, stableCp: 20 } };
  const book = new Set(gamePositions(parseGame('1. e4 e5 2. Nf3 *')).slice(1));
  const isBook = (fen: string) => book.has(fen);

  test('book positions and single-move positions get the easy budget', () => {
    expect([0, 1, 2, 3, 4, 5].map((i) => analysisBudget(A, i, isBook, easy))).toEqual([300, 300, 300, 1000, 1000, 1000]);
    expect(analysisBudget(A, 0, isBook, full)).toBe(1000); // no easy rules, no discount
    const check = parseGame('1. e4 f5 2. Qh5+ g6 *'); // after 2. Qh5+, only g6 is legal
    expect(analysisBudget(check, 3, NO_BOOK, easy)).toBe(300);
    expect(analysisBudget(check, 2, NO_BOOK, easy)).toBe(1000);
  });

  test('the key says which rules were used; older uniform results are still found', async () => {
    expect(analysisKey('sf', easy, A)).not.toBe(analysisKey('sf', full, A));
    const { scheduler, cache, engine } = setup(new FakeEngine(), easy);
    const old = await analyzeGame(A, { engine: new FakeEngine(), isBook: NO_BOOK, cache }, uniformSettings(easy));
    expect(await scheduler.cachedGame(A)).toEqual(old);
    expect(await scheduler.enqueue('a', A, 'open')).toEqual(old);
    expect(engine.calls.length).toBe(0);
  });

  test('EarlyStop: stops once the best move and score held from half the budget', () => {
    const at = (move: string, cp: number): PositionEval => ({ fen: 'x', lines: [{ moves: [move], score: { cp }, depth: 10 }] });
    const stable = new EarlyStop({ nodes: 0, stopAfter: 1000, stableCp: 20 });
    expect(stable.update(at('e2e4', 30), 400)).toBe(false);
    expect(stable.update(at('e2e4', 30), 500)).toBe(false); // remembered
    expect(stable.update(at('e2e4', 45), 900)).toBe(false); // not yet
    expect(stable.update(at('e2e4', 45), 1000)).toBe(true);
    const moved = new EarlyStop({ nodes: 0, stopAfter: 1000, stableCp: 20 });
    moved.update(at('e2e4', 30), 500);
    expect(moved.update(at('d2d4', 30), 1000)).toBe(false);
    expect(moved.update(at('d2d4', 30), 2000)).toBe(false); // one check only
    const swung = new EarlyStop({ nodes: 0, stopAfter: 1000, stableCp: 20 });
    swung.update(at('e2e4', 30), 500);
    expect(swung.update(at('e2e4', 80), 1000)).toBe(false);
  });

  test('the scheduler stops a settled search early and keeps its result', async () => {
    class StreamingEngine extends FakeEngine {
      stopped = false;
      used: number[] = [];
      override async analyze(fen: string, s: EngineSettings, onInfo?: (p: PositionEval, nodes: number) => void): Promise<PositionEval> {
        const result = await super.analyze(fen, s);
        this.stopped = false;
        let n = 0;
        for (n = 100; n <= s.nodes && !this.stopped; n += 100) onInfo?.(result, n);
        this.used.push(Math.min(n - 100, s.nodes));
        return result;
      }
      override stop() {
        this.stopped = true;
      }
    }
    const engine = new StreamingEngine();
    const { scheduler } = setup(engine, easy, isBook);
    await scheduler.enqueue('a', A, 'background');
    // Book positions: easy budget (300). Others: stable from the start, so they stop at 400.
    expect(engine.used).toEqual([300, 300, 300, 400, 400, 400]);
  });

  test('restart mode: an exact half-budget search, then the full budget only if it had not settled', async () => {
    class ScriptedEngine extends FakeEngine {
      budgets: number[] = [];
      constructor(private moving: Set<string>) {
        super();
      }
      override async analyze(fen: string, s: EngineSettings, onInfo?: (p: PositionEval, nodes: number) => void): Promise<PositionEval> {
        const result = await super.analyze(fen, s);
        this.budgets.push(s.nodes);
        // "Moving" positions change their score between the two halves of the search.
        for (let n = 100; n <= s.nodes; n += 100) {
          const cp = this.moving.has(fen) && n <= s.nodes / 2 ? 100 : 0;
          onInfo?.({ ...result, lines: [{ ...result.lines[0]!, score: { cp } }] }, n);
        }
        return result;
      }
    }
    const fens = gamePositions(A);
    const engine = new ScriptedEngine(new Set([fens[4]!]));
    const restart: EngineSettings = { ...full, easy: { nodes: 300, stopAfter: 400, stableCp: 20, mode: 'restart' } };
    const { scheduler } = setup(engine, restart, isBook);
    await scheduler.enqueue('a', A, 'background');
    // Book: 300. Settled: one 400 search. Position 4 moved: 400, then the full 1000.
    expect(engine.budgets).toEqual([300, 300, 300, 400, 400, 1000, 400]);
    expect(analysisKey('sf', restart, A)).not.toBe(analysisKey('sf', easy, A));
  });
});
