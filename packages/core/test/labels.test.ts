import { describe, expect, test } from 'bun:test';
import { createBook, NO_BOOK } from '../src/book.ts';
import { labelMoves, type Label } from '../src/labels.ts';
import { gameFromUci, type ParsedGame } from '../src/pgn.ts';
import type { PositionEval, Score } from '../src/ports.ts';
import { ev, fromFen, line, startPos, whiteEp } from './helpers.ts';

/**
 * Builds evals for a one-move game by White from the start position:
 * best move e2e4 worth `epBest` for White; the move played leads to White `epAfter`.
 */
function oneMove(played: string, epBest: number, epAfter: number, second?: [string, number]) {
  const game = gameFromUci(startPos(), [played]);
  const lines = [line('e2e4', whiteEp(epBest))];
  if (second) lines.push(line(second[0], whiteEp(second[1])));
  const evals: PositionEval[] = [ev(game.startFen, ...lines), ev(game.moves[0]!.fenAfter, line('e7e5', whiteEp(epAfter)))];
  return { game, evals };
}

function labelOf(played: string, epBest: number, epAfter: number, second?: [string, number]): Label {
  const { game, evals } = oneMove(played, epBest, epAfter, second);
  return labelMoves(game, evals, NO_BOOK)[0]!.label;
}

describe('loss bands (boundaries are inclusive at the top)', () => {
  const cases: [number, Label][] = [
    [0, 'best'],
    [0.01, 'excellent'],
    [0.02, 'excellent'],
    [0.0201, 'good'],
    [0.05, 'good'],
    [0.0501, 'inaccuracy'],
    [0.1, 'inaccuracy'],
    [0.1001, 'mistake'],
    [0.2, 'mistake'],
    [0.2001, 'blunder'],
    [0.45, 'blunder'],
  ];
  for (const [loss, label] of cases) {
    test(`loss ${loss} → ${label}`, () => expect(labelOf('d2d4', 0.5, 0.5 - loss)).toBe(label));
  }
});

describe('best', () => {
  test("engine's top move is best even if the next eval is slightly worse (search noise)", () => {
    const { game, evals } = oneMove('e2e4', 0.5, 0.47);
    const m = labelMoves(game, evals, NO_BOOK)[0]!;
    expect(m.label).toBe('best');
    expect(m.loss).toBe(0);
  });

  test('a move that scores better than "best" clamps to zero loss', () => {
    const { game, evals } = oneMove('d2d4', 0.5, 0.55);
    const m = labelMoves(game, evals, NO_BOOK)[0]!;
    expect(m.loss).toBe(0);
    expect(m.label).toBe('best');
  });

  test('keeping a forced mate, just slower, is not a mistake', () => {
    const game = gameFromUci(startPos(), ['d2d4']);
    const evals = [
      ev(game.startFen, line('e2e4', { mate: 2 })),
      ev(game.moves[0]!.fenAfter, line('e7e5', { mate: 5 })),
    ];
    expect(labelMoves(game, evals, NO_BOOK)[0]!.label).toBe('best');
  });

  test("castling matches the engine's castling move", () => {
    const fen = 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1';
    const game = gameFromUci(fromFen(fen), ['e1g1']);
    const evals = [ev(fen, line('e1g1', whiteEp(0.5))), ev(game.moves[0]!.fenAfter, line('e8g8', whiteEp(0.45)))];
    expect(labelMoves(game, evals, NO_BOOK)[0]!).toMatchObject({ label: 'best', loss: 0, bestSan: 'O-O' });
  });

  test('reports the best move in SAN', () => {
    const { game, evals } = oneMove('d2d4', 0.5, 0.4);
    expect(labelMoves(game, evals, NO_BOOK)[0]).toMatchObject({ bestUci: 'e2e4', bestSan: 'e4' });
  });
});

