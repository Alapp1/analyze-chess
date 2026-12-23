import { describe, expect, test } from 'bun:test';
import { INITIAL_FEN, playSan, POPULAR_OPENINGS } from '@app/core';
import { loadOpenings } from '../src/book.ts';

const { book } = await loadOpenings();
// The book's spelling uses straight apostrophes and full names ("Sicilian Defense: Najdorf Variation").
const key = (s: string) => s.replace(/’/g, "'").replace(/^Sicilian:/, 'Sicilian Defense:').toLowerCase();

describe('popular openings', () => {
  for (const group of POPULAR_OPENINGS)
    for (const o of group.openings)
      test(`${o.name}: legal, and the book names it`, () => {
        const line = playSan(INITIAL_FEN, o.moves.split(' '));
        const opening = line.map((m) => book.opening(m.fenAfter)).filter((o) => o !== null).at(-1);
        expect(opening).toBeDefined();
        const name = key(opening!.name);
        expect(name.includes(key(o.name).split(':')[0]!) && name.includes((key(o.name).split(':')[1] ?? '').trim())).toBe(true);
      });

  test('playSan rejects illegal moves', () => {
    expect(() => playSan(INITIAL_FEN, ['e4', 'e4'])).toThrow();
  });
});
