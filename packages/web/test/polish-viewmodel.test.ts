import { describe, expect, test } from 'bun:test';
import { isKnightJump, knightArrowPoints, puzzleRecordText, squareCenter } from '../src/viewmodel.ts';

describe('knight arrows', () => {
  test('detects knight jumps only', () => {
    expect(isKnightJump('g1', 'f3')).toBe(true);
    expect(isKnightJump('b1', 'd2')).toBe(true);
    expect(isKnightJump('e2', 'e4')).toBe(false);
    expect(isKnightJump('c1', 'e3')).toBe(false);
  });

  test('square centers flip with the board', () => {
    expect(squareCenter('a1', 'white')).toEqual([0.5, 7.5]);
    expect(squareCenter('a1', 'black')).toEqual([7.5, 0.5]);
    expect(squareCenter('h8', 'white')).toEqual([7.5, 0.5]);
  });

  test('the two-square leg comes first, then the one-square leg', () => {
    // g1-f3: two up, one left. White's view: g1 (6.5,7.5) → corner (6.5,5.5) → f3 (5.5,5.5)
    expect(knightArrowPoints('g1', 'f3', 'white')).toEqual([[6.5, 7.5], [6.5, 5.5], [5.5, 5.5]]);
    // b1-d2: two right, one up.
    expect(knightArrowPoints('b1', 'd2', 'white')).toEqual([[1.5, 7.5], [3.5, 7.5], [3.5, 6.5]]);
    // Flipped board: still two-then-one.
    const [s, c, t] = knightArrowPoints('g1', 'f3', 'black');
    expect(Math.abs(c[1] - s[1])).toBe(2);
    expect(Math.abs(t[0] - c[0])).toBe(1);
  });
});

describe('puzzleRecordText', () => {
  test('rated record with a percentage, plus Climb when there is any', () => {
    expect(puzzleRecordText({ attempts: 3, solved: 2, rushAttempts: 34, rushSolved: 31 })).toBe('2 of 3 rated solved (67%) · Climb: 31 of 34');
    expect(puzzleRecordText({ attempts: 0, solved: 0, rushAttempts: 0, rushSolved: 0 })).toBe('No rated puzzles yet');
    expect(puzzleRecordText({ attempts: 4, solved: 4, rushAttempts: 0, rushSolved: 0 })).toBe('4 of 4 rated solved (100%)');
  });
});

import { INITIAL_FEN, playSan, type PositionEval } from '@app/core';
import { evalBarText, lineRows } from '../src/viewmodel.ts';

describe('evalBarText', () => {
  const ev = (score: PositionEval['lines'][number]['score']): PositionEval => ({ fen: INITIAL_FEN, lines: [{ moves: ['e2e4'], score, depth: 20 }] });
  test('fits the bar: no sign, one decimal under 10, whole numbers above, mates as M', () => {
    expect(evalBarText(ev({ cp: 35 }))).toBe('0.3');
    expect(evalBarText(ev({ cp: -240 }))).toBe('2.4');
    expect(evalBarText(ev({ cp: 1035 }))).toBe('10');
    expect(evalBarText(ev({ cp: -99999 }))).toBe('99');
    expect(evalBarText(ev({ mate: -4 }))).toBe('M4');
    expect(evalBarText(undefined)).toBe('');
    for (const cp of [0, 999, 1000, 5000, -12345]) expect(evalBarText(ev({ cp })).length).toBeLessThanOrEqual(3);
  });
});

describe('lineRows', () => {
  test('numbered rows of white and black moves', () => {
    const line = playSan(INITIAL_FEN, ['e4', 'e5', 'Nf3']);
    expect(lineRows(line)).toEqual([
      { number: 1, white: { san: 'e4', cursor: 1 }, black: { san: 'e5', cursor: 2 } },
      { number: 2, white: { san: 'Nf3', cursor: 3 } },
    ]);
  });

  test('a line starting with Black has an empty White cell first', () => {
    const fen = playSan(INITIAL_FEN, ['e4'])[0]!.fenAfter;
    const line = playSan(fen, ['c5', 'Nf3']);
    expect(lineRows(line)).toEqual([
      { number: 1, black: { san: 'c5', cursor: 1 } },
      { number: 2, white: { san: 'Nf3', cursor: 2 } },
    ]);
  });
});

import { lineStartsWith } from '../src/viewmodel.ts';

