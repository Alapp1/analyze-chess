// Makes the website's puzzle database: a well-rated selection of the full one, small enough to
// ship with the server.  `bun run web-puzzles` (after `bun run import-puzzles`)
import { Database } from 'bun:sqlite';
import { existsSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../src/config.ts';
import { PuzzleDb } from '../src/puzzles.ts';

/** Puzzles kept per 50 rating points: at random from the well-liked ones, then from the rest if there are too few. */
const PER_BUCKET = 10_000;
const MIN_POPULARITY = 80;
const MIN_PLAYS = 50;

export function selectPuzzles(from: string, to: string, perBucket = PER_BUCKET): number {
  const db = new Database(to, { create: true });
  new PuzzleDb(db); // creates the tables
  db.run('DROP INDEX puzzle_pick'); // quicker to build once, at the end
  db.run('ATTACH ? AS source', [from]);
  // `rnd` is drawn again: picking by it would leave only low numbers, and `pick` needs an even spread.
  db.run(
    `INSERT INTO puzzle (id, fen, moves, rating, rd, popularity, plays, themes, mask_a, mask_b, bucket, rnd)
     SELECT id, fen, moves, rating, rd, popularity, plays, themes, mask_a, mask_b, bucket, abs(random()) % 2147483648 FROM (
       SELECT *, row_number() OVER (PARTITION BY bucket ORDER BY popularity >= ? AND plays >= ? DESC, rnd) AS n FROM source.puzzle)
     WHERE n <= ?`,
    [MIN_POPULARITY, MIN_PLAYS, perBucket],
  );
  db.run('INSERT INTO theme (bit, name, count) SELECT bit, name, count FROM source.theme');
  db.run('DETACH source');
  const puzzles = new PuzzleDb(db);
  const count = puzzles.count();
  db.run('PRAGMA journal_mode = DELETE'); // one file, no -wal next to it
  db.close();
  return count;
}

if (import.meta.main) {
  const from = join(DATA_DIR, 'puzzles.db');
  const to = join(DATA_DIR, 'web-puzzles.db');
  if (!existsSync(from)) {
    console.error('No puzzles yet: run `bun run import-puzzles` first.');
    process.exit(1);
  }
  const part = `${to}.part`;
  rmSync(part, { force: true });
  const count = selectPuzzles(from, part);
  renameSync(part, to);
  console.log(`${count.toLocaleString()} puzzles, ${Math.round(statSync(to).size / 1e6)} MB: ${to}`);
}
