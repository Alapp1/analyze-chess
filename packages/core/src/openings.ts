// Opening names and book positions, from the Lichess chess-openings dataset (CC0):
// https://github.com/lichess-org/chess-openings
//
// Every position along a named line is "book"; the line's final position carries its name.
// Lookup is by position (FEN without move counters), so transpositions are recognized.

import { epdKey } from './fen.ts';

export interface Opening {
  /** ECO code ("B50"): the Encyclopaedia of Chess Openings classification. Not shown; searchable. */
  eco: string;
  name: string;
  /** How many moves into the game or line the name applies, when known. */
  ply?: number;
}

/** A named position `[epd, eco, name]`, or a book-only position `[epd]`. */
export type OpeningEntry = [epd: string, eco: string, name: string] | [epd: string];

export interface OpeningBook {
  isBook(fen: string): boolean;
  /** The opening named exactly at this position, if any. */
  opening(fen: string): Opening | null;
  readonly size: number;
}

export function createOpeningBook(entries: Iterable<OpeningEntry>): OpeningBook {
  const book = new Set<string>();
  const names = new Map<string, Opening>();
  for (const e of entries) {
    const key = epdKey(e[0]);
    book.add(key);
    if (e.length === 3 && !names.has(key)) names.set(key, { eco: e[1], name: e[2] });
  }
  return {
    isBook: (fen) => book.has(epdKey(fen)),
    opening: (fen) => names.get(epdKey(fen)) ?? null,
    size: book.size,
  };
}

/**
 * The opening of a game or line: the most specific (latest) named position among `fens`,
 * looking only at the first `upTo + 1` positions when given (to follow along move by move).
 */
export function openingAt(book: OpeningBook, fens: string[], upTo = fens.length - 1): Opening | null {
  for (let i = Math.min(upTo, fens.length - 1); i >= 0; i--) {
    const o = book.opening(fens[i]!);
    if (o) return o;
  }
  return null;
}

/**
 * A chess.com-style name for the position after `moves[0..upTo)`: the latest named position, plus
 * the moves played after it while they stay in book, e.g. "Sicilian Defense: Najdorf Variation, 6.Be3 e5".
 */
export function deepOpeningAt(book: OpeningBook, startFen: string, moves: { san: string; fenAfter: string }[], upTo = moves.length): Opening | null {
  const n = Math.min(upTo, moves.length);
  const fenAt = (i: number) => (i === 0 ? startFen : moves[i - 1]!.fenAfter);
  let named = -1;
  let opening: Opening | null = null;
  for (let i = n; i >= 0 && !opening; i--) {
    opening = book.opening(fenAt(i));
    if (opening) named = i;
  }
  if (!opening) return null;
  let lastBook = named;
  for (let i = n; i > named; i--) {
    if (book.isBook(fenAt(i))) {
      lastBook = i;
      break;
    }
  }
  if (lastBook === named) return { ...opening, ply: named };
  const suffix = numberedMoves(startFen, moves.slice(named, lastBook).map((m) => m.san), named);
  return { eco: opening.eco, name: `${opening.name}${opening.name.includes(':') ? ',' : ':'} ${suffix}`, ply: lastBook };
}

/** chess.com-style move text "6.Be3 e5 7.Nb3" for `sans`, the first being move number `offset` (0-based) after `startFen`. */
export function numberedMoves(startFen: string, sans: string[], offset = 0): string {
  const parts = startFen.split(' ');
  const blackFirst = parts[1] === 'b';
  const fullmove = Number(parts[5]) || 1;
  return sans
    .map((san, k) => {
      const ply = offset + k + (blackFirst ? 1 : 0); // 0 = White's move of `fullmove`
      const num = fullmove + Math.floor(ply / 2);
      const white = ply % 2 === 0;
      if (white) return `${num}.${san}`;
      return k === 0 ? `${num}...${san}` : san;
    })
    .join(' ');
}

/** "Italian Game: Giuoco Piano, Center Attack" → family "Italian Game", variation "Giuoco Piano, Center Attack". */
export function splitOpeningName(name: string): { family: string; variation: string | null } {
  const i = name.indexOf(':');
  return i < 0 ? { family: name, variation: null } : { family: name.slice(0, i).trim(), variation: name.slice(i + 1).trim() };
}
