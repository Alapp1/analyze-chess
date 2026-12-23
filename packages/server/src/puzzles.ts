// Lichess puzzle database in its own SQLite file (.data/puzzles.db), so re-importing it never
// touches the main database.
//
// CSV columns: PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags
//
// Picking a random puzzle near a rating is fast without ORDER BY random(): each row has a rating
// bucket (50 points wide) and a random number, indexed together. We pick a bucket and a random
// starting number and read forward from there.
import type { Database } from 'bun:sqlite';
import type { Puzzle } from '@app/core';

export const BUCKET_WIDTH = 50;
/** Rating windows tried in turn when looking for a puzzle (± this many points). */
const WINDOWS = [50, 100, 200, 400, 800, 3500];
/** Themes are stored as bits across two 52-bit columns (JS numbers are exact to 2^53). */
const BITS_PER_COLUMN = 52;

export function createPuzzleSchema(db: Database): void {
  db.run(`CREATE TABLE IF NOT EXISTS puzzle (
    rowid INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    fen TEXT NOT NULL,
    moves TEXT NOT NULL,
    rating INTEGER NOT NULL,
    rd INTEGER NOT NULL,
    popularity INTEGER NOT NULL,
    plays INTEGER NOT NULL,
    themes TEXT NOT NULL,
    mask_a INTEGER NOT NULL,
    mask_b INTEGER NOT NULL,
    bucket INTEGER NOT NULL,
    rnd INTEGER NOT NULL)`);
  db.run('CREATE TABLE IF NOT EXISTS theme (bit INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, count INTEGER NOT NULL DEFAULT 0)');
}

function createPickIndex(db: Database): void {
  db.run('CREATE INDEX IF NOT EXISTS puzzle_pick ON puzzle (bucket, rnd)');
}

export interface ImportOptions {
  /** Skip puzzles players voted down. Lichess popularity runs from -100 to 100. */
  minPopularity?: number;
  batchSize?: number;
  onProgress?: (imported: number, skipped: number) => void;
}

