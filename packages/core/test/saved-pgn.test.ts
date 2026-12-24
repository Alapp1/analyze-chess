import { describe, expect, test } from 'bun:test';
import { parsePgn } from 'chessops/pgn';
import { parseGame } from '../src/pgn.ts';
import { pgnFileName, savedItemsToPgn, savedToPgn } from '../src/saved-pgn.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const BLACK_TO_MOVE = 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R b KQkq - 3 12';
const item = { startFen: START, moves: [] as string[], name: '', note: '', createdAt: Date.UTC(2026, 11, 23) };

describe('savedToPgn', () => {
  test('a line from the starting position', () => {
    expect(savedToPgn({ ...item, name: 'Ruy Lopez', note: 'Aim for d4.', moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5'] })).toBe(
      `[Event "Ruy Lopez"]\n[Site "Postblunder"]\n[Date "2026.12.23"]\n[Round "?"]\n[White "?"]\n[Black "?"]\n[Result "*"]\n\n{ Aim for d4. } 1. e4 e5 2. Nf3 Nc6 3. Bb5 *\n`,
    );
  });

  test('other positions carry their FEN, and Black can move first', () => {
    const pgn = savedToPgn({ ...item, startFen: BLACK_TO_MOVE, moves: ['e8g8', 'e1c1'] });
    expect(pgn).toContain('12... O-O 13. O-O-O *');
    expect(parseGame(pgn)).toMatchObject({ startFen: BLACK_TO_MOVE, moves: [{ uci: 'e8g8' }, { uci: 'e1c1' }] });
  });

  test('a position without moves', () => {
    const pgn = savedToPgn({ ...item, startFen: BLACK_TO_MOVE });
    expect(pgn).toContain(`[SetUp "1"]\n[FEN "${BLACK_TO_MOVE}"]\n\n*\n`);
    expect(pgn).toContain('[Event "Untitled"]');
  });

  test('text can not break out of its tag or comment, and lines stay short', () => {
    const name = 'My "best" \\ line';
    const note = `odd } 1. a4 { note ${'long '.repeat(60)}`;
    const pgn = savedToPgn({ ...item, name, note, moves: ['e2e4'], source: { gameId: 'g', ply: 3, title: 'vs someone' } });
    const parsed = parseGame(pgn);
    expect(parsed.headers.Event).toBe(name);
    expect(parsed.moves.map((m) => m.san)).toEqual(['e4']);
    expect(pgn).toContain('From vs someone }');
    expect(Math.max(...pgn.split('\n').map((l) => l.length))).toBeLessThanOrEqual(80);
  });

  test('several items make one file', () => {
    const pgn = savedItemsToPgn([{ ...item, name: 'One', moves: ['e2e4'] }, { ...item, name: 'Two' }, { ...item, name: 'Three', moves: ['d2d4'] }]);
    expect(parsePgn(pgn).map((g) => g.headers.get('Event'))).toEqual(['One', 'Two', 'Three']);
  });
});

test('pgnFileName', () => {
  expect(pgnFileName('Ruy López: Berlin, 4. d3')).toBe('ruy-lopez-berlin-4-d3.pgn');
  expect(pgnFileName('♞')).toBe('position.pgn');
});
