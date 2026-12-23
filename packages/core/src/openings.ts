// Opening names and book positions, from the Lichess chess-openings dataset (CC0):
// https://github.com/lichess-org/chess-openings
//
// Every position along a named line is "book"; the line's final position carries its name.
// Lookup is by position (FEN without move counters), so transpositions are recognized.

import { epdKey } from './fen.ts';

export interface Opening {
  eco: string;
  name: string;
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

/** "Italian Game: Giuoco Piano, Center Attack" → family "Italian Game", variation "Giuoco Piano, Center Attack". */
export function splitOpeningName(name: string): { family: string; variation: string | null } {
  const i = name.indexOf(':');
  return i < 0 ? { family: name, variation: null } : { family: name.slice(0, i).trim(), variation: name.slice(i + 1).trim() };
}
