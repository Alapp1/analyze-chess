import { describe, expect, test } from 'bun:test';
import { analyzeGame, NO_BOOK, parseGame, type PositionEval } from '@app/core';
import { SqliteAnalysisCache } from '../src/cache/sqlite.ts';
import { FakeEngine } from '../../core/test/helpers.ts';

describe('SqliteAnalysisCache', () => {
  test('round-trips positions and games', async () => {
    const cache = new SqliteAnalysisCache(':memory:');
    const ev: PositionEval = { fen: 'x', lines: [{ moves: ['e2e4'], score: { mate: -3 }, depth: 12 }] };
    expect(await cache.getPosition('k')).toBeNull();
    await cache.putPosition('k', ev);
    expect(await cache.getPosition('k')).toEqual(ev);
    await cache.putGame('g', { a: 1 });
    expect(await cache.getGame('g')).toEqual({ a: 1 });
    cache.close();
  });

  test('backs analyzeGame: second run makes no engine calls', async () => {
    const cache = new SqliteAnalysisCache(':memory:');
    const pgn = '1. e4 e5 2. Nf3 Nc6 *';
    const a1 = await analyzeGame(parseGame(pgn), { engine: new FakeEngine(), cache, isBook: NO_BOOK }, { nodes: 1, multiPv: 1 });
    const engine = new FakeEngine();
    const a2 = await analyzeGame(parseGame(pgn), { engine, cache, isBook: NO_BOOK }, { nodes: 1, multiPv: 1 });
    expect(engine.calls.length).toBe(0);
    expect(a2).toEqual(a1);
    cache.close();
  });
});
