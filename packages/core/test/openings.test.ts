import { describe, expect, test } from 'bun:test';
import { createOpeningBook, openingAt, splitOpeningName, type OpeningEntry } from '../src/openings.ts';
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
