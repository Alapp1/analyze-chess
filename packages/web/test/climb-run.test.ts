import { rushAnswer, rushTimeLeft, startRush, type Puzzle } from '@app/core';
import { describe, expect, test } from 'bun:test';
import { clearClimbRun, loadClimbRun, saveClimbRun } from '../src/climb-run.ts';

const puzzle = (id: string): Puzzle => ({ id, fen: '5rk1/1p3ppp/pq3b2/8/8/1P1Q1N2/P4PPP/3R2K1 w - - 2 27', moves: ['d3d6', 'f8d8'], rating: 700, rd: 75, popularity: 96, plays: 10, themes: [] });

function memoryStore() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
}

describe('an unfinished Climb run', () => {
  const run = rushAnswer(startRush('3min', 0), 'a', true, 20_000);
  const state = { run, past: [{ puzzle: puzzle('a'), solved: true }], puzzle: puzzle('b') };

  test('continues where it was, without the time away', () => {
    const store = memoryStore();
    saveClimbRun('me', state, 30_000, store);
    const back = loadClimbRun('me', 9_000_000, store)!;
    expect(back.run.score).toBe(1);
    expect(back.puzzle.id).toBe('b');
    expect(back.past).toHaveLength(1);
    expect(rushTimeLeft(back.run, 9_000_000)).toBe(150_000);
  });

  test('belongs to one profile, and is gone once cleared', () => {
    const store = memoryStore();
    saveClimbRun('me', state, 0, store);
    expect(loadClimbRun('someone-else', 0, store)).toBeNull();
    clearClimbRun('me', store);
    expect(loadClimbRun('me', 0, store)).toBeNull();
  });

  test('finished runs, damaged data and blocked storage are ignored', () => {
    const store = memoryStore();
    saveClimbRun('me', { ...state, run: { ...run, over: true } }, 0, store);
    expect(loadClimbRun('me', 0, store)).toBeNull();
    for (const bad of ['{', '{"version":1}', '{"version":0}', '"x"']) {
      store.setItem('climb-run:me', bad);
      expect(loadClimbRun('me', 0, store)).toBeNull();
    }
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('blocked'); } };
    expect(() => saveClimbRun('me', state, 0, blocked)).not.toThrow();
    expect(loadClimbRun('me', 0, blocked)).toBeNull();
  });
});
