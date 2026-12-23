import { describe, expect, test } from 'bun:test';
import { INITIAL_FEN } from '../src/fen.ts';
import { followId } from '../src/players.ts';
import { attemptChange, followChange, parseIncoming, rushChange, savedChange, settingsChange } from '../src/sync-records.ts';

const attempt = { id: 'a1', puzzleId: 'abc12', mode: 'normal' as const, solved: true, puzzleRating: 1500, puzzleRd: 80, createdAt: 5 };
const saved = { id: 's1', kind: 'line' as const, startFen: INITIAL_FEN, moves: ['e2e4', 'e7e5'], name: 'Open', note: '', createdAt: 1, updatedAt: 2 };

describe('round trips', () => {
  test('every record kind survives the envelope', () => {
    expect(parseIncoming(settingsChange({ username: 'AidenLapp', preAnalyzeCount: 5, updatedAt: 9 }))).toEqual({ collection: 'settings', record: { username: 'AidenLapp', preAnalyzeCount: 5, updatedAt: 9 } });
    expect(parseIncoming(attemptChange(attempt))?.record).toEqual(attempt);
    expect(parseIncoming(rushChange({ id: 'r1', mode: '3min', score: 12, missed: ['p1'], createdAt: 3 }))?.record).toEqual({ id: 'r1', mode: '3min', score: 12, missed: ['p1'], createdAt: 3 });
    expect(parseIncoming(savedChange(saved))?.record).toEqual(saved);
    const f = { id: followId('Hikaru'), username: 'Hikaru', createdAt: 1, updatedAt: 4, deletedAt: 4 };
    const c = followChange(f);
    expect(c.deleted).toBe(true);
    expect(parseIncoming(c)?.record).toEqual(f);
  });
});

describe('rejects malformed records', () => {
  test.each([
    ['settings with a bad username', { ...settingsChange({ username: 'x y', preAnalyzeCount: 5, updatedAt: 1 }) }],
    ['settings with a wrong id', { ...settingsChange({ username: null, preAnalyzeCount: 5, updatedAt: 1 }), id: 'other' }],
    ['attempt whose id differs from the envelope', { ...attemptChange(attempt), id: 'different' }],
    ['attempt with a silly rating', attemptChange({ ...attempt, puzzleRating: 99999 })],
    ['rush run with an unknown mode', rushChange({ id: 'r', mode: 'blitz' as never, score: 1, missed: [], createdAt: 1 })],
    ['saved line with an illegal move', savedChange({ ...saved, moves: ['e2e5'] })],
    ['follow whose id does not match the username', { ...followChange({ id: 'follow:someone', username: 'Hikaru', createdAt: 1, updatedAt: 1 }) }],
  ])('%s', (_n, change) => {
    expect(parseIncoming(change as never)).toBeNull();
  });
});
