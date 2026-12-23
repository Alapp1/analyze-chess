import { describe, expect, test } from 'bun:test';
import { analyzeGame, gamePositions } from '../src/analyze.ts';
import { NO_BOOK } from '../src/book.ts';
import { parseGame } from '../src/pgn.ts';
import type { EngineSettings, PositionEval } from '../src/ports.ts';
import { AnalysisScheduler, type SchedulerEvent } from '../src/scheduler.ts';
import { FakeEngine, MemoryCache } from './helpers.ts';

const full: EngineSettings = { nodes: 1000, multiPv: 2 };
const quick: EngineSettings = { nodes: 100, multiPv: 2 };
const GAME = parseGame('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 *'); // 11 positions
const FENS = gamePositions(GAME);
const EXPLORE = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1';
const tick = () => new Promise((r) => setTimeout(r, 0));

/** Searches stay open until the test finishes them, on any number of engines. */
class Pool {
  open: { engine: number; fen: string; nodes: number; finish: () => void; fail: () => void }[] = [];
  engines = (n: number) => Array.from({ length: n }, (_, i) => new PoolEngine(this, i));
  find = (fen: string, nodes = full.nodes) => this.open.find((s) => s.fen === fen && s.nodes === nodes);
}
class PoolEngine extends FakeEngine {
  constructor(
    private pool: Pool,
    private index: number,
  ) {
    super();
  }
  override async analyze(fen: string, s: EngineSettings): Promise<PositionEval> {
    if (this.pool.open.some((o) => o.engine === this.index)) throw new Error('one search at a time per engine');
    const result = await super.analyze(fen, s);
    return new Promise((resolve, reject) => {
      const close = (then: () => void) => () => {
        this.pool.open = this.pool.open.filter((o) => o !== search);
        then();
      };
      const search = { engine: this.index, fen, nodes: s.nodes, finish: close(() => resolve(result)), fail: close(() => reject(new Error('worker crashed'))) };
      this.pool.open.push(search);
    });
  }
  override stop() {
    this.pool.open.find((o) => o.engine === this.index)?.finish();
  }
}

function setup(count: number, withQuick = false) {
  const pool = new Pool();
  const [engine, ...helpers] = pool.engines(count);
  const cache = new MemoryCache();
  const scheduler = new AnalysisScheduler({ engine: engine!, cache, isBook: NO_BOOK }, full, withQuick ? quick : null, helpers);
  const events: SchedulerEvent[] = [];
  scheduler.subscribe((e) => events.push(e));
  return { pool, engines: [engine!, ...helpers], cache, scheduler, events };
}

/** Finishes searches, picked by `pick`, until the scheduler is idle. */
async function drain(pool: Pool, scheduler: AnalysisScheduler, pick = (n: number) => n - 1) {
  let done = false;
  void scheduler.idle().then(() => (done = true));
  for (let i = 0; !done; i++) {
    if (i > 1000) throw new Error('the scheduler got stuck');
    await tick();
    if (pool.open.length) pool.open[pick(pool.open.length)]!.finish();
  }
}

const progress = (events: SchedulerEvent[]) => events.filter((e) => e.type === 'progress');

