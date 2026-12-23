import {
  profileFromAttempts,
  type Puzzle,
  type PuzzleAttempt,
  type PuzzleProfile,
  type PuzzleQuery,
  type PuzzleService,
  type RushMode,
  type RushRun,
} from '@app/core';
import type { PersonalStore } from './db.ts';
import type { PuzzleDb } from './puzzles.ts';
import { BadRequestError, NotFoundError } from './service.ts';

const RUSH_MODES: RushMode[] = ['3min', '5min', 'survival'];
const UUID = /^[0-9a-f-]{8,64}$/i;

export class PuzzlesNotImportedError extends Error {
  constructor() {
    super('The puzzle database is not imported yet. Run `bun run import-puzzles`.');
  }
}

export class LocalPuzzleService implements PuzzleService {
  constructor(
    private puzzles: PuzzleDb | null,
    private store: PersonalStore,
    private now: () => number = Date.now,
  ) {}

  private db(): PuzzleDb {
    if (!this.puzzles) throw new PuzzlesNotImportedError();
    return this.puzzles;
  }

  async puzzleStatus(): Promise<{ count: number }> {
    return { count: this.puzzles?.count() ?? 0 };
  }

  async themes(): Promise<string[]> {
    return this.puzzles?.themes() ?? [];
  }

  async nextPuzzle(q: PuzzleQuery): Promise<Puzzle> {
    if (!Number.isFinite(q.rating)) throw new BadRequestError('rating must be a number');
    // Normal mode never repeats a puzzle; rush only avoids the ones in this run.
    const exclude = q.mode === 'normal' ? this.store.attemptedPuzzleIds() : new Set<string>();
    for (const id of q.exclude ?? []) exclude.add(id);
    const p = this.db().pick(q.rating, { theme: q.theme || undefined, exclude });
    if (!p) throw new NotFoundError(q.theme ? `no unsolved puzzles left with theme "${q.theme}"` : 'no puzzles left');
    return p;
  }

  async getPuzzle(id: string): Promise<Puzzle> {
    const p = this.db().get(id);
    if (!p) throw new NotFoundError(`unknown puzzle ${id}`);
    return p;
  }

  async profile(): Promise<PuzzleProfile> {
    return profileFromAttempts(this.store.attempts());
  }

  async recordAttempt(a: { id?: string; puzzleId: string; mode: PuzzleAttempt['mode']; solved: boolean }): Promise<PuzzleProfile> {
    if (typeof a.puzzleId !== 'string') throw new BadRequestError('puzzleId is required');
    if (a.mode !== 'normal' && a.mode !== 'rush') throw new BadRequestError('mode must be normal or rush');
    if (a.id !== undefined && !UUID.test(a.id)) throw new BadRequestError('invalid attempt id');
    const puzzle = await this.getPuzzle(a.puzzleId);
    this.store.addAttempt({
      id: a.id ?? crypto.randomUUID(),
      puzzleId: puzzle.id,
      mode: a.mode,
      solved: !!a.solved,
      puzzleRating: puzzle.rating,
      puzzleRd: puzzle.rd,
      createdAt: this.now(),
    });
    return this.profile();
  }

  async saveRushRun(run: { id?: string; mode: RushMode; score: number; missed: string[] }): Promise<{ best: number; isBest: boolean }> {
    if (!RUSH_MODES.includes(run.mode)) throw new BadRequestError('invalid rush mode');
    if (!Number.isInteger(run.score) || run.score < 0) throw new BadRequestError('invalid score');
    if (run.id !== undefined && !UUID.test(run.id)) throw new BadRequestError('invalid run id');
    const previousBest = this.store.bestRushScore(run.mode);
    const saved: RushRun = {
      id: run.id ?? crypto.randomUUID(),
      mode: run.mode,
      score: run.score,
      missed: Array.isArray(run.missed) ? run.missed.filter((m) => typeof m === 'string').slice(0, 100) : [],
      createdAt: this.now(),
    };
    this.store.addRushRun(saved);
    return { best: Math.max(previousBest, run.score), isBest: run.score > previousBest };
  }

  async rushStats(): Promise<{ best: Record<RushMode, number>; recent: RushRun[] }> {
    const best = Object.fromEntries(RUSH_MODES.map((m) => [m, this.store.bestRushScore(m)])) as Record<RushMode, number>;
    return { best, recent: this.store.rushRuns() };
  }
}
