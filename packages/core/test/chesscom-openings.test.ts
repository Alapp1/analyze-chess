import { describe, expect, test } from 'bun:test';
import { chessComOpeningPly, createChessComNamer } from '../src/chesscom-openings.ts';

const namer = createChessComNamer([
  'Caro-Kann Defense: Exchange Variation',
  "Queen's Gambit Declined",
  'Scandinavian Defense: Mieses-Kotrč Variation',
  'Alekhine Defense',
  'Four Knights Game: Italian Variation',
  'Réti Opening',
  'Ruy Lopez: Berlin Defense',
  'Modern Defense',
]);
const url = (slug: string) => `https://www.chess.com/openings/${slug}`;
const name = (slug: string) => namer(url(slug))?.name;

describe('createChessComNamer', () => {
  test('family, variation and the moves after it', () => {
    expect(name('Caro-Kann-Defense-Exchange-Variation-3...cxd5-4.Nf3')).toBe('Caro-Kann Defense: Exchange Variation, 3...cxd5 4.Nf3');
    expect(name('Caro-Kann-Defense')).toBe('Caro-Kann Defense');
    expect(name('Caro-Kann-Defense-2.Nc3-d5')).toBe('Caro-Kann Defense: 2.Nc3 d5');
  });
  test('restores hyphens, accents and apostrophes', () => {
    expect(name('Scandinavian-Defense-Mieses-Kotrc-Variation-3.Nc3')).toBe('Scandinavian Defense: Mieses-Kotrč Variation, 3.Nc3');
    expect(name('Queens-Gambit-Declined')).toBe("Queen's Gambit Declined");
    expect(name('Alekhines-Defense-Normal-Variation-3.d4')).toBe("Alekhine's Defense: Normal Variation, 3.d4");
    expect(name('Four-Knights-Game-Italian-Variation')).toBe('Four Knights Game: Italian Variation');
    expect(name('Reti-Opening-1...Nf6')).toBe('Réti Opening: 1...Nf6');
    expect(name('Ruy-Lopez-Opening-Berlin-Defense')).toBe('Ruy Lopez Opening: Berlin Defense');
  });
  test('castling, skipped moves and qualifiers', () => {
    expect(name('Caro-Kann-Defense-Exchange-Variation...5.c3-g6-6.Nf3-Bg7-7.O-O')).toBe('Caro-Kann Defense: Exchange Variation, … 5.c3 g6 6.Nf3 Bg7 7.O-O');
    expect(name('Four-Knights-Game-Italian-Variation-8.O-O-O-O')).toBe('Four Knights Game: Italian Variation, 8.O-O O-O');
    expect(name('Modern-Defense-with-1-e4-2.d4-Bg7')).toBe('Modern Defense with 1.e4: 2.d4 Bg7');
  });
  test('nothing for missing or undefined openings', () => {
    expect(namer(undefined)).toBeNull();
    expect(namer(url('Undefined'))).toBeNull();
  });
  test('the ply the name describes, checked against the game', () => {
    const named = namer(url('Caro-Kann-Defense-Exchange-Variation-3...cxd5-4.Nf3'), 'B13')!;
    expect(named.eco).toBe('B13');
    expect(chessComOpeningPly(named, ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5', 'Nf3', 'Nc6'])).toBe(7);
    expect(chessComOpeningPly(named, ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5', 'c4'])).toBeNull();
    expect(chessComOpeningPly(namer(url('Caro-Kann-Defense'))!, ['e4', 'c6'])).toBeNull();
  });
});
