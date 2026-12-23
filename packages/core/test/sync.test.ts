import { describe, expect, test } from 'bun:test';
import { incomingWins, mergeChanges, utf8Length, parseSyncRequest, SYNC_LIMITS, SyncValidationError, type SyncChange } from '../src/sync.ts';

const c = (over: Partial<SyncChange> = {}): SyncChange => ({ collection: 'saved_item', id: 'a', updatedAt: 10, deleted: false, data: { name: 'x' }, ...over });

describe('incomingWins', () => {
  test('last write wins for normal collections', () => {
    expect(incomingWins(null, c())).toBe(true);
    expect(incomingWins(c({ updatedAt: 10 }), c({ updatedAt: 11 }))).toBe(true);
    expect(incomingWins(c({ updatedAt: 11 }), c({ updatedAt: 10 }))).toBe(false);
  });

  test('ties: a deletion wins, then the larger JSON, so the result is the same in either order', () => {
    expect(incomingWins(c(), c({ deleted: true }))).toBe(true);
    expect(incomingWins(c({ deleted: true }), c())).toBe(false);
    const a = c({ data: { name: 'a' } });
    const b = c({ data: { name: 'b' } });
    expect(incomingWins(a, b)).toBe(true);
    expect(incomingWins(b, a)).toBe(false);
    expect(incomingWins(a, a)).toBe(false); // re-sending the same change is a no-op
  });

  test('append-only records keep the first copy', () => {
    const first = c({ collection: 'puzzle_attempt', updatedAt: 1, data: { solved: true } });
    expect(incomingWins(first, c({ collection: 'puzzle_attempt', updatedAt: 99, data: { solved: false } }))).toBe(false);
  });
});

describe('mergeChanges', () => {
  test('order of sets does not matter', () => {
    const x = [c({ id: 'a', updatedAt: 5 }), c({ id: 'b', updatedAt: 7, deleted: true })];
    const y = [c({ id: 'a', updatedAt: 6, data: { name: 'y' } }), c({ id: 'b', updatedAt: 7 })];
    const sort = (s: SyncChange[]) => [...s].sort((p, q) => p.id.localeCompare(q.id));
    expect(sort(mergeChanges(x, y))).toEqual(sort(mergeChanges(y, x)));
    expect(sort(mergeChanges(x, y)).map((r) => [r.id, r.updatedAt, r.deleted])).toEqual([
      ['a', 6, false],
      ['b', 7, true],
    ]);
  });
});

describe('parseSyncRequest', () => {
  test('accepts a valid request', () => {
    expect(parseSyncRequest({ cursor: 0, changes: [c()] })).toEqual({ cursor: 0, changes: [c()] });
  });

  test.each([
    ['not an object', null],
    ['negative cursor', { cursor: -1, changes: [] }],
    ['fractional cursor', { cursor: 1.5, changes: [] }],
    ['changes not an array', { cursor: 0, changes: {} }],
    ['unknown collection', { cursor: 0, changes: [c({ collection: 'users' as never })] }],
    ['empty id', { cursor: 0, changes: [c({ id: '' })] }],
    ['long id', { cursor: 0, changes: [c({ id: 'x'.repeat(SYNC_LIMITS.idLength + 1) })] }],
    ['bad updatedAt', { cursor: 0, changes: [c({ updatedAt: Number.NaN })] }],
    ['deleted not boolean', { cursor: 0, changes: [{ ...c(), deleted: 'yes' }] }],
    ['data an array', { cursor: 0, changes: [{ ...c(), data: [] }] }],
    ['data too large', { cursor: 0, changes: [c({ data: { note: 'x'.repeat(SYNC_LIMITS.dataBytes) } })] }],
    ['too many changes', { cursor: 0, changes: Array.from({ length: SYNC_LIMITS.changesPerRequest + 1 }, (_, i) => c({ id: `i${i}` })) }],
  ])('rejects %s', (_name, body) => {
    expect(() => parseSyncRequest(body)).toThrow(SyncValidationError);
  });
});

test('utf8Length matches TextEncoder', () => {
  for (const s of ['', 'abc', 'é', '€', '♞ knight', '𝄞', 'mixed é€𝄞 text']) expect(utf8Length(s)).toBe(new TextEncoder().encode(s).length);
});
