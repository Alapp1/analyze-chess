import { describe, expect, test } from 'bun:test';
import { liveRecords, mergeRecords, normalizeSaved, sameContent, savedEndFen, SavedValidationError, type SavedItem } from '../src/saved.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const CASTLE_FEN = 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1';

describe('normalizeSaved', () => {
  test('accepts a line and normalizes castling to standard UCI', () => {
    const r = normalizeSaved({ kind: 'line', startFen: CASTLE_FEN, moves: ['e1h1', 'e8c8'], name: '  Castles  ', note: 'both sides' });
    expect(r).toEqual({ kind: 'line', startFen: CASTLE_FEN, moves: ['e1g1', 'e8c8'], name: 'Castles', note: 'both sides' });
  });

  test('accepts a position', () => {
    expect(normalizeSaved({ kind: 'position', startFen: `  ${START}  `, moves: [] })).toMatchObject({ kind: 'position', startFen: START, moves: [], name: '', note: '' });
  });

  test('keeps a valid source, drops an invalid one', () => {
    const ok = normalizeSaved({ kind: 'position', startFen: START, moves: [], source: { gameId: 'g1', ply: 12, title: 'vs x' } });
    expect(ok.source).toEqual({ gameId: 'g1', ply: 12, title: 'vs x' });
    const bad = normalizeSaved({ kind: 'position', startFen: START, moves: [], source: { gameId: 'g1', ply: -3, title: '' } });
    expect(bad.source).toBeUndefined();
  });

  test('rejects bad input', () => {
    const bad = (x: object) => expect(() => normalizeSaved(x as never)).toThrow(SavedValidationError);
    bad({ kind: 'line', startFen: 'not a fen', moves: ['e2e4'] });
    bad({ kind: 'line', startFen: START, moves: ['e2e5'] });
    bad({ kind: 'line', startFen: START, moves: ['e2e4', 'e2e4'] });
    bad({ kind: 'line', startFen: START, moves: [] });
    bad({ kind: 'position', startFen: START, moves: ['e2e4'] });
    bad({ kind: 'game', startFen: START, moves: [] });
    bad({ kind: 'line', startFen: START, moves: Array(301).fill('e2e4') });
  });

  test('truncates an overlong name and note', () => {
    const r = normalizeSaved({ kind: 'position', startFen: START, moves: [], name: 'x'.repeat(500), note: 'y'.repeat(9000) });
    expect(r.name.length).toBe(120);
    expect(r.note.length).toBe(4000);
  });
});

describe('savedEndFen / sameContent', () => {
  test('end position of a line, or the start of a position', () => {
    expect(savedEndFen({ startFen: START, moves: [] })).toBe(START);
    expect(savedEndFen({ startFen: START, moves: ['e2e4'] })).toBe('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
  });
  test('same content ignores move counters', () => {
    expect(sameContent({ startFen: START, moves: ['e2e4'] }, { startFen: START.replace('0 1', '4 9'), moves: ['e2e4'] })).toBe(true);
    expect(sameContent({ startFen: START, moves: ['e2e4'] }, { startFen: START, moves: ['d2d4'] })).toBe(false);
  });
});

describe('mergeRecords (last write wins)', () => {
  const item = (id: string, updatedAt: number, extra: Partial<SavedItem> = {}): SavedItem => ({
    id,
    createdAt: 1,
    updatedAt,
    kind: 'position',
    startFen: START,
    moves: [],
    name: `${id}@${updatedAt}`,
    note: '',
    ...extra,
  });

  test('unions records from both sides', () => {
    const r = mergeRecords([item('a', 1)], [item('b', 1)]);
    expect(r.map((x) => x.id).sort()).toEqual(['a', 'b']);
  });

  test('the later edit wins, whichever side it is on', () => {
    expect(mergeRecords([item('a', 5)], [item('a', 9)])[0]!.name).toBe('a@9');
    expect(mergeRecords([item('a', 9)], [item('a', 5)])[0]!.name).toBe('a@9');
  });

  test('a newer deletion wins; an older deletion loses to a later edit', () => {
    expect(mergeRecords([item('a', 5)], [item('a', 6, { deletedAt: 6 })])[0]!.deletedAt).toBe(6);
    expect(mergeRecords([item('a', 7)], [item('a', 6, { deletedAt: 6 })])[0]!.deletedAt).toBeUndefined();
  });

  test('ties resolve the same way regardless of order', () => {
    const x = item('a', 5, { name: 'left' });
    const y = item('a', 5, { name: 'right' });
    expect(mergeRecords([x], [y])).toEqual(mergeRecords([y], [x]));
    const del = item('a', 5, { deletedAt: 5 });
    expect(mergeRecords([x], [del])[0]!.deletedAt).toBe(5);
    expect(mergeRecords([del], [x])[0]!.deletedAt).toBe(5);
  });

  test('merging is idempotent', () => {
    const a = [item('a', 3), item('b', 4)];
    const b = [item('a', 5), item('c', 1)];
    const once = mergeRecords(a, b);
    expect(mergeRecords(once, b)).toEqual(once);
  });

  test('liveRecords hides tombstones and sorts newest first', () => {
    const r = liveRecords([item('a', 3), item('b', 9), item('c', 5, { deletedAt: 5 })]);
    expect(r.map((x) => x.id)).toEqual(['b', 'a']);
  });
});
