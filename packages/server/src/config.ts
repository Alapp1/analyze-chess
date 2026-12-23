import { join } from 'node:path';

/** Where the SQLite databases live. Override with CHESS_DATA_DIR. */
export const DATA_DIR = process.env.CHESS_DATA_DIR ?? join(import.meta.dir, '..', '..', '..', '.data');

/** The app database (analyses, settings, user data). Name-neutral so renaming the app never moves it. */
export const APP_DB_PATH = join(DATA_DIR, 'app.db');

/** The website, which has the accounts. Override with SYNC_URL, for example http://localhost:4400 for `bun run sync`. */
export const SYNC_URL = (process.env.SYNC_URL ?? 'https://postgambit.fly.dev').replace(/\/+$/, '');
