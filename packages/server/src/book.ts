import { createOpeningBook, type OpeningBook, type OpeningEntry } from '@app/core';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const OPENINGS_PATH = join(import.meta.dir, '..', 'data', 'openings.json');

export interface LoadedOpenings {
  book: OpeningBook;
  entries: OpeningEntry[];
}

/** Loads the opening book built by `bun run build-book`. Falls back to an empty book, with a warning. */
export async function loadOpenings(path = OPENINGS_PATH): Promise<LoadedOpenings> {
  if (!existsSync(path)) {
    console.warn(`warning: no opening data at ${path}; run \`bun run build-book\`. Book moves and opening names won't show.`);
    return { book: createOpeningBook([]), entries: [] };
  }
  const entries = (await Bun.file(path).json()) as OpeningEntry[];
  return { book: createOpeningBook(entries), entries };
}

/** Just the book check, for the analysis code. */
export async function loadBook(path = OPENINGS_PATH): Promise<(fen: string) => boolean> {
  return (await loadOpenings(path)).book.isBook;
}
