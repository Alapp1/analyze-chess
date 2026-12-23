// Builds packages/server/data/openings.json from the Lichess chess-openings dataset (CC0):
// https://github.com/lichess-org/chess-openings
// Every position along every named line is book; each line's final position carries its name.
// Output: [[epd, eco, name] | [epd], ...], named entries first.
import { epdKey, parseGame, type OpeningEntry } from '@app/core';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { OPENINGS_PATH } from '../src/book.ts';

const BASE = 'https://raw.githubusercontent.com/lichess-org/chess-openings/master';
const named = new Map<string, [string, string]>();
const book = new Set<string>();
let lines = 0;

for (const file of ['a', 'b', 'c', 'd', 'e']) {
  const res = await fetch(`${BASE}/${file}.tsv`);
  if (!res.ok) throw new Error(`failed to download ${file}.tsv: ${res.status}`);
  const rows = (await res.text()).trim().split('\n').slice(1); // header: eco, name, pgn
  for (const row of rows) {
    const [eco, name, pgn] = row.split('\t');
    if (!eco || !name || !pgn) continue;
    const moves = parseGame(pgn).moves;
    for (const m of moves) book.add(epdKey(m.fenAfter));
    const final = moves.at(-1);
    if (final && !named.has(epdKey(final.fenAfter))) named.set(epdKey(final.fenAfter), [eco, name]);
    lines++;
  }
}

const entries: OpeningEntry[] = [
  ...[...named].map(([epd, [eco, name]]) => [epd, eco, name] as OpeningEntry),
  ...[...book].filter((epd) => !named.has(epd)).map((epd) => [epd] as OpeningEntry),
];
mkdirSync(dirname(OPENINGS_PATH), { recursive: true });
await Bun.write(OPENINGS_PATH, JSON.stringify(entries));
rmSync(join(dirname(OPENINGS_PATH), 'book.json'), { force: true }); // replaced by openings.json
console.log(`openings: ${named.size} named positions, ${entries.length} book positions, from ${lines} lines → ${OPENINGS_PATH}`);
