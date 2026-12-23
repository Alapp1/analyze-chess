import { describe, expect, test } from 'bun:test';
import { epdKey, INITIAL_FEN } from '../src/fen.ts';
import { playSan } from '../src/moves.ts';
import type { OpeningEntry } from '../src/openings.ts';
import { buildOpeningTree, createOpeningTheory, openingNamePath, searchOpeningLines, type OpeningLineData, type OpeningTheoryData } from '../src/theory.ts';

const after = (sans: string) => playSan(INITIAL_FEN, sans.split(' ')).at(-1)!.fenAfter;

describe('openingNamePath', () => {
  test('family, then comma-separated variations', () => {
    expect(openingNamePath('Sicilian Defense: Najdorf Variation, English Attack')).toEqual(['Sicilian Defense', 'Najdorf Variation', 'English Attack']);
    expect(openingNamePath('Italian Game')).toEqual(['Italian Game']);
  });
});

describe('createOpeningTheory', () => {
  // Book: [0] after 1.e4 (named), [1] after 1.e4 e5 (unnamed), [2] after 1.e4 c5 (named).
  const entries: OpeningEntry[] = [[epdKey(after('e4')), 'B00', "King's Pawn Game"], [epdKey(after('e4 e5'))], [epdKey(after('e4 c5')), 'B20', 'Sicilian Defense']];
  const lines: OpeningLineData[] = [
    ['B00', "King's Pawn Game", 'e4'],
    ['C20', "King's Pawn Game: Open Game, Long Name", 'e4 e5'],
    ['C20', 'Open Game', 'e4 e5'],
    ['B20', 'Sicilian Defense', 'e4 c5'],
  ];
  const data: OpeningTheoryData = {
    positions: 3,
    lines,
    edges: [
      [-1, 0, 'e2e4', 'e4', 4, 0],
      [0, 1, 'e7e5', 'e5', 2, 2],
      [0, 2, 'c7c5', 'c5', 1, 3],
    ],
  };
  const theory = createOpeningTheory(entries, data);

  test('next moves from the start and from a book position, most-used first', () => {
    expect(theory.next(INITIAL_FEN).map((m) => m.san)).toEqual(['e4']);
    expect(theory.next(after('e4')).map((m) => [m.san, m.lines])).toEqual([
      ['e5', 2],
      ['c5', 1],
    ]);
  });

  test('a move is named after where it lands if that has a name, else after its label line', () => {
    const [e5, c5] = theory.next(after('e4'));
    expect(e5!.name).toBe('Open Game'); // unnamed position: label line
    expect(c5!.name).toBe('Sicilian Defense'); // named position
  });

  test('transpositions: lookup is by position, ignoring move counters', () => {
    const fen = after('e4').replace(/ 0 1$/, ' 5 9');
    expect(theory.next(fen).length).toBe(2);
  });

  test('out of book, or files out of sync, gives no moves', () => {
    expect(theory.next(after('a4'))).toEqual([]);
    expect(createOpeningTheory(entries, { ...data, positions: 99 }).next(INITIAL_FEN)).toEqual([]);
  });
});

