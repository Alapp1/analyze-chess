import { describe, expect, test } from 'bun:test';
import { createOpeningBook, deepOpeningAt, numberedMoves, openingAt, splitOpeningName, type OpeningEntry } from '../src/openings.ts';
import { parseGame } from '../src/pgn.ts';

const fensOf = (pgn: string) => {
  const g = parseGame(pgn);
  return [g.startFen, ...g.moves.map((m) => m.fenAfter)];
};
const after = (pgn: string) => fensOf(pgn).at(-1)!;

const entries: OpeningEntry[] = [
  [after('1. e4'), 'B00', "King's Pawn Game"],
  [after('1. e4 e5')],
  [after('1. e4 e5 2. Nf3')],
  [after('1. e4 e5 2. Nf3 Nc6'), 'C44', "King's Knight Opening: Normal Variation"],
  [after('1. e4 e5 2. Nf3 Nc6 3. Bc4'), 'C50', 'Italian Game'],
  [after('1. e4 e5 2. Nf3 Nc6 3. Bb5'), 'C60', 'Ruy Lopez'],
  [after('1. d4'), 'A40', "Queen's Pawn Game"],
  [after('1. d4 d5 2. c4'), 'D06', "Queen's Gambit"],
];
const book = createOpeningBook(entries);

describe('createOpeningBook', () => {
  test('every listed position is book; named ones have names', () => {
    expect(book.isBook(after('1. e4 e5'))).toBe(true);
    expect(book.opening(after('1. e4 e5'))).toBeNull();
    expect(book.opening(after('1. e4 e5 2. Nf3 Nc6 3. Bb5'))).toEqual({ eco: 'C60', name: 'Ruy Lopez' });
    expect(book.isBook(after('1. a4'))).toBe(false);
    expect(book.size).toBe(8);
  });

  test('lookup ignores move counters', () => {
    const fen = after('1. d4').replace(/ \d+ \d+$/, ' 7 30');
    expect(book.opening(fen)?.eco).toBe('A40');
  });

  test('the first name for a position wins if the data has duplicates', () => {
    const b = createOpeningBook([[after('1. e4'), 'B00', 'First'], [after('1. e4'), 'B00', 'Second']]);
    expect(b.opening(after('1. e4'))?.name).toBe('First');
  });
});

describe('openingAt', () => {
  test('the most specific name along the game', () => {
    expect(openingAt(book, fensOf('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 *'))).toEqual({ eco: 'C50', name: 'Italian Game' });
  });

  test('follows along move by move', () => {
    const fens = fensOf('1. e4 e5 2. Nf3 Nc6 3. Bc4 *');
    expect(openingAt(book, fens, 0)).toBeNull(); // start position
    expect(openingAt(book, fens, 1)?.eco).toBe('B00');
    expect(openingAt(book, fens, 2)?.eco).toBe('B00'); // 1...e5 has no name of its own
    expect(openingAt(book, fens, 4)?.eco).toBe('C44');
    expect(openingAt(book, fens, 5)?.eco).toBe('C50');
  });

  test('recognizes transpositions', () => {
    // 1. c4 d5 2. d4 reaches the Queen's Gambit position by a different order.
    expect(openingAt(book, fensOf('1. c4 d5 2. d4 *'))?.name).toBe("Queen's Gambit");
  });

  test('null when nothing is named', () => {
    expect(openingAt(book, fensOf('1. a4 a5 *'))).toBeNull();
    expect(openingAt(book, [])).toBeNull();
  });
});

describe('splitOpeningName', () => {
  test('family and variation', () => {
    expect(splitOpeningName('Italian Game: Giuoco Piano, Center Attack')).toEqual({ family: 'Italian Game', variation: 'Giuoco Piano, Center Attack' });
    expect(splitOpeningName('Ruy Lopez')).toEqual({ family: 'Ruy Lopez', variation: null });
  });
});

describe('deepOpeningAt', () => {
  const movesOf = (pgn: string) => parseGame(pgn).moves;
  const start = parseGame('1. e4').startFen;
  const deep = createOpeningBook([
    [after('1. e4'), 'B00', "King's Pawn Game"],
    [after('1. e4 c5'), 'B20', 'Sicilian Defense'],
    [after('1. e4 c5 2. Nf3')],
    [after('1. e4 c5 2. Nf3 d6')],
    [after('1. e4 c5 2. Nf3 d6 3. d4'), 'B53', 'Sicilian Defense: Open'],
    [after('1. e4 c5 2. Nf3 d6 3. d4 cxd4')],
  ]);
  test('adds the book moves after the latest name, chess.com style', () => {
    expect(deepOpeningAt(deep, start, movesOf('1. e4 c5 2. Nf3 d6'))).toEqual({ eco: 'B20', name: 'Sicilian Defense: 2.Nf3 d6', ply: 4 });
    expect(deepOpeningAt(deep, start, movesOf('1. e4 c5 2. Nf3 d6 3. d4 cxd4'))).toEqual({ eco: 'B53', name: 'Sicilian Defense: Open, 3...cxd4', ply: 6 });
  });
  test('stops at the last book position, and follows `upTo`', () => {
    const game = movesOf('1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6');
    expect(deepOpeningAt(deep, start, game)!.name).toBe('Sicilian Defense: Open, 3...cxd4');
    expect(deepOpeningAt(deep, start, game, 3)).toEqual({ eco: 'B20', name: 'Sicilian Defense: 2.Nf3', ply: 3 });
    expect(deepOpeningAt(deep, start, game, 2)).toEqual({ eco: 'B20', name: 'Sicilian Defense', ply: 2 });
    expect(deepOpeningAt(deep, start, [], 0)).toBeNull();
  });
  test('numbers moves from any position', () => {
    expect(numberedMoves(start, ['e4', 'c5', 'Nf3'])).toBe('1.e4 c5 2.Nf3');
    expect(numberedMoves(start, ['c5', 'Nf3'], 1)).toBe('1...c5 2.Nf3');
    expect(numberedMoves('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', ['c5', 'Nf3'])).toBe('1...c5 2.Nf3');
  });
});