describe('great', () => {
  test('best move with a big gap to the second-best line', () => {
    expect(labelOf('e2e4', 0.6, 0.6, ['d2d4', 0.45])).toBe('great');
  });
  test('gap just under the threshold is only best', () => {
    expect(labelOf('e2e4', 0.6, 0.6, ['d2d4', 0.46])).toBe('best');
  });
  test('not when already winning', () => {
    expect(labelOf('e2e4', 0.975, 0.975, ['d2d4', 0.5])).toBe('best');
  });
  test('needs a second line', () => {
    expect(labelOf('e2e4', 0.6, 0.6)).toBe('best');
  });
  test('an obvious recapture is not great', () => {
    // 1. e4 d5 2. exd5 Qxd5: Qxd5 recaptures on d5.
    const game = gameFromUci(startPos(), ['e2e4', 'd7d5', 'e4d5', 'd8d5']);
    const evals = [
      ev(game.startFen, line('e2e4', whiteEp(0.5))),
      ev(game.moves[0]!.fenAfter, line('d7d5', whiteEp(0.5))),
      ev(game.moves[1]!.fenAfter, line('e4d5', whiteEp(0.5))),
      ev(game.moves[2]!.fenAfter, line('d8d5', whiteEp(0.5)), line('g8f6', whiteEp(0.8))),
      ev(game.moves[3]!.fenAfter, line('b1c3', whiteEp(0.5))),
    ];
    expect(labelMoves(game, evals, NO_BOOK)[3]!.label).toBe('best');
  });
});

describe('brilliant', () => {
  const GREEK_GIFT = 'r1bq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 1';
  function greekGift(epAfter: number, epBest = 0.6): Label {
    const game = gameFromUci(fromFen(GREEK_GIFT), ['d3h7']);
    const evals = [ev(game.startFen, line('d3h7', whiteEp(epBest))), ev(game.moves[0]!.fenAfter, line('g8h7', whiteEp(epAfter)))];
    return labelMoves(game, evals, NO_BOOK)[0]!.label;
  }

  test('a sound piece sacrifice that is the best move', () => expect(greekGift(0.6)).toBe('brilliant'));
  test('a near-best sacrifice (within 0.02) still counts', () => {
    const game = gameFromUci(fromFen(GREEK_GIFT), ['d3h7']);
    const evals = [ev(game.startFen, line('f3g5', whiteEp(0.62))), ev(game.moves[0]!.fenAfter, line('g8h7', whiteEp(0.605)))];
    expect(labelMoves(game, evals, NO_BOOK)[0]!.label).toBe('brilliant');
  });
  test('an unsound sacrifice is judged by its loss', () => {
    const game = gameFromUci(fromFen(GREEK_GIFT), ['d3h7']);
    const evals = [ev(game.startFen, line('f3g5', whiteEp(0.6))), ev(game.moves[0]!.fenAfter, line('g8h7', whiteEp(0.3)))];
    expect(labelMoves(game, evals, NO_BOOK)[0]!.label).toBe('blunder');
  });
  test('not when the position after is losing', () => expect(greekGift(0.45, 0.45)).not.toBe('brilliant'));
  test('not when already completely winning', () => expect(greekGift(0.975, 0.975)).not.toBe('brilliant'));
  test('an even trade is not a sacrifice', () => {
    const game = gameFromUci(fromFen('4k3/8/4p3/3n4/8/2N5/8/4K3 w - - 0 1'), ['c3d5']);
    const evals = [ev(game.startFen, line('c3d5', whiteEp(0.6))), ev(game.moves[0]!.fenAfter, line('e6d5', whiteEp(0.6)))];
    expect(labelMoves(game, evals, NO_BOOK)[0]!.label).toBe('best');
  });
});

