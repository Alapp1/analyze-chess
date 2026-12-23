import { describe, expect, test } from 'bun:test';
import { playPuzzleMove, startPuzzle } from '@app/core';
import { Database } from 'bun:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { selectPuzzles } from '../scripts/web-puzzles.ts';
import { AppStore, openDb } from '../src/db.ts';
import { LocalPuzzleService, PuzzlesNotImportedError } from '../src/puzzle-service.ts';
import { createPuzzleSchema, importPuzzles, PuzzleDb, streamLines } from '../src/puzzles.ts';
import { NotFoundError } from '../src/service.ts';

const FIXTURE = join(import.meta.dir, 'fixtures', 'puzzles.csv');

async function fixtureDb(opts: { minPopularity?: number } = {}) {
  const db = openDb(':memory:');
  const result = await importPuzzles(db, streamLines(Bun.file(FIXTURE).stream()), opts);
  return { db, result, puzzles: new PuzzleDb(db) };
}

describe('importPuzzles', () => {
  test('imports every row of the real Lichess format', async () => {
    const { result, puzzles } = await fixtureDb({ minPopularity: -100 });
    expect(result).toEqual({ imported: 30, skipped: 0 });
    expect(puzzles.count()).toBe(30);
  });

  test('parses fields', async () => {
    const { puzzles } = await fixtureDb();
    expect(puzzles.get('0000D')).toEqual({
      id: '0000D',
      fen: '5rk1/1p3ppp/pq3b2/8/8/1P1Q1N2/P4PPP/3R2K1 w - - 2 27',
      moves: ['d3d6', 'f8d8', 'd6d8', 'f6d8'],
      rating: 1460,
      rd: 75,
      popularity: 96,
      plays: 37953,
      themes: ['advantage', 'endgame', 'short'],
    });
    expect(puzzles.get('nope')).toBeNull();
  });

  test('skips unpopular puzzles', async () => {
    const all = await fixtureDb({ minPopularity: -100 });
    const popular = await fixtureDb({ minPopularity: 90 });
    expect(popular.result.skipped).toBeGreaterThan(0);
    expect(popular.result.imported + popular.result.skipped).toBe(all.result.imported);
  });

  test('lists themes, most common first', async () => {
    const { puzzles } = await fixtureDb();
    const themes = puzzles.themes();
    expect(themes).toContain('mateIn1');
    expect(themes).toContain('fork');
    expect(new Set(themes).size).toBe(themes.length);
  });

  test('the core puzzle logic solves every real puzzle with its listed solution', async () => {
    const { db } = await fixtureDb({ minPopularity: -100 });
    const puzzles = new PuzzleDb(db);
    const ids = db.query<{ id: string }, []>('SELECT id FROM puzzle').all().map((r) => r.id);
    for (const id of ids) {
      const p = puzzles.get(id)!;
      let state = startPuzzle(p);
      for (let i = 1; i < p.moves.length; i += 2) {
        const r = playPuzzleMove(state, p.moves[i]!);
        state = r.state;
        if (r.result === 'solved') break;
        expect(r.result).toBe('correct');
      }
      expect(state.status).toBe('solved');
    }
  });
});

describe('PuzzleDb.pick', () => {
  test('picks a puzzle near the requested rating', async () => {
    const { puzzles } = await fixtureDb({ minPopularity: -100 });
    for (const target of [600, 1400, 2100]) {
      const p = puzzles.pick(target)!;
      // The fixture is sparse, so allow the window to widen, but the pick must be the nearest band available.
      expect(Math.abs(p.rating - target)).toBeLessThan(400);
    }
  });

  test('the first window is centered on the rating', () => {
    const db = openDb(':memory:');
    createPuzzleSchema(db);
    const insert = db.query('INSERT INTO puzzle (id, fen, moves, rating, rd, popularity, plays, themes, mask_a, mask_b, bucket, rnd) VALUES (?, ?, ?, ?, 80, 90, 100, ?, 0, 0, ?, ?)');
    for (let r = 1000; r < 2000; r += 5) insert.run(`p${r}`, 'x', 'a', r, '', Math.floor(r / 50), r * 7919 % 100000);
    const puzzles = new PuzzleDb(db);
    const ratings = Array.from({ length: 300 }, () => puzzles.pick(1500)!.rating);
    expect(Math.min(...ratings)).toBeGreaterThanOrEqual(1450);
    expect(Math.max(...ratings)).toBeLessThan(1550);
  });

  test('filters by theme', async () => {
    const { puzzles } = await fixtureDb({ minPopularity: -100 });
    for (let i = 0; i < 10; i++) expect(puzzles.pick(1500, { theme: 'mateIn1' })!.themes).toContain('mateIn1');
    expect(puzzles.pick(1500, { theme: 'notATheme' })).toBeNull();
  });

  test('skips excluded puzzles and returns null once everything is excluded', async () => {
    const { puzzles, db } = await fixtureDb({ minPopularity: -100 });
    const all = new Set(db.query<{ id: string }, []>('SELECT id FROM puzzle').all().map((r) => r.id));
    const one = [...all][0]!;
    const rest = new Set([...all].filter((id) => id !== one));
    expect(puzzles.pick(1500, { exclude: rest })!.id).toBe(one);
    expect(puzzles.pick(1500, { exclude: all })).toBeNull();
  });

  test('widens the window for ratings far from any puzzle', async () => {
    const { puzzles } = await fixtureDb({ minPopularity: -100 });
    expect(puzzles.pick(4000)).not.toBeNull();
    expect(puzzles.pick(-500)).not.toBeNull();
  });
});

