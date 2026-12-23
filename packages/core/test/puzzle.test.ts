import { describe, expect, test } from 'bun:test';
import { DEFAULT_GLICKO, glicko2Update } from '../src/glicko2.ts';
import {
  playPuzzleMove,
  profileFromAttempts,
  PUZZLE_START,
  puzzleFen,
  rateAttempt,
  remainingSolution,
  startPuzzle,
  type Puzzle,
  type PuzzleAttempt,
} from '../src/puzzle.ts';
import { RUSH_STRIKES, rushAnswer, rushQuit, rushResume, rushTargetRating, rushTick, rushTimeLeft, startRush } from '../src/rush.ts';

const puzzle = (fen: string, moves: string[], rating = 1500): Puzzle => ({ id: 'p', fen, moves, rating, rd: 80, popularity: 90, plays: 1000, themes: [] });

// Black blunders Nf6??, White mates with Qxf7#.
const MATE_IN_1 = puzzle('r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3', ['g8f6', 'h5f7']);
// After ...Kh8, both Ra8# and Qd8# mate; the listed solution is Ra8#.
const TWO_MATES = puzzle('6k1/5ppp/8/8/8/7P/8/R2Q2K1 b - - 0 1', ['g8h8', 'a1a8']);
// After ...a6: Re8+ Rxe8 Rxe8#.
const MATE_IN_2 = puzzle('r5k1/p4ppp/8/8/8/8/4RPPP/4R1K1 b - - 0 1', ['a7a6', 'e2e8', 'a8e8', 'e1e8']);
// Solution is castling, listed as standard UCI.
const CASTLE = puzzle('r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R b KQkq - 0 1', ['a7a6', 'e1g1']);

describe('puzzle session', () => {
  test("starting plays the opponent's move and the player is the side to move", () => {
    const s = startPuzzle(MATE_IN_1);
    expect(s.player).toBe('white');
    expect(s.played.map((m) => m.san)).toEqual(['Nf6']);
    expect(puzzleFen(s)).toBe(s.played[0]!.fenAfter);
    expect(s.status).toBe('playing');
  });

  test('the right move solves it', () => {
    const r = playPuzzleMove(startPuzzle(MATE_IN_1), 'h5f7');
    expect(r.result).toBe('solved');
    expect(r.state.status).toBe('solved');
  });

  test('a wrong move fails it, and the solution can be shown from before the mistake', () => {
    const r = playPuzzleMove(startPuzzle(MATE_IN_1), 'h5h7');
    expect(r.result).toBe('wrong');
    expect(r.state.status).toBe('failed');
    expect(remainingSolution(r.state).map((m) => m.san)).toEqual(['Qxf7#']);
  });

  test('any checkmate is accepted, not only the listed one', () => {
    expect(playPuzzleMove(startPuzzle(TWO_MATES), 'd1d8').result).toBe('solved');
    expect(playPuzzleMove(startPuzzle(TWO_MATES), 'a1a8').result).toBe('solved');
  });

  test('multi-move puzzles: correct move, automatic reply, then the finish', () => {
    let r = playPuzzleMove(startPuzzle(MATE_IN_2), 'e2e8');
    expect(r.result).toBe('correct');
    expect(r.reply?.san).toBe('Rxe8');
    expect(remainingSolution(r.state).map((m) => m.san)).toEqual(['Rxe8#']);
    r = playPuzzleMove(r.state, 'e1e8');
    expect(r.result).toBe('solved');
  });

  test('castling matches in either notation', () => {
    expect(playPuzzleMove(startPuzzle(CASTLE), 'e1h1').result).toBe('solved');
    expect(playPuzzleMove(startPuzzle(CASTLE), 'e1g1').result).toBe('solved');
  });

  test('illegal moves throw; moves after the end throw', () => {
    expect(() => playPuzzleMove(startPuzzle(MATE_IN_1), 'h5f8')).toThrow();
    const solved = playPuzzleMove(startPuzzle(MATE_IN_1), 'h5f7').state;
    expect(() => playPuzzleMove(solved, 'e1e2')).toThrow(/over/);
  });
});

describe('glicko2Update', () => {
  test("matches the worked example in Glickman's paper", () => {
    const r = glicko2Update({ rating: 1500, rd: 200, vol: 0.06 }, [
      { rating: 1400, rd: 30, score: 1 },
      { rating: 1550, rd: 100, score: 0 },
      { rating: 1700, rd: 300, score: 0 },
    ]);
    expect(r.rating).toBeCloseTo(1464.06, 1);
    expect(r.rd).toBeCloseTo(151.52, 1);
    expect(r.vol).toBeCloseTo(0.05999, 4);
  });

  test('no games: only RD grows', () => {
    const r = glicko2Update({ rating: 1500, rd: 50, vol: 0.06 }, []);
    expect(r.rating).toBe(1500);
    expect(r.rd).toBeGreaterThan(50);
  });
});