describe('lineStartsWith', () => {
  const line = playSan(INITIAL_FEN, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']);
  test('matches the opening a line was loaded from, even after more moves', () => {
    expect(lineStartsWith(line, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'])).toBe(true);
    expect(lineStartsWith(line, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'])).toBe(false);
    expect(lineStartsWith(line.slice(0, 2), ['e4', 'e5', 'Nf3'])).toBe(false);
    expect(lineStartsWith(line, [])).toBe(false);
  });
});

import { formatGames, mainLineStart, resultShares } from '../src/viewmodel.ts';

test('the main line follows your moves and replaces only an earlier main line', () => {
  expect(mainLineStart(5, 0, null)).toBe(5); // the Italian, opened at its start
  expect(mainLineStart(0, 0, null)).toBe(0);
  expect(mainLineStart(20, 0, 5)).toBe(5); // pressed again
  expect(mainLineStart(20, 8, 5)).toBe(8);
});

describe('explorer display', () => {
  test('game counts', () => {
    expect([formatGames(312), formatGames(1234), formatGames(62_700), formatGames(1_368_125), formatGames(12_000_000)]).toEqual(['312', '1.2k', '63k', '1.4M', '12M']);
  });
  test('result shares are whole percents that add to 100', () => {
    expect(resultShares({ white: 1, draws: 1, black: 1 })).toEqual([34, 33, 33]);
    expect(resultShares({ white: 431551, draws: 610338, black: 326236 }).reduce((a, b) => a + b, 0)).toBe(100);
    expect(resultShares({ white: 0, draws: 0, black: 0 })).toEqual([0, 0, 0]);
  });
});

import { avatarColor, avatarInitial, OUTCOME_TEXT } from '../src/viewmodel.ts';

describe('default avatars', () => {
  test('initial and a stable color per name, any case', () => {
    expect(avatarInitial('AidenLapp')).toBe('A');
    expect(avatarInitial('_x9')).toBe('X');
    expect(avatarInitial('__')).toBe('?');
    expect(avatarColor('Hikaru')).toBe(avatarColor('hikaru'));
    expect(avatarColor('Hikaru')).toMatch(/^#[0-9a-f]{6}$/);
  });
});

test('results read Win / Loss / Draw', () => {
  expect(OUTCOME_TEXT).toEqual({ win: 'Win', loss: 'Loss', draw: 'Draw' });
});

import { playerAccuracy } from '../src/viewmodel.ts';
import type { GameListItem } from '@app/core';

describe('playerAccuracy', () => {
  const summary = { id: 'g', white: { username: 'A', rating: 1, result: 'win' }, black: { username: 'B', rating: 1, result: 'resigned' } } as GameListItem['summary'];
  test('ours, then chess.com, then the status', () => {
    expect(playerAccuracy({ summary, analysis: { state: 'done', accuracy: { white: 81.24, black: 60 } } }, 'white')).toEqual({ text: '81.2', source: 'ours' });
    expect(playerAccuracy({ summary: { ...summary, sourceAccuracy: { white: 70, black: 55.5 } }, analysis: { state: 'queued', done: 0, total: 0 } }, 'black')).toEqual({ text: '55.5', source: 'chesscom' });
    expect(playerAccuracy({ summary, analysis: { state: 'none' } }, 'white').source).toBe('status');
  });
});

import { agoText, guestDataText, syncStatusText } from '../src/viewmodel.ts';

describe('account text', () => {
  const now = Date.UTC(2026, 11, 23, 15, 0);
  test('sync status', () => {
    expect(syncStatusText({ state: 'idle', lastSyncedAt: now - 30_000, pending: 0 }, now)).toBe('Synced just now.');
    expect(syncStatusText({ state: 'idle', lastSyncedAt: now - 5 * 60_000, pending: 3 }, now)).toBe('Synced 5 min ago · 3 changes waiting.');
    expect(syncStatusText({ state: 'idle', lastSyncedAt: null, pending: 1 }, now)).toBe('Not synced yet · 1 change waiting.');
    expect(syncStatusText({ state: 'error', message: 'Offline.', lastSyncedAt: null, pending: 0 }, now)).toBe('Offline. Not synced yet.');
    expect(syncStatusText({ state: 'signed-out' }, now)).toContain('Sign in again');
    expect(syncStatusText({ state: 'syncing', lastSyncedAt: null, pending: 0 }, now)).toBe('Syncing…');
  });
  test('ago', () => {
    expect(agoText(now - 1000, now)).toBe('just now');
    expect(agoText(now - 59 * 60_000, now)).toBe('59 min ago');
  });
  test('guest data summary', () => {
    expect(guestDataText({ puzzles: 12, rushRuns: 0, saved: 3, follows: 1 })).toBe('12 puzzles, 3 saved items and 1 follow');
    expect(guestDataText({ puzzles: 1, rushRuns: 0, saved: 0, follows: 0 })).toBe('1 puzzle');
  });
});
