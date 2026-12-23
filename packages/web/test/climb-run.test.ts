import { rushAnswer, rushTimeLeft, startRush, type Puzzle } from '@app/core';
import { describe, expect, test } from 'bun:test';
import { ClimbKeeper, type ClimbRemote } from '../src/climb-run.ts';

const puzzle = (id: string): Puzzle => ({ id, fen: '5rk1/1p3ppp/pq3b2/8/8/1P1Q1N2/P4PPP/3R2K1 w - - 2 27', moves: ['d3d6', 'f8d8'], rating: 700, rd: 75, popularity: 96, plays: 10, themes: [] });

function memoryStore() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}
/** The account's copy, which like the server's never goes back to an older one. */
function account(): ClimbRemote & { offline: boolean } {
  let kept: { value: unknown; at: number } | null = null;
  return {
    offline: false,
    async get() {
      if (this.offline) throw new Error('offline');
      return kept?.value ?? null;
    },
    async put(value, at) {
      if (this.offline) throw new Error('offline');
      if (at >= (kept?.at ?? 0)) kept = { value: structuredClone(value), at };
    },
  };
}
const run = rushAnswer(startRush('3min', 0), 'a', true, 20_000);
const state = { run, past: [{ puzzle: puzzle('a'), solved: true }], puzzle: puzzle('b') };
/** An open Climb page with its own clock. */
const page = (at: number, remote: ClimbRemote | null = null, store = memoryStore(), profile = 'me') => new ClimbKeeper(profile, () => remote, store, () => at);

describe('an unfinished Climb run in one browser', () => {
  test('continues where it was, without the time away', async () => {
    const store = memoryStore();
    page(30_000, null, store).save(state);
    const back = (await page(9_000_000, null, store).load())!;
    expect([back.run.score, back.puzzle.id, back.past.length]).toEqual([1, 'b', 1]);
    expect(rushTimeLeft(back.run, 9_000_000)).toBe(150_000);
  });

  test('belongs to one profile, and is gone once ended', async () => {
    const store = memoryStore();
    const p = page(1, null, store);
    p.save(state);
    expect(await page(2, null, store, 'someone-else').load()).toBeNull();
    p.end();
    expect(await page(2, null, store).load()).toBeNull();
  });

  test('finished runs, damaged data and blocked storage are ignored', async () => {
    const store = memoryStore();
    page(1, null, store).save({ ...state, run: { ...run, over: true } });
    expect(await page(1, null, store).load()).toBeNull();
    for (const bad of ['{', '{"version":2}', '{"version":1}', '"x"']) {
      store.setItem('climb-run:me', bad);
      expect(await page(1, null, store).load()).toBeNull();
    }
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
    expect(() => page(1, null, blocked).save(state)).not.toThrow();
    expect(await page(1, null, blocked).load()).toBeNull();
  });
});

describe('an unfinished Climb run on two devices', () => {
  test('moves to the other device, even if its clock is behind', async () => {
    const remote = account();
    const desktop = page(30_000, remote);
    desktop.save(state);
    const phone = page(5_000, remote);
    const back = (await phone.load())!;
    expect(rushTimeLeft(back.run, 5_000)).toBe(150_000);
    expect(await desktop.takenOver()).toBe(false);
    phone.save(back);
    expect(await desktop.takenOver()).toBe(true);
    expect(await phone.takenOver()).toBe(false);
  });

  test('a run that ended on one is not continued on the other, which still has it', async () => {
    const remote = account();
    const store = memoryStore();
    page(30_000, remote, store).save(state);
    const phone = page(40_000, remote);
    await phone.load();
    phone.end();
    expect(await page(50_000, remote, store).load()).toBeNull();
  });

  test('a page that has run out of time still notices the run went on elsewhere', async () => {
    const remote = account();
    const desktop = page(30_000, remote);
    desktop.save(state);
    const phone = page(40_000, remote);
    phone.save((await phone.load())!);
    desktop.over();
    expect(await desktop.takenOver()).toBe(true);
  });

  test('offline, this browser’s copy counts', async () => {
    const remote = account();
    remote.offline = true;
    const store = memoryStore();
    const p = page(30_000, remote, store);
    p.save(state);
    expect(await p.takenOver()).toBe(false);
    expect((await page(31_000, remote, store).load())!.puzzle.id).toBe('b');
  });
});
