import {
  liveRecords,
  normalizeSaved,
  SavedValidationError,
  type SavedInput,
  type SavedItem,
  type SavedService,
} from '@app/core';
import type { PersonalStore } from './db.ts';
import { BadRequestError, NotFoundError } from './service.ts';

const ID = /^[0-9a-f-]{8,64}$/i;

export class LocalSavedService implements SavedService {
  constructor(
    private store: PersonalStore,
    private now: () => number = Date.now,
  ) {}

  async listSaved(): Promise<SavedItem[]> {
    return liveRecords(this.store.savedItems());
  }

  async getSaved(id: string): Promise<SavedItem> {
    const item = this.store.getSavedItem(id);
    if (!item || item.deletedAt) throw new NotFoundError(`no saved item ${id}`);
    return item;
  }

  async saveItem(input: SavedInput): Promise<SavedItem> {
    if (input.id !== undefined && (typeof input.id !== 'string' || !ID.test(input.id))) throw new BadRequestError('invalid id');
    let clean;
    try {
      clean = normalizeSaved(input);
    } catch (err) {
      if (err instanceof SavedValidationError) throw new BadRequestError(err.message);
      throw err;
    }
    const existing = input.id ? this.store.getSavedItem(input.id) : null;
    const now = this.now();
    // Saving over a deleted item brings it back (same id, new content).
    const item: SavedItem = {
      id: input.id ?? crypto.randomUUID(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: Math.max(now, (existing?.updatedAt ?? 0) + 1),
      ...clean,
    };
    this.store.putSavedItem(item);
    return item;
  }

  async deleteSaved(id: string): Promise<void> {
    const item = this.store.getSavedItem(id);
    if (!item || item.deletedAt) return; // deleting twice is fine
    const now = Math.max(this.now(), item.updatedAt + 1);
    this.store.putSavedItem({ ...item, updatedAt: now, deletedAt: now });
  }
}
