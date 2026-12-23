import { existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';

/** Where the SQLite databases live. Override with CHESS_DATA_DIR. */
export const DATA_DIR = process.env.CHESS_DATA_DIR ?? join(import.meta.dir, '..', '..', '..', '.data');

/** The app database (analyses, settings, user data). Name-neutral so renaming the app never moves it. */
export const APP_DB_PATH = join(DATA_DIR, 'app.db');

/** One-time move of the database from its pre-rename name. Call before opening APP_DB_PATH. */
export function migrateLegacyDb(): void {
  const legacy = join(DATA_DIR, 'premium-chess.db');
  if (!existsSync(legacy) || existsSync(APP_DB_PATH)) return;
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(legacy + suffix)) renameSync(legacy + suffix, APP_DB_PATH + suffix);
  }
}

/** The hosted accounts and sync service. Override with SYNC_URL (the development server is `bun run sync`). */
export const SYNC_URL = (process.env.SYNC_URL ?? 'http://localhost:4400').replace(/\/+$/, '');
