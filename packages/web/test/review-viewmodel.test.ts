import { describe, expect, test } from 'bun:test';
import { INITIAL_FEN, parseGame, playSan, POPULAR_OPENINGS, type LabeledMove, type PositionEval } from '@app/core';
import {
  applyBoardMove,
  bestLineBefore,
  betterMoveArrow,
  engineLines,
  evalText,
  explorationMoveText,
  formatMonth,
  graphAreaPath,
  graphPoints,
  lineText,
  numberedMoves,
  plyAtX,
  shownFen,
  stepExploration,
  whiteWin,
} from '../src/viewmodel.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const ev = (cp: number, fen = START, moves = ['e2e4', 'e7e5']): PositionEval => ({ fen, lines: [{ moves, score: { cp }, depth: 20 }] });
const MATED = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';

describe('whiteWin / evalText', () => {
  test('level, unknown, and finished positions', () => {
    expect(whiteWin(ev(0))).toBe(50);
    expect(whiteWin(undefined)).toBeNull();
    expect(whiteWin({ fen: START, lines: [] })).toBeNull();
    expect(whiteWin({ fen: MATED, lines: [], terminal: 'checkmate' })).toBe(0);
  });
  test('text', () => {
    expect(evalText(ev(35))).toBe('+0.35');
    expect(evalText({ fen: MATED, lines: [], terminal: 'checkmate' })).toBe('0-1');
    expect(evalText({ fen: START, lines: [], terminal: 'stalemate' })).toBe('½-½');
  });
});

describe('engineLines', () => {
  test('converts each line to SAN with its score', () => {
    const e: PositionEval = {
      fen: START,
      lines: [
        { moves: ['e2e4', 'e7e5', 'g1f3'], score: { cp: 30 }, depth: 20 },
        { moves: ['d2d4', 'd7d5'], score: { cp: 25 }, depth: 20 },
      ],
    };
    expect(engineLines(e)).toEqual([
      { score: '+0.30', san: ['e4', 'e5', 'Nf3'], firstUci: 'e2e4' },
      { score: '+0.25', san: ['d4', 'd5'], firstUci: 'd2d4' },
    ]);
  });
  test('no evaluation, no lines', () => expect(engineLines(undefined)).toEqual([]));
});

describe('eval graph', () => {
  test('maps plies to x and win% to y (top = White winning)', () => {
    const pts = graphPoints([ev(0), undefined, { fen: MATED, lines: [], terminal: 'checkmate' }], 200, 100);
    expect(pts).toEqual([
      { ply: 0, x: 0, y: 50 },
      { ply: 2, x: 200, y: 100 },
    ]);
  });
  test('area path closes along the bottom edge', () => {
    expect(graphAreaPath([{ ply: 0, x: 0, y: 50 }, { ply: 1, x: 10, y: 20 }], 100)).toBe('M0.0,100 L0.0,50.0 C3.3,50.0 6.7,20.0 10.0,20.0 L10.0,100 Z');
    expect(graphAreaPath([], 100)).toBe('');
  });
  test('the curve never goes beyond the points on either side', () => {
    const ys = [50, 48, 90, 91, 0, 0, 100, 60, 20, 19];
    const path = graphAreaPath(ys.map((y, ply) => ({ ply, x: ply * 10, y })), 100);
    const curves = [...path.matchAll(/C[\d.-]+,([\d.-]+) [\d.-]+,([\d.-]+) /g)];
    expect(curves).toHaveLength(ys.length - 1);
    curves.forEach((c, i) => {
      const [low, high] = [Math.min(ys[i]!, ys[i + 1]!), Math.max(ys[i]!, ys[i + 1]!)];
      for (const y of [Number(c[1]), Number(c[2])]) {
        expect(y).toBeGreaterThanOrEqual(low - 0.05);
        expect(y).toBeLessThanOrEqual(high + 0.05);
      }
    });
  });
  test('plyAtX rounds to the nearest ply and clamps', () => {
    expect(plyAtX(49, 100, 10)).toBe(5);
    expect(plyAtX(-5, 100, 10)).toBe(0);
    expect(plyAtX(500, 100, 10)).toBe(10);
  });
});

describe('numberedMoves', () => {
  test('matches the text from playing the moves', () => {
    for (const o of POPULAR_OPENINGS.flatMap((g) => g.openings)) {
      const sans = o.moves.split(' ');
      expect(numberedMoves(sans)).toBe(lineText(playSan(INITIAL_FEN, sans)));
    }
    expect(numberedMoves([])).toBe('');
  });
});

describe('betterMoveArrow', () => {
  const m = (label: LabeledMove['label'], bestUci = 'd2d4') => ({ label, uci: 'e2e4', bestUci }) as LabeledMove;
  test('shown for moves worse than best', () => expect(betterMoveArrow(m('mistake'))).toEqual(['d2', 'd4']));
  test('not for best, book, great or brilliant moves', () => {
    for (const l of ['best', 'book', 'great', 'brilliant'] as const) expect(betterMoveArrow(m(l))).toBeNull();
  });
  test('not when the best move is the move played', () => expect(betterMoveArrow(m('excellent', 'e2e4'))).toBeNull());
});