describe('buildOpeningTree', () => {
  const lines: OpeningLineData[] = [
    ['B90', 'Sicilian Defense: Najdorf Variation', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6'],
    ['B90', 'Sicilian Defense: Najdorf Variation, English Attack', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3'],
    ['B90', 'Sicilian Defense: Najdorf Variation, English Attack', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5'],
    ['B20', 'Sicilian Defense', 'e4 c5'],
    ['C50', 'Italian Game', 'e4 e5 Nf3 Nc6 Bc4'],
  ];
  const tree = buildOpeningTree(lines);

  test('families with nested variations, biggest first, and counts', () => {
    expect(tree.map((n) => [n.label, n.total])).toEqual([
      ['Sicilian Defense', 4],
      ['Italian Game', 1],
    ]);
    const najdorf = tree[0]!.children[0]!;
    expect(najdorf.name).toBe('Sicilian Defense: Najdorf Variation');
    expect(najdorf.lines).toEqual([0]);
    const english = najdorf.children[0]!;
    expect(english.name).toBe('Sicilian Defense: Najdorf Variation, English Attack');
    expect(english.lines).toEqual([1, 2]); // two move orders, shortest first
    expect(tree[0]!.lines).toEqual([3]);
  });
});

describe('searchOpeningLines', () => {
  const lines: OpeningLineData[] = [
    ['D85', 'Grünfeld Defense: Exchange Variation', 'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5'],
    ['E61', "King's Indian Defense", 'd4 Nf6 c4 g6 Nc3 Bg7'],
    ['B90', 'Sicilian Defense: Najdorf Variation, English Attack', 'e4 c5'],
  ];
  test('all words, accents and apostrophes ignored, ECO codes too', () => {
    expect(searchOpeningLines(lines, 'grunfeld exchange')).toEqual([0]);
    expect(searchOpeningLines(lines, 'kings indian')).toEqual([1]);
    expect(searchOpeningLines(lines, 'najdorf english')).toEqual([2]);
    expect(searchOpeningLines(lines, 'b90')).toEqual([2]);
    expect(searchOpeningLines(lines, '   ')).toEqual([]);
  });
  test('words must start a word of the name', () => {
    expect(searchOpeningLines(lines, 'dorf')).toEqual([]);
    expect(searchOpeningLines(lines, 'naj eng')).toEqual([2]);
  });
});

describe('searchOpeningLines ranking and forms', () => {
  const lines: OpeningLineData[] = [
    ['B20', 'Sicilian Defense: Hyperaccelerated Dragon', 'e4 c5 Nf3 g6'],
    ['B70', 'Sicilian Defense: Dragon Variation', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6'],
    ['B10', 'Caro-Kann Defense', 'e4 c6'],
    ['B10', 'Caro-Kann Defense', 'c4 c6 e4'],
    ['D30', "Queen's Gambit Declined", 'd4 d5 c4 e6'],
    ['B20', 'Sicilian Defense', 'e4 c5'],
    ['C60', 'Ruy Lopez', 'e4 e5 Nf3 Nc6 Bb5'],
    ['C25', 'Vienna Game: Fyfe Gambit', 'e4 e5 Nc3 Nc6 d4'],
    ['C29', 'Vienna Game: Vienna Gambit', 'e4 e5 Nc3 Nf6 f4'],
  ];
  const names = (q: string) => searchOpeningLines(lines, q).map((i) => lines[i]![1]);
  test('a part that starts with the word comes first, then general names', () => {
    expect(names('dragon')).toEqual(['Sicilian Defense: Dragon Variation', 'Sicilian Defense: Hyperaccelerated Dragon']);
    expect(names('sicilian')[0]).toBe('Sicilian Defense');
    expect(names('vienna gambit')[0]).toBe('Vienna Game: Vienna Gambit');
  });
  test('hyphens, British spelling, short names and nicknames', () => {
    expect(names('caro kann')).toEqual(['Caro-Kann Defense']); // one row per name
    expect(names('carokann')).toEqual(['Caro-Kann Defense']);
    expect(names('caro-kann defence')).toEqual(['Caro-Kann Defense']);
    expect(names('QGD')).toEqual(["Queen's Gambit Declined"]);
    expect(names('spanish')).toEqual(['Ruy Lopez']);
  });
  test('small typos when nothing matches exactly', () => {
    expect(names('sicillian')[0]).toBe('Sicilian Defense');
    expect(names('carro')).toEqual(['Caro-Kann Defense']);
  });
  test('moves find the lines that start with them', () => {
    expect(names('e4 c5')).toEqual(['Sicilian Defense', 'Sicilian Defense: Hyperaccelerated Dragon', 'Sicilian Defense: Dragon Variation']); // shorter lines first
    expect(names('1.e4 c6')).toEqual(['Caro-Kann Defense']);
    expect(names('1. d4 d5 2. c4')).toEqual(["Queen's Gambit Declined"]);
  });
});
