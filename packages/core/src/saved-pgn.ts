// Saved positions and lines as PGN, the format every chess program reads.

import { APP_TITLE } from './app.ts';
import { INITIAL_FEN } from './fen.ts';
import { playLine } from './moves.ts';
import type { SavedItem } from './saved.ts';

const LINE_WIDTH = 80;

/** A tag's value: one line, with quotes and backslashes escaped. */
const tag = (name: string, value: string) => `[${name} "${value.replace(/\s+/g, ' ').trim().replace(/["\\]/g, '\\$&')}"]`;

/** Breaks movetext between words, as the PGN standard asks. */
function wrap(text: string): string {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const last = lines.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= LINE_WIDTH) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines.join('\n');
}

/** One item as a PGN game. Its name is the event, and its note a comment before the first move. */
export function savedToPgn(item: Pick<SavedItem, 'startFen' | 'moves' | 'name' | 'note' | 'source' | 'createdAt'>): string {
  const date = new Date(item.createdAt).toISOString().slice(0, 10).replaceAll('-', '.');
  const tags = [
    tag('Event', item.name || 'Untitled'),
    tag('Site', APP_TITLE),
    tag('Date', date),
    tag('Round', '?'),
    tag('White', '?'),
    tag('Black', '?'),
    tag('Result', '*'),
    ...(item.startFen === INITIAL_FEN ? [] : [tag('SetUp', '1'), tag('FEN', item.startFen)]),
  ];
  // A comment ends at the first closing brace, so it can't contain one.
  const comment = [item.note.trim(), item.source?.title ? `From ${item.source.title}` : ''].filter(Boolean).join('\n').replaceAll('}', ')');
  const moves = playLine(item.startFen, item.moves).map((m, i) => {
    const [, turn, , , , number] = m.fenBefore.split(' ');
    return turn === 'w' ? `${number}. ${m.san}` : i === 0 ? `${number}... ${m.san}` : m.san;
  });
  return `${tags.join('\n')}\n\n${wrap([comment && `{ ${comment} }`, ...moves, '*'].join(' '))}\n`;
}

/** Several items as one file, a game each. */
export const savedItemsToPgn = (items: Parameters<typeof savedToPgn>[0][]): string => items.map(savedToPgn).join('\n');

/** A file name from an item's name: "Ruy López: Berlin" → "ruy-lopez-berlin.pgn". */
export function pgnFileName(name: string): string {
  const slug = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-|-$/g, '');
  return `${slug || 'position'}.pgn`;
}
