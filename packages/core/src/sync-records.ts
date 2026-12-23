// Personal records ↔ sync envelopes. Outgoing records are wrapped as-is; incoming ones are
// validated field by field (another device, or a bad actor with the account's token, could send
// anything), and anything malformed is dropped rather than stored.

import type { Settings } from './games.ts';
import { followId, isValidUsername, type FollowedPlayer } from './players.ts';
import type { PuzzleAttempt, RushMode, RushRun } from './puzzle.ts';
import { normalizeSaved, SAVED_NAME_MAX, type SavedItem } from './saved.ts';
import type { SyncChange } from './sync.ts';

/** Settings as synced: one record, last write wins. */
export interface SyncedSettings extends Settings {
  updatedAt: number;
}

export const SETTINGS_RECORD_ID = 'settings';
const RUSH_MODES: readonly RushMode[] = ['3min', '5min', 'survival'];

export type IncomingRecord =
  | { collection: 'settings'; record: SyncedSettings }
  | { collection: 'puzzle_attempt'; record: PuzzleAttempt }
  | { collection: 'rush_run'; record: RushRun }
  | { collection: 'saved_item'; record: SavedItem }
  | { collection: 'followed_player'; record: FollowedPlayer };

const wrap = (collection: SyncChange['collection'], id: string, updatedAt: number, deleted: boolean, data: object): SyncChange => ({
  collection,
  id,
  updatedAt,
  deleted,
  data: { ...data } as Record<string, unknown>,
});

export const settingsChange = (s: SyncedSettings) => wrap('settings', SETTINGS_RECORD_ID, s.updatedAt, false, s);
export const attemptChange = (a: PuzzleAttempt) => wrap('puzzle_attempt', a.id, a.createdAt, false, a);
export const rushChange = (r: RushRun) => wrap('rush_run', r.id, r.createdAt, false, r);
export const savedChange = (i: SavedItem) => wrap('saved_item', i.id, i.updatedAt, !!i.deletedAt, i);
export const followChange = (f: FollowedPlayer) => wrap('followed_player', f.id, f.updatedAt, !!f.deletedAt, f);

const isInt = (x: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): x is number => Number.isSafeInteger(x) && (x as number) >= min && (x as number) <= max;
const isStr = (x: unknown, max = 200): x is string => typeof x === 'string' && x.length > 0 && x.length <= max;

/** The record inside an incoming change, checked; null if anything about it is off. */
export function parseIncoming(c: SyncChange): IncomingRecord | null {
  const d = c.data;
  switch (c.collection) {
    case 'settings': {
      if (c.id !== SETTINGS_RECORD_ID) return null;
      const username = d.username === null ? null : typeof d.username === 'string' && isValidUsername(d.username) ? d.username : undefined;
      if (username === undefined || !isInt(d.preAnalyzeCount, 0, 50)) return null;
      return { collection: 'settings', record: { username, preAnalyzeCount: d.preAnalyzeCount, updatedAt: c.updatedAt } };
    }
    case 'puzzle_attempt': {
      if (d.id !== c.id || !isStr(d.puzzleId, 16) || (d.mode !== 'normal' && d.mode !== 'rush') || typeof d.solved !== 'boolean') return null;
      if (!isInt(d.puzzleRating, 0, 4000) || !isInt(d.puzzleRd, 0, 1000) || !isInt(d.createdAt)) return null;
      return {
        collection: 'puzzle_attempt',
        record: { id: c.id, puzzleId: d.puzzleId, mode: d.mode, solved: d.solved, puzzleRating: d.puzzleRating, puzzleRd: d.puzzleRd, createdAt: d.createdAt },
      };
    }
    case 'rush_run': {
      if (d.id !== c.id || !RUSH_MODES.includes(d.mode as RushMode) || !isInt(d.score, 0, 10_000) || !isInt(d.createdAt)) return null;
      if (!Array.isArray(d.missed) || d.missed.length > 1000 || !d.missed.every((m) => isStr(m, 16))) return null;
      return { collection: 'rush_run', record: { id: c.id, mode: d.mode as RushMode, score: d.score, missed: d.missed as string[], createdAt: d.createdAt } };
    }
    case 'saved_item': {
      if (d.id !== c.id || !isInt(d.createdAt) || d.updatedAt !== c.updatedAt) return null;
      let clean;
      try {
        clean = normalizeSaved(d as never);
      } catch {
        return null;
      }
      const deletedAt = c.deleted ? (isInt(d.deletedAt) ? d.deletedAt : c.updatedAt) : undefined;
      return {
        collection: 'saved_item',
        record: { id: c.id, createdAt: d.createdAt, updatedAt: c.updatedAt, ...clean, name: clean.name.slice(0, SAVED_NAME_MAX), ...(deletedAt ? { deletedAt } : {}) },
      };
    }
    case 'followed_player': {
      if (typeof d.username !== 'string' || !isValidUsername(d.username) || c.id !== followId(d.username) || !isInt(d.createdAt)) return null;
      const deletedAt = c.deleted ? (isInt(d.deletedAt) ? d.deletedAt : c.updatedAt) : undefined;
      return { collection: 'followed_player', record: { id: c.id, username: d.username, createdAt: d.createdAt, updatedAt: c.updatedAt, ...(deletedAt ? { deletedAt } : {}) } };
    }
  }
}
