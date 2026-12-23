import { describe, expect, test } from 'bun:test';
import { filterGames, type GameSummary } from '../src/games.ts';
import { isPromotion, legalDests, playLine, playUci, pvToSan } from '../src/moves.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('playUci / playLine', () => {
  test('returns SAN, standard UCI and the new FEN', () => {
    expect(playUci(START, 'g1f3')).toEqual({
      uci: 'g1f3',
      san: 'Nf3',
      fenBefore: START,
      fenAfter: 'rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b KQkq - 1 1',
    });
  });
  test('normalizes castling to standard UCI', () => {
    expect(playUci('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1h1').uci).toBe('e1g1');
  });
  test('rejects illegal moves', () => {
    expect(() => playUci(START, 'e2e5')).toThrow();
  });
  test('plays a line in order', () => {
    expect(playLine(START, ['e2e4', 'e7e5', 'g1f3']).map((m) => m.san)).toEqual(['e4', 'e5', 'Nf3']);
  });
});

describe('pvToSan', () => {
  test('converts an engine line to SAN', () => {
    expect(pvToSan(START, ['e2e4', 'e7e5', 'g1f3', 'b8c6'])).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
  });
  test('stops at max moves', () => {
    expect(pvToSan(START, ['e2e4', 'e7e5', 'g1f3'], 2)).toEqual(['e4', 'e5']);
  });
  test('stops at the first illegal move instead of throwing', () => {
    expect(pvToSan(START, ['e2e4', 'e2e4', 'g1f3'])).toEqual(['e4']);
  });
});

describe('legalDests', () => {
  test('lists destinations per square in chessground shape', () => {
    const d = legalDests(START);
    expect(d.get('g1')!.sort()).toEqual(['f3', 'h3']);
    expect(d.get('e2')!.sort()).toEqual(['e3', 'e4']);
    expect(d.has('e1')).toBe(false);
  });
});

describe('isPromotion', () => {
  test('detects pawn moves to the last rank', () => {
    const fen = '8/4P3/8/8/8/8/8/k6K w - - 0 1';
    expect(isPromotion(fen, 'e7', 'e8')).toBe(true);
    expect(isPromotion(fen, 'h1', 'h2')).toBe(false);
  });
});

describe('filterGames', () => {
  const g = (id: string, timeClass: string, white: string, black: string, wr: string, br: string) => ({
    summary: {
      id,
      timeClass,
      white: { username: white, rating: 0, result: wr },
      black: { username: black, rating: 0, result: br },
    } as GameSummary,
  });
  const games = [
    g('1', 'blitz', 'Me', 'x', 'win', 'resigned'),
    g('2', 'rapid', 'x', 'Me', 'win', 'checkmated'),
    g('3', 'rapid', 'Me', 'x', 'agreed', 'agreed'),
    g('4', 'daily', 'x', 'me', 'timeout', 'win'),
  ];
  const ids = (xs: { summary: GameSummary }[]) => xs.map((x) => x.summary.id);

  test('no filter keeps everything', () => expect(ids(filterGames(games, 'Me', {}))).toEqual(['1', '2', '3', '4']));
  test('by time class', () => expect(ids(filterGames(games, 'Me', { timeClasses: ['rapid', 'daily'] }))).toEqual(['2', '3', '4']));
  test('by color (username is case-insensitive)', () => expect(ids(filterGames(games, 'ME', { color: 'black' }))).toEqual(['2', '4']));
  test('by outcome from my side', () => {
    expect(ids(filterGames(games, 'Me', { outcome: 'win' }))).toEqual(['1', '4']);
    expect(ids(filterGames(games, 'Me', { outcome: 'loss' }))).toEqual(['2']);
    expect(ids(filterGames(games, 'Me', { outcome: 'draw' }))).toEqual(['3']);
  });
  test('filters combine', () => expect(ids(filterGames(games, 'Me', { timeClasses: ['rapid'], outcome: 'loss' }))).toEqual(['2']));
});
