// Builds the opening data from the Lichess chess-openings dataset (CC0):
// https://github.com/lichess-org/chess-openings
//
//   data/openings.json  [[epd, eco, name] | [epd], ...], named entries first. Every position along
//                       every named line is book; each line's final position carries its name.
//   data/theory.json    OpeningTheoryData: every named line with its full moves, and the theory
//                       moves from each book position (indexes into openings.json; -1 = start).
import { epdKey, openingNamePath, parseGame, type OpeningEntry, type OpeningLineData, type OpeningTheoryData, type TheoryEdge } from '@app/core';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { OPENINGS_PATH, THEORY_PATH } from '../src/book.ts';

const BASE = 'https://raw.githubusercontent.com/lichess-org/chess-openings/master';
const named = new Map<string, [string, string]>();
const book = new Set<string>();
const parsed: { eco: string; name: string; moves: ReturnType<typeof parseGame>['moves'] }[] = [];

for (const file of ['a', 'b', 'c', 'd', 'e']) {
  const res = await fetch(`${BASE}/${file}.tsv`);
  if (!res.ok) throw new Error(`failed to download ${file}.tsv: ${res.status}`);
  const rows = (await res.text()).trim().split('\n').slice(1); // header: eco, name, pgn
  for (const row of rows) {
    const [eco, name, pgn] = row.split('\t');
    if (!eco || !name || !pgn) continue;
    const moves = parseGame(pgn).moves;
    if (moves.length === 0) continue;
    for (const m of moves) book.add(epdKey(m.fenAfter));
    const final = moves.at(-1)!;
    if (!named.has(epdKey(final.fenAfter))) named.set(epdKey(final.fenAfter), [eco, name]);
    parsed.push({ eco, name, moves });
  }
}

const entries: OpeningEntry[] = [
  ...[...named].map(([epd, [eco, name]]) => [epd, eco, name] as OpeningEntry),
  ...[...book].filter((epd) => !named.has(epd)).map((epd) => [epd] as OpeningEntry),
];
const index = new Map(entries.map((e, i) => [e[0], i]));

// Lines in dataset order (by ECO, then name); edges keyed by (from, move).
const lines: OpeningLineData[] = parsed.map((p) => [p.eco, p.name, p.moves.map((m) => m.san).join(' ')]);
const edges = new Map<string, TheoryEdge>();
parsed.forEach((p, li) => {
  let from = -1;
  for (const m of p.moves) {
    const to = index.get(epdKey(m.fenAfter))!;
    const key = `${from} ${m.uci}`;
    const e = edges.get(key);
    if (!e) edges.set(key, [from, to, m.uci, m.san, 1, li]);
    else {
      e[4]++;
      // Label: the most general name through this move (fewest name parts, then the shortest line).
      const cur = parsed[e[5]]!;
      const depth = (n: string) => openingNamePath(n).length;
      if (depth(p.name) < depth(cur.name) || (depth(p.name) === depth(cur.name) && p.moves.length < cur.moves.length)) e[5] = li;
    }
    from = to;
  }
});

const theory: OpeningTheoryData = { positions: entries.length, lines, edges: [...edges.values()] };
mkdirSync(dirname(OPENINGS_PATH), { recursive: true });
await Bun.write(OPENINGS_PATH, JSON.stringify(entries));
await Bun.write(THEORY_PATH, JSON.stringify(theory));
rmSync(join(dirname(OPENINGS_PATH), 'book.json'), { force: true }); // replaced by openings.json
console.log(`openings: ${named.size} named positions, ${entries.length} book positions, ${lines.length} lines, ${theory.edges.length} theory moves`);
