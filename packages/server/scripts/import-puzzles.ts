// Imports the Lichess puzzle database into .data/puzzles.db.
//   bun run import-puzzles [path/to/lichess_db_puzzle.csv(.zst)]
// Downloads the file to .data/ first if it isn't there. Builds into a temp file and swaps it in,
// so a failed import never leaves a half-built database behind.
import { existsSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { importPuzzles, streamLines } from '../src/puzzles.ts';

const URL = 'https://database.lichess.org/lichess_db_puzzle.csv.zst';
const source = Bun.argv[2] ?? join(DATA_DIR, 'lichess_db_puzzle.csv.zst');
const target = join(DATA_DIR, 'puzzles.db');
const temp = `${target}.importing`;

if (!existsSync(source)) {
  if (Bun.argv[2]) throw new Error(`file not found: ${source}`);
  console.log(`downloading ${URL} (a few hundred MB)…`);
  const res = await fetch(URL);
  if (!res.ok || !res.body) throw new Error(`download failed: ${res.status}`);
  await Bun.write(`${source}.part`, res);
  renameSync(`${source}.part`, source);
}

let stream: ReadableStream<Uint8Array>;
if (source.endsWith('.zst')) {
  if (!Bun.which('zstd')) throw new Error('zstd not found (brew install zstd), or pass a decompressed .csv');
  stream = Bun.spawn(['zstd', '-dc', source], { stdout: 'pipe', stderr: 'inherit' }).stdout;
} else {
  stream = Bun.file(source).stream();
}

for (const f of [temp, `${temp}-wal`, `${temp}-shm`]) rmSync(f, { force: true });
const db = openDb(temp);
db.run('PRAGMA journal_mode = OFF');
db.run('PRAGMA synchronous = OFF');
const started = performance.now();
const { imported, skipped } = await importPuzzles(db, streamLines(stream), {
  onProgress: (n) => {
    if (n % 250_000 < 10_000) process.stdout.write(`\r${n.toLocaleString()} puzzles…`);
  },
});
db.close();
for (const f of [target, `${target}-wal`, `${target}-shm`]) rmSync(f, { force: true });
renameSync(temp, target);
for (const f of [`${temp}-wal`, `${temp}-shm`]) rmSync(f, { force: true });
console.log(`\rimported ${imported.toLocaleString()} puzzles (skipped ${skipped.toLocaleString()} unpopular) in ${((performance.now() - started) / 1000).toFixed(0)}s → ${target}`);
console.log('Restart the app to use them.');
