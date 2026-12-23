// Makes a tiny puzzle database, so the website can be built and tested without the real one.
//   bun tests/browser/make-puzzles.ts <new file>
import { openDb } from '../../packages/server/src/db.ts';
import { importPuzzles, streamLines } from '../../packages/server/src/puzzles.ts';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const to = process.argv[2];
if (!to || existsSync(to)) {
  console.error(to ? `${to} already exists.` : 'Usage: bun tests/browser/make-puzzles.ts <new file>');
  process.exit(1);
}
mkdirSync(dirname(to), { recursive: true });
const db = openDb(to);
const { imported } = await importPuzzles(db, streamLines(Bun.file(join(import.meta.dir, '../../packages/server/test/fixtures/puzzles.csv')).stream()));
db.run('PRAGMA journal_mode = DELETE'); // one file, no -wal next to it
db.close();
console.log(`${imported} test puzzles: ${to}`);
