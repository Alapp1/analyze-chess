// Saved positions and lines. Stored locally in v1; built to sync once accounts exist
// (client UUIDs, timestamps, tombstones, and a tested last-write-wins merge).

import { epdKey } from './fen.ts';
import { playLine } from './moves.ts';
import { fenOf, positionFromFen } from './pgn.ts';

/** Fields every syncable record has. */
export interface Rec {
  /** Client-generated UUID. */
  id: string;
  createdAt: number;
  updatedAt: number;
  /** Set instead of deleting, so deletions sync too. */
  deletedAt?: number;
}

export interface SavedSource {
  gameId: string;
  /** Game ply the position or line starts from. */
  ply: number;
  /** Human description of the game, e.g. "vs kellylynnbrennan · Dec 17". */
  title: string;
}

export interface SavedItem extends Rec {
  kind: 'position' | 'line';
  startFen: string;
  /** Standard UCI. Empty for a position. */
  moves: string[];
  name: string;
  note: string;
  source?: SavedSource;
}

export type SavedInput = Pick<SavedItem, 'kind' | 'startFen' | 'moves'> & Partial<Pick<SavedItem, 'id' | 'name' | 'note' | 'source'>>;

export const SAVED_NAME_MAX = 120;
export const SAVED_NOTE_MAX = 4000;
export const SAVED_MOVES_MAX = 300;

export class SavedValidationError extends Error {}

/**
 * Checks and normalizes user input: the FEN must be a legal position and every move legal in
 * sequence. Moves come back as standard UCI (castling e1g1), the FEN without trailing junk.
 */
export function normalizeSaved(input: SavedInput): Pick<SavedItem, 'kind' | 'startFen' | 'moves' | 'name' | 'note' | 'source'> {
  if (input.kind !== 'position' && input.kind !== 'line') throw new SavedValidationError('kind must be position or line');
  if (typeof input.startFen !== 'string') throw new SavedValidationError('startFen is required');
  let startFen: string;
  try {
    startFen = fenOf(positionFromFen(input.startFen.trim()));
  } catch {
    throw new SavedValidationError('invalid position');
  }
  const raw = Array.isArray(input.moves) ? input.moves : [];
  if (raw.length > SAVED_MOVES_MAX) throw new SavedValidationError(`at most ${SAVED_MOVES_MAX} moves`);
  if (input.kind === 'line' && raw.length === 0) throw new SavedValidationError('a line needs at least one move');
  if (input.kind === 'position' && raw.length > 0) throw new SavedValidationError('a position has no moves');
  let moves: string[];
  try {
    moves = playLine(startFen, raw.map(String)).map((m) => m.uci);
  } catch {
    throw new SavedValidationError('illegal move in line');
  }
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, SAVED_NAME_MAX) : '';
  const note = typeof input.note === 'string' ? input.note.slice(0, SAVED_NOTE_MAX) : '';
  const s = input.source;
  const source =
    s && typeof s.gameId === 'string' && Number.isInteger(s.ply) && s.ply >= 0
      ? { gameId: s.gameId, ply: s.ply, title: typeof s.title === 'string' ? s.title.slice(0, SAVED_NAME_MAX) : '' }
      : undefined;
  return { kind: input.kind, startFen, moves, name, note, ...(source ? { source } : {}) };
}

/** FEN at the end of the item (the start, for a position). */
export function savedEndFen(item: Pick<SavedItem, 'startFen' | 'moves'>): string {
  return item.moves.length ? playLine(item.startFen, item.moves).at(-1)!.fenAfter : item.startFen;
}

/** True if two items show the same thing (same start position, ignoring move counters, and same moves). */
export function sameContent(a: Pick<SavedItem, 'startFen' | 'moves'>, b: Pick<SavedItem, 'startFen' | 'moves'>): boolean {
  return epdKey(a.startFen) === epdKey(b.startFen) && a.moves.join(' ') === b.moves.join(' ');
}

/**
 * Merges two copies of a record collection (e.g. this device and the server). Union by id; for an
 * id in both, the later `updatedAt` wins. Ties prefer a deletion, then the lexically larger JSON,
 * so every device resolves conflicts the same way.
 */
export function mergeRecords<T extends Rec>(a: T[], b: T[]): T[] {
  const byId = new Map<string, T>();
  for (const r of [...a, ...b]) {
    const cur = byId.get(r.id);
    byId.set(r.id, cur ? newer(cur, r) : r);
  }
  return [...byId.values()];
}

function newer<T extends Rec>(x: T, y: T): T {
  if (x.updatedAt !== y.updatedAt) return x.updatedAt > y.updatedAt ? x : y;
  if (!!x.deletedAt !== !!y.deletedAt) return x.deletedAt ? x : y;
  return JSON.stringify(x) >= JSON.stringify(y) ? x : y;
}

/** Records that aren't deleted, most recently updated first. */
export function liveRecords<T extends Rec>(records: T[]): T[] {
  return records.filter((r) => !r.deletedAt).sort((a, b) => b.updatedAt - a.updatedAt);
}

export interface SavedService {
  /** Saved items that aren't deleted, most recently updated first. */
  listSaved(): Promise<SavedItem[]>;
  getSaved(id: string): Promise<SavedItem>;
  /** Creates, or updates when `id` exists. The id is client-generated, so retries are safe. */
  saveItem(input: SavedInput): Promise<SavedItem>;
  /** Marks an item deleted (a tombstone, so the deletion can sync). */
  deleteSaved(id: string): Promise<void>;
}