describe('several engines', () => {
  test('search different positions of one game at the same time', async () => {
    const { pool, scheduler } = setup(4);
    void scheduler.enqueue('g', GAME, 'background');
    await tick();
    expect(pool.open.map((s) => s.fen)).toEqual(FENS.slice(0, 4));
    await drain(pool, scheduler);
  });

  test('report in game order whatever finishes first, with the same result as one engine', async () => {
    // A small seeded generator, so a failure can be repeated.
    for (let seed = 1; seed <= 30; seed++) {
      let x = seed;
      const pick = (n: number) => (x = (x * 48271) % 2147483647) % n;
      const { pool, engines, scheduler, events } = setup(1 + (seed % 6), true);
      const result = scheduler.enqueue('g', GAME, 'open');
      await drain(pool, scheduler, pick);
      expect(await result).toEqual(await analyzeGame(GAME, { engine: new FakeEngine(), isBook: NO_BOOK }, full));
      // The page never sees a gap: each position is new right after the known ones, or already known.
      let known = 0;
      for (const e of progress(events)) {
        expect(e.index).toBeLessThanOrEqual(known);
        known = Math.max(known, e.index + 1);
        expect(e.position.fen).toBe(FENS[e.index]!);
      }
      // Skipped only when the full analysis nearly overtakes the quick pass.
      expect(events.filter((e) => e.type === 'provisional').length).toBeLessThanOrEqual(1);
      expect(events.filter((e) => e.type === 'done')).toHaveLength(1);
      // Nothing is searched twice in the same pass.
      const searched = engines.flatMap((e) => e.calls.map((c) => `${c.settings.nodes} ${c.fen}`));
      expect(new Set(searched).size).toBe(searched.length);
    }
  });

  test('the quick review shows before the full analysis is far along', async () => {
    const { pool, scheduler, events } = setup(4, true);
    void scheduler.enqueue('g', GAME, 'open');
    // Quick searches are much shorter, so they finish first.
    await drain(pool, scheduler, () => Math.max(0, pool.open.findIndex((s) => s.nodes === quick.nodes)));
    const kinds: string[] = events.map((e) => (e.type === 'progress' ? e.phase : e.type));
    expect(kinds).toEqual(['queued', ...FENS.map(() => 'quick'), 'provisional', ...FENS.map(() => 'refining'), 'done']);
  });

  test('live eval takes the main engine only, and a helper redoes its position', async () => {
    const { pool, cache, scheduler } = setup(2);
    void scheduler.enqueue('g', GAME, 'open');
    await tick();
    const interrupted = pool.open.find((s) => s.engine === 0)!.fen;
    scheduler.liveEval(EXPLORE, () => {});
    await tick();
    expect(pool.find(EXPLORE, 30_000_000)!.engine).toBe(0);
    expect(pool.find(interrupted)).toBeUndefined();
    expect(cache.positions.size).toBe(0);
    pool.open.find((s) => s.engine === 1)!.finish();
    await tick();
    expect(pool.find(interrupted)!.engine).toBe(1);
    await drain(pool, scheduler);
  });

  test('an idle helper picks up the position live eval interrupted', async () => {
    const { pool, scheduler } = setup(2);
    const short = parseGame('1. e4 *'); // 2 positions
    const done = scheduler.enqueue('s', short, 'background');
    await tick();
    const interrupted = pool.open.find((s) => s.engine === 0)!.fen;
    pool.open.find((s) => s.engine === 1)!.finish();
    await tick(); // the helper has nothing left to do
    scheduler.liveEval(EXPLORE, () => {});
    await tick();
    expect(pool.find(interrupted)!.engine).toBe(1);
    pool.find(interrupted)!.finish();
    expect((await done).moves).toHaveLength(1); // while live eval is still running
    await drain(pool, scheduler);
  });

  test('a helper that crashes sits out; the game still finishes', async () => {
    const { pool, engines, scheduler, events } = setup(3);
    const done = scheduler.enqueue('g', GAME, 'open');
    await tick();
    pool.open.find((s) => s.engine === 2)!.fail();
    await drain(pool, scheduler);
    expect((await done).moves).toHaveLength(10);
    expect(engines[2]!.calls).toHaveLength(1);
    expect(events.some((e) => e.type === 'error')).toBe(false);
  });

  test('if the main engine crashes the game fails once, and late helper results are ignored', async () => {
    const { pool, scheduler, events } = setup(3);
    const done = scheduler.enqueue('g', GAME, 'open');
    await tick();
    pool.open.find((s) => s.engine === 0)!.fail();
    await expect(done).rejects.toThrow('worker crashed');
    await drain(pool, scheduler);
    expect(events.filter((e) => e.type === 'error')).toHaveLength(1);
    expect(progress(events)).toHaveLength(0);
  });
});
