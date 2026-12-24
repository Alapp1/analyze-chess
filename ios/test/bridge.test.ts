// The iPhone app's screens as the shared code describes them, without Swift.
import { describe, expect, test } from 'bun:test';
import type { GameSummary, GameView, Puzzle, PuzzleProfile, PuzzleService, ReviewEvent, ReviewService } from '../../packages/core/src/index.ts';
import { createOpeningBook, parseGame, playUci } from '../../packages/core/src/index.ts';
import { FakeEngine, MemoryCache } from '../../packages/core/test/helpers.ts';
import { BrowserReviewService } from '../../packages/web/src/website/review.ts';
import type { Accuracy, BrowserStorage } from '../../packages/web/src/website/storage.ts';
import { boardState } from '../bridge/board.ts';
import { PuzzleController, type PuzzleScreenState } from '../bridge/puzzle.ts';
import { ReviewController, type ReviewState } from '../bridge/review.ts';

class MemoryStorage extends MemoryCache implements BrowserStorage {
  accuracy = new Map<string, Accuracy>();
  getAccuracy = async (id: string) => this.accuracy.get(id) ?? null;
  putAccuracy = async (id: string, a: Accuracy) => void this.accuracy.set(id, a);
  getImported = async () => null;
  putImported = async () => {};
}

const PGN = '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0';
const player = (username: string, result: string) => ({ username, rating: 1200, result });
const summary = { id: 'g1', pgn: PGN, endTime: 0, white: player('Rival', 'win'), black: player('Me', 'checkmated') } as GameSummary;
const http = {
  peekGame: async (): Promise<GameView> => ({ summary, game: parseGame(PGN), analysis: null, partial: [], partialPositions: [], status: { state: 'none' } }),
  openingBook: async () => [],
  openingTheory: async () => ({ positions: 0, lines: [], moves: [] }),
} as unknown as ReviewService;

async function opened() {
  const service = new BrowserReviewService(http, new FakeEngine(), new MemoryStorage());
  const states: ReviewState[] = [];
  const done = new Promise<void>((resolve) => service.subscribe((e: ReviewEvent) => e.type === 'done' && resolve()));
  const review = new ReviewController(service, 'g1', 'me', (s) => states.push(s));
  await review.open();
  await done;
  return { review, states, now: () => states.at(-1)! };
}

describe('the review screen', () => {
  test('shows the game from the player’s side, with everything counted once it’s analyzed', async () => {
    const { now } = await opened();
    expect(now()).toMatchObject({ title: 'vs Rival', headline: 'Me lost to Rival', orientation: 'black', ply: 0, total: 7, progress: null, error: null });
    expect(now().players.map((p) => p.name)).toEqual(['Me', 'Rival']);
    expect(now().counts).toHaveLength(10);
    expect(now().counts.reduce((n, c) => n + c.mine + c.theirs, 0)).toBe(7);
    expect(now().moves.every((m) => m.label)).toBe(true);
  });

  test('steps through the moves and stops at both ends', async () => {
    const { review, now } = await opened();
    review.step(-1);
    expect(now().ply).toBe(0);
    review.step(1);
    expect(now().board.lastMove).toEqual(['e2', 'e4']);
    expect(now().comment).toContain('e4');
    review.go(99);
    expect(now()).toMatchObject({ ply: 7, evalText: '1-0', whiteWin: 100 });
    expect(now().board.check).toBe('e8');
    expect(now().board.dests).toEqual({});
  });

  test('a move of your own starts a line; the game’s own move only steps', async () => {
    const { review, now } = await opened();
    review.play('e2e4');
    expect(now()).toMatchObject({ ply: 1, exploring: false });
    review.play('c7c5');
    expect(now()).toMatchObject({ ply: 1, exploring: true, comment: 'Your line: 1... c5' });
    await Bun.sleep(5);
    expect(now().lines.length).toBeGreaterThan(0); // the engine looked at it
    review.step(-1);
    review.step(-1);
    expect(now()).toMatchObject({ ply: 1, exploring: false });
  });

  test('names the opening when the book is there', async () => {
    const { review, now } = await opened();
    const e4 = playUci(parseGame(PGN).startFen, 'e2e4').fenAfter.split(' ').slice(0, 4).join(' ');
    review.book = createOpeningBook([[e4, 'B00', 'King’s Pawn']]);
    review.go(1);
    expect(now().opening).toContain('King’s Pawn');
  });

  test('a closed screen hears nothing more', async () => {
    const { review, states } = await opened();
    review.close();
    const before = states.length;
    review.step(1);
    expect(states).toHaveLength(before);
  });
});

// Black plays h7h6, then White mates: Qxf7#.
const PUZZLE: Puzzle = {
  id: 'p1', fen: 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3', moves: ['h7h6', 'h5f7'],
  rating: 900, rd: 80, popularity: 90, plays: 100, themes: ['mateIn1', 'short'],
};

async function puzzles() {
  const recorded: boolean[] = [];
  let rating = 1500;
  const service = {
    profile: async () => ({ rating, attempts: 0, solved: 0, rushAttempts: 0, rushSolved: 0 }) as PuzzleProfile,
    themes: async () => ['fork', 'short'],
    nextPuzzle: async () => PUZZLE,
    recordAttempt: async ({ solved }: { solved: boolean }) => {
      recorded.push(solved);
      rating += solved ? 10 : -10;
      return { rating, attempts: 1, solved: 0, rushAttempts: 0, rushSolved: 0 } as PuzzleProfile;
    },
  } as unknown as PuzzleService;
  const states: PuzzleScreenState[] = [];
  const puzzle = new PuzzleController(service, (s) => states.push(s));
  await puzzle.open();
  await Bun.sleep(550); // the opponent's move
  return { puzzle, recorded, now: () => states.at(-1)! };
}

describe('the puzzle screen', () => {
  test('solving rates the puzzle once, and only then shows its motifs', async () => {
    const { puzzle, recorded, now } = await puzzles();
    expect(now()).toMatchObject({ feedback: 'your-move', orientation: 'white', motifs: [], puzzleRating: null, themes: [{ id: 'fork', name: 'Fork' }] });
    puzzle.play('h5f7');
    await Bun.sleep(1);
    expect(now()).toMatchObject({ feedback: 'solved', rating: 1510, delta: '+10', puzzleRating: 900 });
    expect(now().motifs).toContain('Mate in 1');
    puzzle.play('h5f7');
    puzzle.retry();
    await Bun.sleep(550);
    puzzle.play('h5f7');
    await Bun.sleep(1);
    expect(recorded).toEqual([true]);
  });

  test('a mistake shows the solution when asked; a hint counts as a miss', async () => {
    const [a, b] = await Promise.all([puzzles(), puzzles()]);
    a.puzzle.play('h5h6');
    expect(a.now()).toMatchObject({ feedback: 'wrong', canShowSolution: true });
    a.puzzle.showSolution();
    b.puzzle.showHint();
    expect(b.now().hintSquare).toBe('h5');
    b.puzzle.play('h5f7');
    await Bun.sleep(700);
    expect(a.now().board!.lastMove).toEqual(['h5', 'f7']);
    expect([a.recorded, b.recorded]).toEqual([[false], [false]]);
  });
});

test('the board marks the king in check, wherever it stands', () => {
  expect(boardState('4k3/8/8/8/8/8/4r3/4K3 w - - 0 1', 'e8e2', false)).toEqual({
    fen: '4k3/8/8/8/8/8/4r3/4K3 w - - 0 1', lastMove: ['e8', 'e2'], check: 'e1', dests: {},
  });
});
