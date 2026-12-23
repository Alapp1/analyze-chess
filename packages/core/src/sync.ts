// Sync protocol between a device (the local app, later iOS) and the hosted sync service.
//
// Every personal record travels in the same envelope. The server stores envelopes per user and
// numbers each accepted change with a per-user sequence number; a device asks for "everything
// after the last number I saw" (its cursor) while sending its own changes in the same request.
//
// Conflicts: append-only collections (puzzle attempts, rush runs) never change once written, so
// the first copy stays. Everything else is last-write-wins on updatedAt, with ties going to a
// deletion and then to the larger JSON, so every device and the server pick the same winner.

export const SYNC_COLLECTIONS = ['settings', 'puzzle_attempt', 'rush_run', 'saved_item', 'followed_player'] as const;
export type SyncCollection = (typeof SYNC_COLLECTIONS)[number];

/** Collections whose records never change after they're written. */
export const APPEND_ONLY: ReadonlySet<SyncCollection> = new Set(['puzzle_attempt', 'rush_run']);

export interface SyncChange {
  collection: SyncCollection;
  id: string;
  /** Unix ms of the change on the device that made it. */
  updatedAt: number;
  deleted: boolean;
  /** The record itself (opaque to the server). */
  data: Record<string, unknown>;
}

export interface SyncRequest {
  /** The last sequence number this device has seen; 0 the first time. */
  cursor: number;
  changes: SyncChange[];
}

export interface SyncResponse {
  /** Pass this as the next request's cursor. */
  cursor: number;
  /** Changes after the request's cursor, oldest first (may include this device's own). */
  changes: SyncChange[];
  /** True if there are more changes: sync again right away. */
  more: boolean;
}

export const SYNC_LIMITS = {
  /** Changes per request, either direction. */
  changesPerRequest: 500,
  idLength: 128,
  /** Serialized size of one record's data. */
  dataBytes: 32 * 1024,
} as const;

export class SyncValidationError extends Error {}

/** Checks an untrusted request body and returns it typed. */
export function parseSyncRequest(body: unknown): SyncRequest {
  if (!body || typeof body !== 'object') throw new SyncValidationError('expected a JSON object');
  const { cursor, changes } = body as Record<string, unknown>;
  if (!Number.isSafeInteger(cursor) || (cursor as number) < 0) throw new SyncValidationError('cursor must be a non-negative integer');
  if (!Array.isArray(changes)) throw new SyncValidationError('changes must be an array');
  if (changes.length > SYNC_LIMITS.changesPerRequest) throw new SyncValidationError(`at most ${SYNC_LIMITS.changesPerRequest} changes per request`);
  return { cursor: cursor as number, changes: changes.map(parseChange) };
}

function parseChange(raw: unknown, i: number): SyncChange {
  const bad = (why: string) => new SyncValidationError(`change ${i}: ${why}`);
  if (!raw || typeof raw !== 'object') throw bad('expected an object');
  const c = raw as Record<string, unknown>;
  if (!SYNC_COLLECTIONS.includes(c.collection as SyncCollection)) throw bad('unknown collection');
  if (typeof c.id !== 'string' || c.id.length === 0 || c.id.length > SYNC_LIMITS.idLength) throw bad('invalid id');
  if (!Number.isSafeInteger(c.updatedAt) || (c.updatedAt as number) < 0) throw bad('invalid updatedAt');
  if (typeof c.deleted !== 'boolean') throw bad('deleted must be a boolean');
  if (!c.data || typeof c.data !== 'object' || Array.isArray(c.data)) throw bad('data must be an object');
  if (utf8Length(JSON.stringify(c.data)) > SYNC_LIMITS.dataBytes) throw bad('record too large');
  return { collection: c.collection as SyncCollection, id: c.id, updatedAt: c.updatedAt as number, deleted: c.deleted, data: c.data as Record<string, unknown> };
}

/** Byte length of a string in UTF-8 (core has no TextEncoder). */
export function utf8Length(s: string): number {
  let n = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
}

/** True if `incoming` should replace `stored` (null = nothing stored yet). The same rule runs on every device. */
export function incomingWins(stored: SyncChange | null, incoming: SyncChange): boolean {
  if (!stored) return true;
  if (APPEND_ONLY.has(incoming.collection)) return false;
  if (stored.updatedAt !== incoming.updatedAt) return incoming.updatedAt > stored.updatedAt;
  if (stored.deleted !== incoming.deleted) return incoming.deleted;
  return JSON.stringify(incoming.data) > JSON.stringify(stored.data);
}

/** Key for a record across collections. */
export function changeKey(c: Pick<SyncChange, 'collection' | 'id'>): string {
  return `${c.collection}/${c.id}`;
}

/** Merges change sets (e.g. a device's replica and a server response) with `incomingWins`. */
export function mergeChanges(...sets: SyncChange[][]): SyncChange[] {
  const byKey = new Map<string, SyncChange>();
  for (const set of sets)
    for (const c of set) {
      const k = changeKey(c);
      if (incomingWins(byKey.get(k) ?? null, c)) byKey.set(k, c);
    }
  return [...byKey.values()];
}