describe('miss', () => {
  // 1. e4 (White blunders, loses 0.25), then Black's reply.
  function afterBlunder(blackLoss: number): Label {
    const game = gameFromUci(startPos(), ['e2e4', 'e7e5']);
    const evals = [
      ev(game.startFen, line('d2d4', whiteEp(0.5))),
      // After White's blunder Black has 0.75 with best play (White 0.25)...
      ev(game.moves[0]!.fenAfter, line('c7c5', whiteEp(0.25))),
      // ...and Black's move leaves Black with 0.75 - blackLoss.
      ev(game.moves[1]!.fenAfter, line('g1f3', whiteEp(0.25 + blackLoss))),
    ];
    return labelMoves(game, evals, NO_BOOK)[1]!.label;
  }

  test('failing to punish gives back at least half → miss', () => expect(afterBlunder(0.15)).toBe('miss'));
  test('a small slip after the opponent blunders is not a miss', () => expect(afterBlunder(0.04)).toBe('good'));
  test('a mistake that keeps most of the gift is a mistake, not a miss', () => {
    // Opponent gave 0.25; losing 0.11 back is under half... but ≥ missMinLoss. Half of 0.25 = 0.125.
    expect(afterBlunder(0.11)).toBe('mistake');
  });
  test('without an opponent mistake, a mistake is a mistake', () => {
    const game = gameFromUci(startPos(), ['e2e4', 'e7e5']);
    const evals = [
      ev(game.startFen, line('e2e4', whiteEp(0.5))),
      ev(game.moves[0]!.fenAfter, line('c7c5', whiteEp(0.5))),
      ev(game.moves[1]!.fenAfter, line('g1f3', whiteEp(0.65))),
    ];
    expect(labelMoves(game, evals, NO_BOOK)[1]!.label).toBe('mistake');
  });
});

describe('book', () => {
  function bookGame(moves: string[], bookUci: string[][]): ParsedGame & { labels: Label[] } {
    const game = gameFromUci(startPos(), moves);
    const positions = bookUci.map((ms) => {
      const g = gameFromUci(startPos(), ms);
      return g.moves.at(-1)!.fenAfter;
    });
    const evals = [game.startFen, ...game.moves.map((m) => m.fenAfter)].map((fen, i) =>
      ev(fen, line(moves[i] ?? 'a2a3', { cp: 0 } as Score)),
    );
    return { ...game, labels: labelMoves(game, evals, createBook(positions)).map((m) => m.label) };
  }

  test('moves stay book while the resulting position is in the book', () => {
    expect(bookGame(['e2e4', 'e7e5', 'g1f3'], [['e2e4'], ['e2e4', 'e7e5']]).labels).toEqual(['book', 'book', 'best']);
  });

  test('never returns to book after leaving it', () => {
    expect(bookGame(['e2e4', 'e7e6', 'g1f3'], [['e2e4'], ['e2e4', 'e7e6', 'g1f3']]).labels[2]).not.toBe('book');
  });

  test('book matches positions regardless of move counters', () => {
    // Transposition: 1. Nf3 Nf6 2. Ng1 Ng8 reaches the start position with different counters.
    const isBook = createBook(['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1']);
    expect(isBook('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 4 3')).toBe(true);
  });
});

describe('forced moves', () => {
  test('the only legal move is labeled best and flagged forced', () => {
    const game = gameFromUci(fromFen('k7/8/8/8/8/8/1r6/K7 w - - 0 1'), ['a1b2']);
    const evals: PositionEval[] = [
      ev(game.startFen, line('a1b2', { cp: 0 })),
      { fen: game.moves[0]!.fenAfter, lines: [], terminal: 'insufficient' },
    ];
    expect(labelMoves(game, evals, NO_BOOK)[0]).toMatchObject({ label: 'best', forced: true });
  });
});

describe('input validation', () => {
  test('requires one eval per position', () => {
    const { game, evals } = oneMove('e2e4', 0.5, 0.5);
    expect(() => labelMoves(game, evals.slice(0, 1), NO_BOOK)).toThrow(/expected 2 evaluations/);
  });
});
