// The hosted server: the website, accounts, and /api/sync for devices.  `bun run sync` (dev: http://localhost:4400)
//
// Environment:
//   SYNC_BASE_URL          public URL (default: https://<app>.fly.dev on Fly, else http://localhost:<port>)
//   SYNC_DB_PATH           SQLite file (default <data dir>/sync.db)
//   CACHE_DB_PATH          downloaded games and profiles, never backed up (default cache.db next to it)
//   PUZZLES_DB_PATH        puzzles, from `bun run web-puzzles` (default: .data/web-puzzles.db, else .data/puzzles.db)
//   BETTER_AUTH_SECRET     required outside development: 32+ random characters
//   RESEND_API_KEY         sends email with Resend; required outside development
//   EMAIL_FROM             sender, e.g. "Postblunder <accounts@example.com>"; required outside development
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET   enable Google sign-in
//   SYNC_TRUSTED_ORIGINS   comma-separated extra origins allowed to call the auth API
import { APP_NAME } from '@app/core';
import { WEB_DIST } from '@app/server/src/api.ts';
import { loadOpenings } from '@app/server/src/book.ts';
import { ChessComSource } from '@app/server/src/chesscom.ts';
import { GameSummaries, HttpCache, openDb } from '@app/server/src/db.ts';
import { LichessExplorer } from '@app/server/src/explorer.ts';
import { PuzzleDb } from '@app/server/src/puzzles.ts';
import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import pages from '../web/index.html';
import { AppAuth } from './app-auth.ts';
import { createApp } from './app.ts';
import { CLIENT_IP_HEADER, createAuth, migrateAuth, type AuthConfig } from './auth.ts';
import { mailerFromEnv } from './mailer.ts';
import { SyncStore } from './store.ts';
import { Guests } from './guests.ts';
import { WebApp } from './static.ts';
import { createWebsite } from './website.ts';

const port = Number(process.env.PORT ?? 4400);
const baseURL = process.env.SYNC_BASE_URL ?? (process.env.FLY_APP_NAME ? `https://${process.env.FLY_APP_NAME}.fly.dev` : `http://localhost:${port}`);
const dev = new URL(baseURL).hostname === 'localhost';
const dbPath = process.env.SYNC_DB_PATH ?? join(import.meta.dir, '..', '..', '..', '.data', 'sync.db');

let secret = process.env.BETTER_AUTH_SECRET ?? '';
if (secret.length < 32) {
  if (!dev) throw new Error('Set BETTER_AUTH_SECRET to at least 32 random characters.');
  secret = 'development-only-secret-do-not-use-in-production';
  console.warn('BETTER_AUTH_SECRET not set: using a development secret.');
}

mkdirSync(dirname(dbPath), { recursive: true });
const db = new Database(dbPath, { create: true });
db.run('PRAGMA journal_mode = WAL');
db.run('PRAGMA busy_timeout = 5000');

const google =
  process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
    ? { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET }
    : undefined;
const { mailer, note: mailNote, testing: emailTesting } = mailerFromEnv(process.env, dev);
const store = new SyncStore(db);
const config: AuthConfig = {
  db,
  baseURL,
  secret,
  mailer,
  onUserDeleted: (id) => store.deleteUser(id),
  google,
  trustedOrigins: process.env.SYNC_TRUSTED_ORIGINS?.split(',').filter(Boolean),
};
await migrateAuth(config);
const auth = createAuth(config);

const HOUR_MS = 60 * 60 * 1000;
/** Downloaded games and profiles kept at most; the oldest go first. */
const MAX_CACHE_BYTES = 1.5 * 1024 ** 3;
const cacheDb = openDb(process.env.CACHE_DB_PATH ?? join(dirname(dbPath), 'cache.db'));
const games = new GameSummaries(cacheDb);
const httpCache = new HttpCache(cacheDb);
const guests = new Guests(db, store, baseURL.startsWith('https:'));
const tidy = () => {
  httpCache.prune(MAX_CACHE_BYTES);
  guests.removeExpired();
};
tidy();
setInterval(tidy, 6 * HOUR_MS).unref();

const dataDir = join(import.meta.dir, '..', '..', '..', '.data');
const puzzlesPath = [process.env.PUZZLES_DB_PATH, join(dataDir, 'web-puzzles.db'), join(dataDir, 'puzzles.db')].find((p) => p && existsSync(p));
const web = new WebApp(WEB_DIST);
const website = createWebsite({
  auth,
  store,
  guests,
  games,
  source: new ChessComSource({ cache: httpCache, userAgent: `${APP_NAME} (website)`, maxWaiting: 60 }),
  explorer: new LichessExplorer({ cache: httpCache, maxWaiting: 30 }),
  openings: await loadOpenings(),
  puzzles: puzzlesPath ? new PuzzleDb(openDb(puzzlesPath)) : null,
  web,
});
// Other addresses that reach this server once it has its own domain.
const { hostname } = new URL(baseURL);
const oldHosts = [`www.${hostname}`, `${process.env.FLY_APP_NAME}.fly.dev`].filter((h) => h !== hostname);
const app = createApp(auth, store, new AppAuth(db, auth), { google: !!google, emailTesting, oldHosts, website });

// Behind Fly's proxy the client address is in Fly-Client-IP (set by Fly); otherwise it's the
// connection's. Either way it replaces any client-supplied value, so rate limits can't be dodged.
const behindFly = !!process.env.FLY_APP_NAME;
const server = Bun.serve({
  port,
  // The account pages (bundled by Bun from web/index.html); everything else goes to the API and the website.
  routes: { '/account': pages, '/app-login': pages, '/reset-password': pages },
  fetch(req, srv) {
    const ip = behindFly ? req.headers.get('fly-client-ip') : srv.requestIP(req)?.address;
    const headers = new Headers(req.headers);
    headers.delete(CLIENT_IP_HEADER);
    if (ip) headers.set(CLIENT_IP_HEADER, ip);
    return app(new Request(req, { headers }));
  },
});
if (!web.built) console.warn('website: not built (run `bun run build`)');
console.log(`puzzles: ${puzzlesPath ?? 'none'}`);
console.log(`website and sync at ${baseURL} (port ${server.port}); Google sign-in ${google ? 'on' : 'off (set GOOGLE_CLIENT_ID/SECRET)'}; email: ${mailNote}`);