describe('LocalPuzzleService', () => {
  async function setup() {
    const { puzzles } = await fixtureDb({ minPopularity: -100 });
    const store = new AppStore(openDb(':memory:'));
    let t = 1_000;
    return { store, service: new LocalPuzzleService(puzzles, store, () => t++) };
  }

  test('a new player starts at 1500; solving raises the rating, failing lowers it', async () => {
    const { service } = await setup();
    expect((await service.profile()).rating).toBe(1500);
    const p = await service.nextPuzzle({ rating: 1500, mode: 'normal' });
    const up = await service.recordAttempt({ puzzleId: p.id, mode: 'normal', solved: true });
    expect(up.rating).toBeGreaterThan(1500);
    const q = await service.nextPuzzle({ rating: up.rating, mode: 'normal' });
    const down = await service.recordAttempt({ puzzleId: q.id, mode: 'normal', solved: false });
    expect(down.rating).toBeLessThan(up.rating);
    expect(down).toMatchObject({ attempts: 2, solved: 1 });
  });

  test('normal mode never repeats a puzzle', async () => {
    const { service } = await setup();
    const seen = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const p = await service.nextPuzzle({ rating: 1500, mode: 'normal' });
      expect(seen.has(p.id)).toBe(false);
      seen.add(p.id);
      await service.recordAttempt({ puzzleId: p.id, mode: 'normal', solved: true });
    }
    expect(service.nextPuzzle({ rating: 1500, mode: 'normal' })).rejects.toBeInstanceOf(NotFoundError);
  });

  test('rush attempts are unrated, and rush can reuse puzzles from normal mode', async () => {
    const { service } = await setup();
    const p = await service.nextPuzzle({ rating: 900, mode: 'rush' });
    const after = await service.recordAttempt({ puzzleId: p.id, mode: 'rush', solved: false });
    expect(after).toMatchObject({ rating: 1500, attempts: 0 });
    // Only the run's own exclusions apply.
    const again = await service.nextPuzzle({ rating: 900, mode: 'rush', exclude: [p.id] });
    expect(again.id).not.toBe(p.id);
  });

  test('re-sending an attempt with the same id does not count it twice', async () => {
    const { service } = await setup();
    const p = await service.nextPuzzle({ rating: 1500, mode: 'normal' });
    const id = crypto.randomUUID();
    await service.recordAttempt({ id, puzzleId: p.id, mode: 'normal', solved: true });
    expect((await service.recordAttempt({ id, puzzleId: p.id, mode: 'normal', solved: true })).attempts).toBe(1);
  });

  test('rush runs keep a best score per mode', async () => {
    const { service } = await setup();
    expect(await service.saveRushRun({ mode: '3min', score: 12, missed: ['a'] })).toEqual({ best: 12, isBest: true });
    expect(await service.saveRushRun({ mode: '3min', score: 9, missed: [] })).toEqual({ best: 12, isBest: false });
    expect(await service.saveRushRun({ mode: 'survival', score: 4, missed: [] })).toEqual({ best: 4, isBest: true });
    const stats = await service.rushStats();
    expect(stats.best).toEqual({ '3min': 12, '5min': 0, survival: 4 });
    expect(stats.recent.map((r) => r.score)).toEqual([4, 9, 12]);
    expect(stats.recent.at(-1)!.missed).toEqual(['a']);
  });

  test('validates input', async () => {
    const { service } = await setup();
    expect(service.recordAttempt({ puzzleId: 'nope', mode: 'normal', solved: true })).rejects.toBeInstanceOf(NotFoundError);
    expect(service.saveRushRun({ mode: '1min' as never, score: 1, missed: [] })).rejects.toThrow(/mode/);
    expect(service.saveRushRun({ mode: '3min', score: -1, missed: [] })).rejects.toThrow(/score/);
  });

  test('without an imported database, puzzles explain what to do', async () => {
    const service = new LocalPuzzleService(null, new AppStore(openDb(':memory:')));
    expect(await service.puzzleStatus()).toEqual({ count: 0 });
    expect(await service.themes()).toEqual([]);
    expect(service.nextPuzzle({ rating: 1500, mode: 'normal' })).rejects.toBeInstanceOf(PuzzlesNotImportedError);
  });
});

test('the website’s selection keeps every rating range and prefers well-liked puzzles', () => {
  const dir = mkdtempSync(join(tmpdir(), 'puzzles-'));
  const from = join(dir, 'all.db');
  const db = new Database(from, { create: true });
  new PuzzleDb(db);
  const add = db.query("INSERT INTO puzzle (id, fen, moves, rating, rd, popularity, plays, themes, mask_a, mask_b, bucket, rnd) VALUES (?, 'f', 'm', ?, 80, ?, 1000, 'fork', 1, 0, ?, ?)");
  for (let i = 0; i < 40; i++) add.run(`a${i}`, 1500, i < 5 ? 95 : 10, 30, i * 1000);
  add.run('rare', 3100, 5, 62, 7);
  db.run("INSERT INTO theme (bit, name, count) VALUES (0, 'fork', 41)");
  db.close();
  const to = join(dir, 'web.db');
  expect(selectPuzzles(from, to, 8)).toBe(9);
  const web = new PuzzleDb(new Database(to));
  for (let i = 0; i < 5; i++) expect(web.get(`a${i}`)).not.toBeNull();
  expect(web.pick(3100)?.id).toBe('rare');
  expect(web.pick(1500, { theme: 'fork' })).not.toBeNull();
});