describe('puzzle rating', () => {
  const attempt = (i: number, solved: boolean, mode: 'normal' | 'rush' = 'normal', puzzleRating = 1500): PuzzleAttempt => ({
    id: `a${String(i).padStart(3, '0')}`,
    puzzleId: `p${i}`,
    mode,
    solved,
    puzzleRating,
    puzzleRd: 80,
    createdAt: 1000 + i,
  });

  test('solving raises the rating, failing lowers it, and RD shrinks', () => {
    const up = rateAttempt(DEFAULT_GLICKO, { solved: true, puzzleRating: 1500, puzzleRd: 80 });
    const down = rateAttempt(DEFAULT_GLICKO, { solved: false, puzzleRating: 1500, puzzleRd: 80 });
    expect(up.rating).toBeGreaterThan(1500);
    expect(down.rating).toBeLessThan(1500);
    expect(up.rd).toBeLessThan(350);
  });

  test('the profile is recomputed from the attempt log; rush attempts are unrated', () => {
    const log = [attempt(1, true), attempt(2, false, 'rush'), attempt(3, true, 'normal', 1700), attempt(4, false)];
    let g = PUZZLE_START;
    for (const a of [log[0]!, log[2]!, log[3]!]) g = rateAttempt(g, a);
    const p = profileFromAttempts(log);
    expect(p.rating).toBeCloseTo(g.rating, 9);
    expect(p).toMatchObject({ attempts: 3, solved: 2, rushAttempts: 1, rushSolved: 0 });
  });

  test('log order does not matter: attempts are replayed by time (merge-safe)', () => {
    const log = [attempt(1, true), attempt(2, false), attempt(3, true)];
    expect(profileFromAttempts([log[2]!, log[0]!, log[1]!])).toEqual(profileFromAttempts(log));
  });

  test('RD never drops below the floor', () => {
    const many = Array.from({ length: 300 }, (_, i) => attempt(i, i % 2 === 0));
    expect(profileFromAttempts(many).rd).toBeGreaterThanOrEqual(45);
  });

  test('a new player starts at 1500', () => {
    expect(profileFromAttempts([])).toMatchObject({ rating: 1500, rd: 150, attempts: 0, solved: 0, rushAttempts: 0, rushSolved: 0 });
  });

  test('early results move the rating by tens of points, not hundreds', () => {
    const miss = profileFromAttempts([attempt(1, false, 'normal', 1450)]);
    expect(1500 - miss.rating).toBeGreaterThan(30);
    expect(1500 - miss.rating).toBeLessThan(80);
    const ten = Array.from({ length: 10 }, (_, i) => attempt(i, true, 'normal', 1500));
    const before = profileFromAttempts(ten);
    const after = profileFromAttempts([...ten, attempt(10, true, 'normal', 1600)]);
    expect(after.rating - before.rating).toBeLessThan(30);
  });
});

describe('rush', () => {
  test('a timed run ends when the clock runs out; late answers do not count', () => {
    let s = startRush('3min', 0);
    expect(rushTimeLeft(s, 60_000)).toBe(120_000);
    s = rushAnswer(s, 'a', true, 1000);
    expect(s.score).toBe(1);
    expect(rushTick(s, 179_999).over).toBe(false);
    const late = rushAnswer(s, 'b', true, 180_000);
    expect(late).toMatchObject({ over: true, endReason: 'time', score: 1 });
  });

  test('three strikes end the run; missed puzzles are kept for review', () => {
    let s = startRush('5min', 0);
    s = rushAnswer(s, 'a', false, 1);
    s = rushAnswer(s, 'b', true, 2);
    s = rushAnswer(s, 'c', false, 3);
    expect(s.over).toBe(false);
    s = rushAnswer(s, 'd', false, 4);
    expect(s).toMatchObject({ over: true, endReason: 'strikes', strikes: RUSH_STRIKES, score: 1, missed: ['a', 'c', 'd'], solved: ['b'] });
    expect(rushAnswer(s, 'e', true, 5)).toBe(s);
  });

  test('survival has no clock', () => {
    const s = startRush('survival', 0);
    expect(rushTimeLeft(s, 10_000_000)).toBeNull();
    expect(rushTick(s, 10_000_000).over).toBe(false);
  });

  test('time away from a run does not count', () => {
    const s = startRush('3min', 1000);
    const back = rushResume(s, 61_000, 5_000_000); // left with 2 minutes to go
    expect(rushTimeLeft(back, 5_000_000)).toBe(120_000);
    expect(rushTimeLeft(rushResume(s, 61_000, 50_000), 50_000)).toBe(120_000); // on a device whose clock is behind
  });

  test('quitting ends the run', () => {
    expect(rushQuit(startRush('survival', 0))).toMatchObject({ over: true, endReason: 'quit' });
  });

  test('difficulty starts easy and keeps climbing, capped at 3000', () => {
    const ratings = Array.from({ length: 80 }, (_, index) => rushTargetRating({ index }));
    expect(ratings[0]).toBe(600);
    for (let i = 1; i < ratings.length; i++) expect(ratings[i]!).toBeGreaterThanOrEqual(ratings[i - 1]!);
    expect(ratings[10]).toBe(1200);
    expect(rushTargetRating({ index: 1000 })).toBe(3000);
  });
});
