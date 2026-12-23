import { createOpeningBook, EMPTY_THEORY, type OpeningBook, type OpeningEntry, type OpeningTheoryData } from '@app/core';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const OPENINGS_PATH = join(import.meta.dir, '..', 'data', 'openings.json');
export const THEORY_PATH = join(import.meta.dir, '..', 'data', 'theory.json');

export interface LoadedOpenings {
  book: OpeningBook;
  entries: OpeningEntry[];
  /** Named lines and theory moves; empty if theory.json is missing. */
  theory: OpeningTheoryData;
}

/** Loads the opening book built by `bun run build-book`. Falls back to an empty book, with a warning. */
export async function loadOpenings(path = OPENINGS_PATH, theoryPath = THEORY_PATH): Promise<LoadedOpenings> {
  if (!existsSync(path)) {
    console.warn(`warning: no opening data at ${path}; run \`bun run build-book\`. Book moves and opening names won't show.`);
    return { book: createOpeningBook([]), entries: [], theory: EMPTY_THEORY };
  }
  const entries = (await Bun.file(path).json()) as OpeningEntry[];
  let theory = EMPTY_THEORY;
  if (existsSync(theoryPath)) {
    theory = (await Bun.file(theoryPath).json()) as OpeningTheoryData;
    if (theory.positions !== entries.length) {
      console.warn('warning: theory.json and openings.json are out of sync; run `bun run build-book`.');
      theory = EMPTY_THEORY;
    }
  }
  return { book: createOpeningBook(entries), entries, theory };
}

/** Just the book check, for the analysis code. */
export async function loadBook(path = OPENINGS_PATH): Promise<(fen: string) => boolean> {
  return (await loadOpenings(path)).book.isBook;
}
