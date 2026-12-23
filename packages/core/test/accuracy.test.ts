import { describe, expect, test } from 'bun:test';
import { CALIBRATED_ACCURACY, DEFAULT_ACCURACY, gameAccuracy, LICHESS_ACCURACY, moveAccuracy } from '../src/accuracy.ts';
import type { Color } from '../src/ports.ts';

describe('moveAccuracy', () => {
  test('no drop, or an improvement, is 100', () => {
    expect(moveAccuracy(50, 50)).toBe(100);
    expect(moveAccuracy(50, 60)).toBe(100);
  });
  test('matches the Lichess formula (values computed independently)', () => {
    expect(moveAccuracy(50, 40, LICHESS_ACCURACY)).toBeCloseTo(64.5798, 3);
    expect(moveAccuracy(80, 50, LICHESS_ACCURACY)).toBeCloseTo(25.772, 3);
    expect(moveAccuracy(90, 30, LICHESS_ACCURACY)).toBeCloseTo(5.3993, 3);
  });
  test('calibrated settings: k 0.04, no bonus', () => {
    expect(DEFAULT_ACCURACY).toEqual(CALIBRATED_ACCURACY);
    // 103.1668 · e^(−0.4) − 3.1669
    expect(moveAccuracy(50, 40)).toBeCloseTo(103.1668100711649 * Math.exp(-0.4) - 3.166924740191411, 9);
  });
  test('stays within [0, 100]', () => {
    expect(moveAccuracy(100, 0)).toBe(0);
  });
});

const alternate = (n: number): Color[] => Array.from({ length: n }, (_, i) => (i % 2 === 0 ? 'white' : 'black'));

describe('gameAccuracy', () => {
  test('a game with no win% drops is 100 for both', () => {
    const r = gameAccuracy(Array(21).fill(50), alternate(20), Array(20).fill(true));
    expect(r.white).toBeCloseTo(100, 9);
    expect(r.black).toBeCloseTo(100, 9);
  });

  test('a player who blunders scores lower than one who does not', () => {
    // White drops 50 → 20 on move 5 (index 4); otherwise flat.
    const win = Array(21).fill(50).map((v, i) => (i >= 5 ? 20 : v));
    const r = gameAccuracy(win, alternate(20), Array(20).fill(true));
    expect(r.white!).toBeLessThan(90);
    expect(r.black!).toBeCloseTo(100, 9); // Black's win% only rose
  });

  test('excluded moves (forced, book) do not count', () => {
    // White's first move drops 50 → 10; every other move is flat.
    const win = [50, 10, 10, 10, 10];
    const counted = gameAccuracy(win, alternate(4), [true, true, true, true]);
    const excluded = gameAccuracy(win, alternate(4), [false, true, true, true]);
    expect(counted.white!).toBeLessThan(50);
    expect(excluded.white).toBeCloseTo(100, 9);
    expect(excluded.moves[0]).toBe(counted.moves[0]!); // per-move accuracy is still reported
  });

  test('aggregates: lichess adds a harmonic mean that one blunder drags down; weighted and mean do not', () => {
    // White plays one 0% move (100 → 0) and nine perfect ones; Black only gains.
    const win = [100, 0, ...Array(19).fill(0)];
    const all = Array(20).fill(true);
    const lichess = gameAccuracy(win, alternate(20), all, LICHESS_ACCURACY).white!;
    const weighted = gameAccuracy(win, alternate(20), all, { ...LICHESS_ACCURACY, aggregate: 'weighted' }).white!;
    const mean = gameAccuracy(win, alternate(20), all, { ...LICHESS_ACCURACY, aggregate: 'mean' }).white!;
    expect(mean).toBeCloseTo(90, 9);
    expect(lichess).toBeCloseTo(weighted / 2, 9); // harmonic mean is 0
    expect(weighted).toBeGreaterThan(0);
  });

  test('a player with no counted moves gets null', () => {
    expect(gameAccuracy([50, 50], ['white'], [true]).black).toBeNull();
  });

  test('an empty game has no accuracy', () => {
    expect(gameAccuracy([50], [], [])).toEqual({ white: null, black: null, moves: [] });
  });
});
