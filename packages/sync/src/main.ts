// The hosted sync service: accounts plus /api/sync.  `bun run sync` (dev: http://localhost:4400)
//
// Environment:
//   SYNC_BASE_URL          public URL (default http://localhost:<port>)
//   SYNC_DB_PATH           SQLite file (default <data dir>/sync.db)
//   BETTER_AUTH_SECRET     required outside development: 32+ random characters
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET   enable Google sign-in
//   SYNC_TRUSTED_ORIGINS   comma-separated extra origins allowed to call the auth API
import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import pages from '../web/index.html';
import { AppAuth } from './app-auth.ts';
import { createApp } from './app.ts';
import { CLIENT_IP_HEADER, createAuth, migrateAuth, type AuthConfig } from './auth.ts';
import { ConsoleMailer } from './mailer.ts';
import { SyncStore } from './store.ts';

const port = Number(process.env.PORT ?? 4400);
const baseURL = process.env.SYNC_BASE_URL ?? `http://localhost:${port}`;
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
db.run('PRAGMA busy_timeout = 2000');

const google =
  process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
    ? { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET }
    : undefined;
const config: AuthConfig = {
  db,
  baseURL,
  secret,
  mailer: new ConsoleMailer(), // TODO: a real email provider before launch
  google,
  trustedOrigins: process.env.SYNC_TRUSTED_ORIGINS?.split(',').filter(Boolean),
};
await migrateAuth(config);
const auth = createAuth(config);
const app = createApp(auth, new SyncStore(db), new AppAuth(db, auth), { google: !!google });

// Behind Fly's proxy the client address is in Fly-Client-IP (set by Fly); otherwise it's the
// connection's. Either way it replaces any client-supplied value, so rate limits can't be dodged.
const behindFly = !!process.env.FLY_APP_NAME;
const server = Bun.serve({
  port,
  // The account pages (bundled by Bun from web/index.html); everything else goes to the API.
  routes: { '/': pages, '/account': pages, '/app-login': pages, '/reset-password': pages },
  fetch(req, srv) {
    const ip = behindFly ? req.headers.get('fly-client-ip') : srv.requestIP(req)?.address;
    const headers = new Headers(req.headers);
    headers.delete(CLIENT_IP_HEADER);
    if (ip) headers.set(CLIENT_IP_HEADER, ip);
    return app(new Request(req, { headers }));
  },
});
console.log(`sync service at ${baseURL} (port ${server.port}); Google sign-in ${google ? 'on' : 'off (set GOOGLE_CLIENT_ID/SECRET)'}`);
