// Real Stockfish. Run with `bun run test:engine`; skipped by plain `bun test`.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { AnalysisScheduler, analyzeGame, NO_BOOK, parseGame } from '@app/core';
import { loadBook } from '../src/book.ts';
import { StockfishEngine } from '../src/engine/stockfish.ts';

const enabled = !!process.env.ENGINE_TESTS && !!Bun.which('stockfish');

describe.skipIf(!enabled)('StockfishEngine (native)', () => {
  let engine: StockfishEngine;
  beforeAll(async () => {
    engine = await StockfishEngine.start({ threads: 1, hashMb: 32 });
  });
  afterAll(async () => {
    await engine?.close();
  });

  test('reports its name', () => {
    expect(engine.id).toMatch(/^Stockfish/);
  });

  test('finds mate in 1 (White to move)', async () => {
    // Scholar's mate pattern: Qxf7#.
    const ev = await engine.analyze('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 4 4', { nodes: 50_000, multiPv: 1 });
    expect(ev.lines[0]!.moves[0]).toBe('f3f7');
    expect(ev.lines[0]!.score).toEqual({ mate: 1 });
  });

  test('normalizes Black-to-move scores to White POV', async () => {
    // Black to move mates with Qh4#: White-POV score is negative.
    const ev = await engine.analyze('rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2', { nodes: 50_000, multiPv: 1 });
    expect(ev.lines[0]!.moves[0]).toBe('d8h4');
    expect(ev.lines[0]!.score).toEqual({ mate: -1 });
  });

  test('MultiPV 3 returns 3 distinct lines, best first', async () => {
    const ev = await engine.analyze('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', { nodes: 100_000, multiPv: 3 });
    expect(ev.lines.length).toBe(3);
    expect(new Set(ev.lines.map((l) => l.moves[0])).size).toBe(3);
  });

  test('back-to-back jobs do not mix output', async () => {
    const a = engine.analyze('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 4 4', { nodes: 30_000, multiPv: 2 });
    const b = engine.analyze('rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2', { nodes: 30_000, multiPv: 1 });
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra.lines[0]!.moves[0]).toBe('f3f7');
    expect(ra.lines.length).toBe(2);
    expect(rb.lines[0]!.moves[0]).toBe('d8h4');
    expect(rb.lines.length).toBe(1);
  });

  test('stop() ends a long search early with a result', async () => {
    const started = performance.now();
    const p = engine.analyze('r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP3PPP/R2QKB1R w KQ - 0 9', { nodes: 500_000_000, multiPv: 1 });
    await Bun.sleep(300);
    engine.stop();
    const ev = await p;
    expect(performance.now() - started).toBeLessThan(5000);
    expect(ev.lines.length).toBe(1);
  });

  test('stop() during setup (before go) still stops the search', async () => {
    const started = performance.now();
    const p = engine.analyze('r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP3PPP/R2QKB1R w KQ - 0 9', { nodes: 500_000_000, multiPv: 2 });
    await Promise.resolve(); // the job has started its setup but not sent `go` yet
    engine.stop();
    await p;
    expect(performance.now() - started).toBeLessThan(3000);
  });

  test('live eval preempts game analysis on the real engine', async () => {
    // Each game search takes ~1.3 s on one thread, so a fast live update proves preemption.
    const scheduler = new AnalysisScheduler({ engine, isBook: NO_BOOK }, { nodes: 500_000, multiPv: 1 });
    const game = parseGame('1. e4 e5 *');
    const analysis = scheduler.enqueue('g', game, 'open');
    await Bun.sleep(150);
    const started = performance.now();
    const firstUpdate = new Promise<number>((resolve) => {
      scheduler.liveEval('rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1', () => resolve(performance.now() - started), { nodes: 300_000, multiPv: 3 });
    });
    expect(await firstUpdate).toBeLessThan(500); // didn't wait for the game position's search
    const a = await analysis;
    expect(a.moves.length).toBe(2);
    expect(a.positions.every((p) => p.lines.length > 0)).toBe(true);
  }, 30_000);

  test('streams partial results through onInfo', async () => {
    let partials = 0;
    await engine.analyze('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', { nodes: 50_000, multiPv: 1 }, () => partials++);
    expect(partials).toBeGreaterThan(1);
  });

  test('analyzes a full short game end to end', async () => {
    const pgn = '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6?? 4. Qxf7# 1-0';
    const a = await analyzeGame(parseGame(pgn), { engine, isBook: await loadBook() }, { nodes: 100_000, multiPv: 3 });
    expect(a.moves.length).toBe(7);
    expect(a.positions.at(-1)!.terminal).toBe('checkmate');
    expect(a.moves[0]!.label).toBe('book'); // 1. e4
    expect(a.moves[5]!.label).toBe('blunder'); // 3... Nf6?? allows mate in 1
    expect(a.moves[6]!.label).toBe('best'); // 4. Qxf7#
    expect(a.accuracy.white!).toBeGreaterThan(a.accuracy.black!);
  });
});
