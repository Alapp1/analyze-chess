import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { KeptQuotaError, KeptStore } from '../src/kept.ts';
import { AccountDeletedError, SyncStore } from '../src/store.ts';

/** Doesn't compress, so sizes are predictable. */
const noise = (bytes: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString('base64');

describe('KeptStore', () => {
  test('keeps values per account and kind', () => {
    const s = new KeptStore(new Database(':memory:'));
    s.put('a', 'game', 'k', { moves: [1, 2] });
    s.put('a', 'accuracy', 'g1', { white: 90, black: 80 });
    s.put('b', 'accuracy', 'g1', { white: 1, black: 2 });
    expect(s.get('a', 'game', 'k')).toEqual({ moves: [1, 2] });
    expect(s.get('b', 'game', 'k')).toBeNull();
    expect(s.all('a', 'accuracy')).toEqual({ g1: { white: 90, black: 80 } });
    s.deleteUser('a');
    expect([s.bytes('a'), s.bytes('b') > 0]).toEqual([0, true]);
  });

  test('an older value arriving late does not replace a newer one', () => {
    const s = new KeptStore(new Database(':memory:'));
    s.put('a', 'climb', 'run', 'new', 200);
    s.put('a', 'climb', 'run', 'old', 100);
    expect(s.get('a', 'climb', 'run')).toBe('new');
    s.put('a', 'climb', 'run', 'newer', 300);
    expect(s.get('a', 'climb', 'run')).toBe('newer');
  });

  test('over the limit, the oldest reviews go; nothing else is thrown away', () => {
    const s = new KeptStore(new Database(':memory:'), 5000);
    s.put('a', 'imported', 'p', noise(500), 1);
    for (let i = 1; i <= 6; i++) s.put('a', 'game', `g${i}`, noise(1000), i);
    expect(s.get('a', 'game', 'g1')).toBeNull();
    expect(s.get('a', 'game', 'g6')).not.toBeNull();
    expect(s.get('a', 'imported', 'p')).not.toBeNull();
    expect(s.bytes('a')).toBeLessThanOrEqual(5000);
    expect(() => s.put('a', 'imported', 'big', noise(9000))).toThrow(KeptQuotaError);
    expect(s.get('a', 'imported', 'big')).toBeNull();
    expect(s.get('a', 'game', 'g6')).not.toBeNull(); // a refused value costs nothing
  });

  test('a deleted account can not get anything back', () => {
    const store = new SyncStore(new Database(':memory:'));
    store.keep('a', 'game', 'k', 1);
    store.deleteUser('a');
    expect(store.kept.bytes('a')).toBe(0);
    expect(() => store.keep('a', 'game', 'k', 1)).toThrow(AccountDeletedError);
  });
});