/** Imports CSV lines (header first) into an empty puzzle database. Returns counts. */
export async function importPuzzles(
  db: Database,
  lines: AsyncIterable<string> | Iterable<string>,
  opts: ImportOptions = {},
): Promise<{ imported: number; skipped: number }> {
  createPuzzleSchema(db);
  const minPopularity = opts.minPopularity ?? 0;
  const batchSize = opts.batchSize ?? 10_000;
  const themeBits = new Map<string, number>();
  const themeCounts = new Map<string, number>();
  const insert = db.query(
    `INSERT OR IGNORE INTO puzzle (id, fen, moves, rating, rd, popularity, plays, themes, mask_a, mask_b, bucket, rnd)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let batch: unknown[][] = [];
  let imported = 0;
  let skipped = 0;
  let header = true;
  const flush = db.transaction((rows: unknown[][]) => {
    for (const r of rows) insert.run(...(r as [string]));
  });

  for await (const line of lines) {
    if (header) {
      header = false;
      if (line.startsWith('PuzzleId')) continue;
    }
    if (!line) continue;
    const f = line.split(',');
    const [id, fen, moves, rating, rd, popularity, plays, themes] = f;
    if (!id || !fen || !moves || f.length < 8 || Number(popularity) < minPopularity) {
      skipped++;
      continue;
    }
    let maskA = 0;
    let maskB = 0;
    const names = themes!.split(' ').filter(Boolean);
    for (const name of names) {
      let bit = themeBits.get(name);
      if (bit === undefined) {
        bit = themeBits.size;
        if (bit >= 2 * BITS_PER_COLUMN) throw new Error('too many distinct themes');
        themeBits.set(name, bit);
      }
      themeCounts.set(name, (themeCounts.get(name) ?? 0) + 1);
      if (bit < BITS_PER_COLUMN) maskA += 2 ** bit;
      else maskB += 2 ** (bit - BITS_PER_COLUMN);
    }
    const r = Number(rating);
    batch.push([id, fen, moves, r, Number(rd), Number(popularity), Number(plays), names.join(' '), maskA, maskB, Math.floor(r / BUCKET_WIDTH), Math.floor(Math.random() * 2 ** 31)]);
    imported++;
    if (batch.length >= batchSize) {
      flush(batch);
      batch = [];
      opts.onProgress?.(imported, skipped);
    }
  }
  if (batch.length) flush(batch);
  const insertTheme = db.query('INSERT OR REPLACE INTO theme (bit, name, count) VALUES (?, ?, ?)');
  db.transaction(() => {
    for (const [name, bit] of themeBits) insertTheme.run(bit, name, themeCounts.get(name) ?? 0);
  })();
  createPickIndex(db);
  opts.onProgress?.(imported, skipped);
  return { imported, skipped };
}

/** Splits a byte stream into lines. */
export async function* streamLines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of stream) {
    buf += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      yield buf.slice(0, nl).replace(/\r$/, '');
      buf = buf.slice(nl + 1);
    }
  }
  if (buf) yield buf;
}

interface PuzzleRow {
  id: string;
  fen: string;
  moves: string;
  rating: number;
  rd: number;
  popularity: number;
  plays: number;
  themes: string;
}

function toPuzzle(r: PuzzleRow): Puzzle {
  return {
    id: r.id,
    fen: r.fen,
    moves: r.moves.split(' '),
    rating: r.rating,
    rd: r.rd,
    popularity: r.popularity,
    plays: r.plays,
    themes: r.themes ? r.themes.split(' ') : [],
  };
}

const COLUMNS = 'id, fen, moves, rating, rd, popularity, plays, themes';

export class PuzzleDb {
  constructor(private db: Database) {
    createPuzzleSchema(db);
    createPickIndex(db);
  }

  count(): number {
    return this.db.query<{ n: number }, []>('SELECT count(*) AS n FROM puzzle').get()!.n;
  }

  /** Theme names, most common first. */
  themes(): string[] {
    return this.db.query<{ name: string }, []>('SELECT name FROM theme ORDER BY count DESC').all().map((r) => r.name);
  }

  get(id: string): Puzzle | null {
    const row = this.db.query<PuzzleRow, [string]>(`SELECT ${COLUMNS} FROM puzzle WHERE id = ?`).get(id);
    return row ? toPuzzle(row) : null;
  }

  /**
   * A random puzzle near `rating`, optionally with a theme, skipping `exclude`. Widens the rating
   * window when nothing fits. Returns null only if no puzzle matches at all.
   */
  pick(rating: number, opts: { theme?: string; exclude?: Set<string>; random?: () => number } = {}): Puzzle | null {
    const random = opts.random ?? Math.random;
    let themeClause = '';
    const themeParams: number[] = [];
    if (opts.theme) {
      const t = this.db.query<{ bit: number }, [string]>('SELECT bit FROM theme WHERE name = ?').get(opts.theme);
      if (!t) return null;
      const col = t.bit < BITS_PER_COLUMN ? 'mask_a' : 'mask_b';
      themeClause = `AND ((${col} >> ?) & 1) = 1`;
      themeParams.push(t.bit % BITS_PER_COLUMN);
    }
    const after = this.db.query<PuzzleRow, number[]>(
      `SELECT ${COLUMNS} FROM puzzle WHERE bucket = ? AND rnd >= ? ${themeClause} ORDER BY rnd LIMIT 40`,
    );
    const before = this.db.query<PuzzleRow, number[]>(
      `SELECT ${COLUMNS} FROM puzzle WHERE bucket = ? AND rnd < ? ${themeClause} ORDER BY rnd LIMIT 40`,
    );
    const ok = (r: PuzzleRow) => !opts.exclude?.has(r.id);
    const tried = new Set<number>();

    for (const w of WINDOWS) {
      const lo = Math.floor((rating - w) / BUCKET_WIDTH);
      const hi = Math.floor((rating + w - 1) / BUCKET_WIDTH); // window is [rating - w, rating + w)
      const buckets: number[] = [];
      for (let b = lo; b <= hi; b++) if (!tried.has(b)) buckets.push(b);
      // Random order within the window, so the same rating doesn't always hit the same bucket.
      buckets.sort(() => random() - 0.5);
      for (const b of buckets) {
        tried.add(b);
        const r = Math.floor(random() * 2 ** 31);
        const hit = after.all(b, r, ...themeParams).find(ok) ?? before.all(b, r, ...themeParams).find(ok);
        if (hit) return toPuzzle(hit);
      }
    }
    return null;
  }
}