describe('exploration', () => {
  const game = parseGame('1. e4 e5 2. Nf3 Nc6 *');

  test("playing the game's own next move just steps forward", () => {
    expect(applyBoardMove(game, 0, null, 'e2e4')).toEqual({ kind: 'game', ply: 1 });
  });

  test('a different move starts an exploration from the current ply', () => {
    const r = applyBoardMove(game, 2, null, 'f1c4');
    expect(r.kind).toBe('explore');
    if (r.kind !== 'explore') return;
    expect(r.exploration.basePly).toBe(2);
    expect(r.exploration.line.map((m) => m.san)).toEqual(['Bc4']);
    expect(shownFen(game, 2, r.exploration)).toBe(r.exploration.line[0]!.fenAfter);
  });

  test('extends the line, replays an existing next move, and truncates on a new branch', () => {
    let r = applyBoardMove(game, 2, null, 'f1c4');
    if (r.kind !== 'explore') throw new Error();
    r = applyBoardMove(game, 2, r.exploration, 'g8f6');
    if (r.kind !== 'explore') throw new Error();
    expect(r.exploration.line.map((m) => m.san)).toEqual(['Bc4', 'Nf6']);

    const back = stepExploration(r.exploration, -1)!;
    expect(back.cursor).toBe(1);
    const same = applyBoardMove(game, 2, back, 'g8f6');
    if (same.kind !== 'explore') throw new Error();
    expect(same.exploration.line.length).toBe(2); // replayed, not duplicated
    const branch = applyBoardMove(game, 2, back, 'f8c5');
    if (branch.kind !== 'explore') throw new Error();
    expect(branch.exploration.line.map((m) => m.san)).toEqual(['Bc4', 'Bc5']);
  });

  test('stepping back past the start returns to the game; forward is clamped', () => {
    const r = applyBoardMove(game, 2, null, 'f1c4');
    if (r.kind !== 'explore') throw new Error();
    expect(stepExploration(r.exploration, 5)!.cursor).toBe(1);
    expect(stepExploration({ ...r.exploration, cursor: 0 }, -1)).toBeNull();
    expect(shownFen(game, 2, { ...r.exploration, cursor: 0 })).toBe(game.moves[1]!.fenAfter);
  });

  test('illegal moves throw', () => {
    expect(() => applyBoardMove(game, 0, null, 'e2e5')).toThrow();
  });

  test('move numbers for exploration lines', () => {
    const white = applyBoardMove(game, 2, null, 'd2d4'); // after 1... e5, White plays 2. d4
    const black = applyBoardMove(game, 1, null, 'd7d5'); // after 1. e4, Black plays 1... d5
    if (white.kind !== 'explore' || black.kind !== 'explore') throw new Error();
    expect(explorationMoveText(white.exploration.line[0]!, 0)).toBe('2. d4');
    expect(explorationMoveText(black.exploration.line[0]!, 0)).toBe('1... d5');
    expect(explorationMoveText(black.exploration.line[0]!, 1)).toBe('d5');
  });
});

describe('formatMonth', () => {
  test('names the month and year', () => {
    expect(formatMonth('2026-12')).toMatch(/2026/);
    expect(formatMonth('2026-12')).not.toBe('2026-12');
    expect(formatMonth('garbage')).toBe('garbage');
  });
});

describe('bestLineBefore', () => {
  const game = parseGame('1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 *');
  const positions: (PositionEval | undefined)[] = [];
  // Before 3... Nf6 (ply 6), the engine wanted 3... g6 4. Qf3 Nf6.
  positions[5] = { fen: game.moves[4]!.fenAfter, lines: [{ moves: ['g7g6', 'h5f3', 'g8f6'], score: { cp: 0 }, depth: 20 }] };

  test('plays out the engine line from the position before the move', () => {
    expect(bestLineBefore(game, positions, 6).map((m) => m.san)).toEqual(['g6', 'Qf3', 'Nf6']);
  });
  test('empty without an evaluation, or at the start', () => {
    expect(bestLineBefore(game, positions, 3)).toEqual([]);
    expect(bestLineBefore(game, positions, 0)).toEqual([]);
  });
  test('stops at max moves and at an illegal move', () => {
    expect(bestLineBefore(game, positions, 6, 2).length).toBe(2);
    const bad = [...positions];
    bad[5] = { ...positions[5]!, lines: [{ moves: ['g7g6', 'e1e8'], score: { cp: 0 }, depth: 1 }] };
    expect(bestLineBefore(game, bad, 6).map((m) => m.san)).toEqual(['g6']);
  });
});
