import { epdKey } from './fen.ts';

/** Builds a book lookup from position keys (FEN without move counters). Full FENs are accepted too. */
export function createBook(positions: Iterable<string>): (fen: string) => boolean {
  const set = new Set<string>();
  for (const p of positions) set.add(epdKey(p));
  return (fen) => set.has(epdKey(fen));
}

export const NO_BOOK = (_fen: string): boolean => false;
