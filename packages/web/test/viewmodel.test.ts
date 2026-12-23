import { describe, expect, test } from 'bun:test';
import { parseGame, type AnalysisState, type GameAnalysis, type GameListItem, type LabeledMove } from '@app/core';
import { analysisAfter, fenAt, formatWhen, gameRow, labelCounts, lastMoveAt, moveComment, moveRows, progressText, statusText } from '../src/viewmodel.ts';

const game = parseGame('1. e4 e5 2. Nf3 Nc6 3. Bb5 *');

describe('moveRows', () => {
  test('pairs white and black moves by move number', () => {
    const rows = moveRows(game, []);
    expect(rows.map((r) => [r.number, r.white?.san, r.black?.san])).toEqual([
      [1, 'e4', 'e5'],
      [2, 'Nf3', 'Nc6'],
      [3, 'Bb5', undefined],
    ]);
  });

  test('a game starting with Black to move has an empty white cell', () => {
    const g = parseGame('[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/4P3/4K3 b - - 0 7"]\n\n7... Kd7 8. e4 *');
    expect(moveRows(g, []).map((r) => [r.number, r.white?.san, r.black?.san])).toEqual([
      [7, undefined, 'Kd7'],
      [8, 'e4', undefined],
    ]);
  });

  test('attaches labels by ply', () => {
    const labels = [{ ply: 2, label: 'blunder' } as LabeledMove];
    expect(moveRows(game, labels)[0]!.black!.label).toBe('blunder');
    expect(moveRows(game, labels)[0]!.white!.label).toBeUndefined();
  });
});

describe('board helpers', () => {
  test('fenAt and lastMoveAt', () => {
    expect(fenAt(game, 0)).toBe(game.startFen);
    expect(fenAt(game, 2)).toBe(game.moves[1]!.fenAfter);
    expect(lastMoveAt(game, 0)).toBeUndefined();
    expect(lastMoveAt(game, 3)).toEqual(['g1', 'f3']);
  });
});

describe('moveComment', () => {
  const base = { san: 'Nf6', uci: 'g8f6', bestSan: 'Qf6', bestUci: 'd8f6', forced: false } as LabeledMove;
  test('names the label and the better move', () => {
    expect(moveComment({ ...base, label: 'mistake' })).toBe('Nf6 is a mistake. Best was Qf6.');
    expect(moveComment({ ...base, label: 'inaccuracy' })).toBe('Nf6 is an inaccuracy. Best was Qf6.');
    expect(moveComment({ ...base, label: 'brilliant' })).toBe('Nf6 is a brilliant move!');
    expect(moveComment({ ...base, label: 'best', forced: true })).toBe('Nf6 was the only legal move.');
  });
});

describe('labelCounts', () => {
  test('counts per color', () => {
    const moves = [
      { label: 'best', color: 'white' },
      { label: 'best', color: 'black' },
      { label: 'blunder', color: 'black' },
    ] as LabeledMove[];
    const c = labelCounts(moves);
    expect(c.best).toEqual({ white: 1, black: 1 });
    expect(c.blunder).toEqual({ white: 0, black: 1 });
    expect(c.great).toEqual({ white: 0, black: 0 });
  });
});

const listItem: GameListItem = {
  summary: {
    id: 'x',
    url: 'u',
    endTime: Date.UTC(2026, 11, 17, 13),
    timeClass: 'rapid',
    timeControl: '600',
    rated: true,
    white: { username: 'kelly', rating: 721, result: 'checkmated' },
    black: { username: 'AidenLapp', rating: 1060, result: 'win' },
    pgn: '',
    sourceAccuracy: { white: 65.8, black: 77.3 },
  },
  analysis: { state: 'done', accuracy: { white: 60, black: 80 } },
};

describe('gameRow', () => {
  const item = listItem;
  test('is written from my point of view (username is case-insensitive)', () => {
    const r = gameRow(item, 'aidenlapp', Date.UTC(2026, 11, 22));
    expect(r.myColor).toBe('black');
    expect(r.opponent).toEqual({ name: 'kelly', rating: 721 });
    expect(r.outcome).toBe('win');
    expect(r.accuracy).toEqual({ me: 80, opponent: 60 });
    expect(r.chesscomAccuracy).toEqual({ me: 77.3, opponent: 65.8 });
  });

  test('no accuracy until analyzed', () => {
    expect(gameRow({ ...item, analysis: { state: 'none' } }, 'AidenLapp', 0).accuracy).toBeNull();
  });
});

describe('analysisAfter', () => {
  const accuracy = { white: 71, black: 82 };
  const progress = (phase: 'quick' | 'full' | 'refining', done: number) => ({ type: 'progress', gameId: 'g', phase, index: 0, done, total: 60, moves: [], position: { fen: '', lines: [] } }) as const;
  const row = (analysis: AnalysisState) => {
    const r = gameRow({ summary: listItem.summary, analysis }, 'AidenLapp', 0);
    return [r.accuracy?.me ?? null, r.refining];
  };
  test('the quick accuracy stays while the full analysis refines it', () => {
    let a = analysisAfter({ state: 'none' }, progress('quick', 59));
    expect(row(a)).toEqual([null, null]);
    a = analysisAfter(a, { type: 'provisional', gameId: 'g', analysis: { accuracy, positions: Array(60).fill(null) } as unknown as GameAnalysis });
    expect(row(a)).toEqual([82, 0]);
    a = analysisAfter(a, progress('refining', 30));
    expect(row(a)).toEqual([82, 50]);
    a = analysisAfter(a, { type: 'status', gameId: 'g', status: { state: 'done', accuracy: { white: 70, black: 83 } } });
    expect(row(a)).toEqual([83, null]);
  });
});

describe('statusText', () => {
  test('describes analysis progress', () => {
    expect(statusText({ state: 'none' })).toBe('');
    expect(statusText({ state: 'queued', done: 0, total: 0 })).toBe('Queued');
    expect(statusText({ state: 'running', done: 15, total: 60 })).toBe('Analyzing 25%');
    expect(statusText({ state: 'running', done: 30, total: 60, phase: 'refining' })).toBe('Refining 50%');
  });
  test('the review progress bar says when a quick review is showing', () => {
    expect(progressText({ done: 12, total: 60, phase: 'quick' })).toBe('Analyzing 12/60');
    expect(progressText({ done: 12, total: 60, phase: 'refining' })).toBe('Quick review shown · refining 12/60');
    expect(progressText({ done: 0, total: 0 })).toBe('Analyzing 0/…');
  });
});

describe('formatWhen', () => {
  const now = new Date(2026, 11, 22, 18, 0).getTime();
  test('today and yesterday get relative names', () => {
    expect(formatWhen(new Date(2026, 11, 22, 9, 5).getTime(), now)).toStartWith('Today');
    expect(formatWhen(new Date(2026, 11, 21, 9, 5).getTime(), now)).toStartWith('Yesterday');
  });
  test('older dates show month and day, with year only if different', () => {
    expect(formatWhen(new Date(2026, 10, 3).getTime(), now)).not.toMatch(/2026/);
    expect(formatWhen(new Date(2025, 10, 3).getTime(), now)).toMatch(/2025/);
  });
});
