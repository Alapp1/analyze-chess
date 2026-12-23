import { describe, expect, test } from 'bun:test';
import { analyzeGame, gameKey, hashString, terminalState, type Progress } from '../src/analyze.ts';
import { NO_BOOK } from '../src/book.ts';
import { parseGame } from '../src/pgn.ts';
import { FakeEngine, MemoryCache } from './helpers.ts';

const FOOLS_MATE = '1. f3 e5 2. g4 Qh4# 0-1';
const settings = { nodes: 1000, multiPv: 3 };

describe('analyzeGame', () => {
  test('evaluates every non-terminal position once and labels every move', async () => {
    const engine = new FakeEngine();
    const game = parseGame(FOOLS_MATE);
    const a = await analyzeGame(game, { engine, isBook: NO_BOOK }, settings);
    // 5 positions, the last is checkmate and skips the engine.
    expect(engine.calls.length).toBe(4);
    expect(a.positions.length).toBe(5);
    expect(a.positions[4]!.terminal).toBe('checkmate');
    expect(a.moves.map((m) => m.san)).toEqual(['f3', 'e5', 'g4', 'Qh4#']);
    expect(a.engineId).toBe('fake-1');
  });

  test('the mating move reaches a won terminal position', async () => {
    const a = await analyzeGame(parseGame(FOOLS_MATE), { engine: new FakeEngine(), isBook: NO_BOOK }, settings);
    expect(a.moves[3]!.epPlayed).toBe(1);
    expect(a.moves[3]!.scoreAfter).toBeUndefined();
  });

  test('passes engine settings through', async () => {
    const engine = new FakeEngine();
    await analyzeGame(parseGame('1. e4 *'), { engine, isBook: NO_BOOK }, settings);
    expect(engine.calls.every((c) => c.settings === settings)).toBe(true);
  });

  test('reports progress per position', async () => {
    const seen: Progress[] = [];
    await analyzeGame(parseGame(FOOLS_MATE), { engine: new FakeEngine(), isBook: NO_BOOK }, settings, (p) => seen.push(p));
    expect(seen.map((p) => p.done)).toEqual([1, 2, 3, 4, 5]);
    expect(seen.every((p) => p.total === 5)).toBe(true);
  });

  describe('caching', () => {
    test('a second run of the same game makes no engine calls', async () => {
      const cache = new MemoryCache();
      const first = new FakeEngine();
      const a1 = await analyzeGame(parseGame(FOOLS_MATE), { engine: first, cache, isBook: NO_BOOK }, settings);
      const second = new FakeEngine();
      const a2 = await analyzeGame(parseGame(FOOLS_MATE), { engine: second, cache, isBook: NO_BOOK }, settings);
      expect(second.calls.length).toBe(0);
      expect(a2).toEqual(a1);
    });

    test('different settings re-analyze', async () => {
      const cache = new MemoryCache();
      await analyzeGame(parseGame(FOOLS_MATE), { engine: new FakeEngine(), cache, isBook: NO_BOOK }, settings);
      const again = new FakeEngine();
      await analyzeGame(parseGame(FOOLS_MATE), { engine: again, cache, isBook: NO_BOOK }, { ...settings, nodes: 2000 });
      expect(again.calls.length).toBe(4);
    });

    test('a different engine re-analyzes', async () => {
      const cache = new MemoryCache();
      await analyzeGame(parseGame(FOOLS_MATE), { engine: new FakeEngine(), cache, isBook: NO_BOOK }, settings);
      const other = new FakeEngine(new Map(), 'fake-2');
      await analyzeGame(parseGame(FOOLS_MATE), { engine: other, cache, isBook: NO_BOOK }, settings);
      expect(other.calls.length).toBe(4);
    });

    test('positions shared between games are reused', async () => {
      const cache = new MemoryCache();
      await analyzeGame(parseGame('1. e4 e5 *'), { engine: new FakeEngine(), cache, isBook: NO_BOOK }, settings);
      const engine = new FakeEngine();
      await analyzeGame(parseGame('1. e4 e5 2. Nf3 *'), { engine, cache, isBook: NO_BOOK }, settings);
      expect(engine.calls.length).toBe(1); // only the position after 2. Nf3
    });
  });
});

describe('keys and helpers', () => {
  test('gameKey depends on moves, not headers or comments', () => {
    const a = gameKey(parseGame('[White "a"]\n\n1. e4 {hi} e5 *'));
    const b = gameKey(parseGame('[White "b"]\n\n1. e4 e5 *'));
    const c = gameKey(parseGame('1. e4 c5 *'));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  test('hashString is stable and 14 hex chars', () => {
    expect(hashString('abc')).toBe(hashString('abc'));
    expect(hashString('abc')).toMatch(/^[0-9a-f]{14}$/);
    expect(hashString('abc')).not.toBe(hashString('abd'));
  });

  test('terminalState', () => {
    expect(terminalState('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3')).toBe('checkmate');
    expect(terminalState('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')).toBe('stalemate');
    expect(terminalState('8/8/4k3/8/8/4K3/8/8 w - - 0 1')).toBe('insufficient');
    expect(terminalState('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')).toBeUndefined();
  });
});
