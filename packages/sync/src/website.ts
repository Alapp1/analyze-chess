// The website: the same API the local app serves, for whoever is signed in (or a guest), and the
// built web app. There's no engine here: visitors' browsers do the analysis.
import {
  createGameNamer,
  type ExplorerService,
  type GameSource,
  type GuestData,
  type PlayerSource,
  type Session,
  type SessionService,
} from '@app/core';
import { handleApi, json, sessionRoute } from '@app/server/src/api.ts';
import type { LoadedOpenings } from '@app/server/src/book.ts';
import type { GameSummaries } from '@app/server/src/db.ts';
import { LocalPlayersService } from '@app/server/src/players-service.ts';
import { LocalPuzzleService } from '@app/server/src/puzzle-service.ts';
import type { PuzzleDb } from '@app/server/src/puzzles.ts';
import { LocalSavedService } from '@app/server/src/saved-service.ts';
import { LocalReviewService } from '@app/server/src/service.ts';
import { CLIENT_IP_HEADER, type Auth } from './auth.ts';
import { MAX_GUEST_RECORDS, type Guests } from './guests.ts';
import { KEPT_KINDS, MAX_KEPT_KEY_LENGTH, MAX_KEPT_VALUE_BYTES, type KeptKind } from './kept.ts';
import { RateLimiter } from './rate-limit.ts';
import { RecordStore } from './record-store.ts';
import { compressed, type WebApp } from './static.ts';
import type { SyncStore } from './store.ts';

export interface WebsiteDeps {
  auth: Auth;
  store: SyncStore;
  guests: Guests;
  games: GameSummaries;
  source: GameSource & PlayerSource;
  explorer: ExplorerService;
  openings: LoadedOpenings;
  puzzles: PuzzleDb | null;
  web: WebApp;
  /** Turn off rate limiting (tests). */
  rateLimit?: boolean;
}

/** Longest request body the website's own routes take (the largest is a saved line). */
const MAX_BODY_BYTES = 256 * 1024;

const guestData = (store: SyncStore, guestId: string): GuestData | null => {
  const live = (c: 'puzzle_attempt' | 'rush_run' | 'saved_item' | 'followed_player') => store.records(guestId, c).filter((r) => !r.deleted).length;
  const data = { puzzles: live('puzzle_attempt'), rushRuns: live('rush_run'), saved: live('saved_item'), follows: live('followed_player') };
  return data.puzzles + data.rushRuns + data.saved + data.follows > 0 ? data : null;
};

/**
 * What an account keeps for the web app (kept.ts):
 *   GET /api/kept/accuracy      → every accuracy, by key
 *   GET /api/kept/:kind/:key    → { value }   (null if there's none)
 *   PUT /api/kept/:kind/:key?at=<when it was made, ms>   ← the value
 */
async function keptRoute(store: SyncStore, userId: string, req: Request, url: URL): Promise<Response | null> {
  const [kind, encoded, ...rest] = url.pathname.slice('/api/kept/'.length).split('/') as [KeptKind, string?, ...string[]];
  if (!KEPT_KINDS.includes(kind) || rest.length) return null;
  if (!encoded) return kind === 'accuracy' && req.method === 'GET' ? json(store.kept.all(userId, kind)) : null;
  let key: string;
  try {
    key = decodeURIComponent(encoded);
  } catch {
    return json({ error: 'invalid key' }, 400);
  }
  if (key.length > MAX_KEPT_KEY_LENGTH) return json({ error: 'invalid key' }, 400);
  if (req.method === 'GET') return json({ value: store.kept.get(userId, kind, key) });
  if (req.method !== 'PUT') return null;
  const value: unknown = await req.json().catch(() => undefined);
  const at = Number(url.searchParams.get('at') ?? Date.now());
  if (value === undefined || !Number.isSafeInteger(at) || at < 0) return json({ error: 'invalid value' }, 400);
  store.keep(userId, kind, key, value, at);
  return json({ ok: true });
}

export function createWebsite(deps: WebsiteDeps): (req: Request) => Promise<Response> {
  const { auth, store, guests, openings } = deps;
  const origin = new URL(auth.options.baseURL).origin;
  const nameOpening = createGameNamer(openings);
  const requests = new RateLimiter(300, 5);
  const newGuests = new RateLimiter(20, 20 / 3600);
  // The same for everyone and large, so kept ready to send.
  const shared = new Map<string, Uint8Array<ArrayBuffer>>([
    ['/api/openings', Bun.gzipSync(JSON.stringify(openings.entries))],
    ['/api/openings/theory', Bun.gzipSync(JSON.stringify(openings.theory))],
  ]);

  function servicesFor(userId: string, isGuest: boolean) {
    const personal = new RecordStore(store, userId, deps.games, isGuest ? MAX_GUEST_RECORDS : undefined);
    const review = new LocalReviewService({ source: deps.source, store: personal, openings, nameOpening });
    return {
      review,
      players: new LocalPlayersService({ source: deps.source, store: personal, review }),
      puzzles: new LocalPuzzleService(deps.puzzles, personal),
      saved: new LocalSavedService(personal),
      explorer: deps.explorer,
    };
  }

  return async function fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    if (!path.startsWith('/api/')) return req.method === 'GET' || req.method === 'HEAD' ? deps.web.serve(req) : json({ error: 'not found' }, 404);

    const ip = req.headers.get(CLIENT_IP_HEADER) ?? 'unknown';
    if (deps.rateLimit !== false && !requests.take(ip)) return json({ error: 'Too many requests. Wait a few seconds and try again.' }, 429);
    // Signed in by cookie: only the website's own pages may change anything (blocks cross-site requests).
    const changes = req.method !== 'GET' && req.method !== 'HEAD';
    if (changes && req.headers.get('origin') !== origin) return json({ error: 'forbidden' }, 403);
    if (changes) {
      const body = await req.arrayBuffer();
      if (body.byteLength > (path.startsWith('/api/kept/') ? MAX_KEPT_VALUE_BYTES : MAX_BODY_BYTES)) return json({ error: 'request too large' }, 413);
      req = new Request(req.url, { method: req.method, headers: req.headers, ...(body.byteLength && { body }) });
    }

    const ready = shared.get(path);
    if (ready && !changes) {
      const gzip = /\bgzip\b/.test(req.headers.get('accept-encoding') ?? '');
      return new Response(gzip ? ready : Bun.gunzipSync(ready), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600', Vary: 'Accept-Encoding', ...(gzip && { 'Content-Encoding': 'gzip' }) },
      });
    }

    const cookies: string[] = [];
    // `returnHeaders` carries the renewed session cookie, which keeps regular visitors signed in.
    const signedIn = await auth.api.getSession({ headers: req.headers, returnHeaders: true });
    cookies.push(...signedIn.headers.getSetCookie());
    let user = signedIn.response?.user ?? null;
    let guest = guests.find(req);
    if (guest?.cookie) cookies.push(guest.cookie);

    const session: SessionService = {
      async session(): Promise<Session> {
        if (user) {
          return {
            profile: { id: user.id, kind: 'account', name: user.email },
            account: { email: user.email, name: user.name, sync: { state: 'off' }, manageUrl: `${origin}/account` },
            guestData: guest && guestData(store, guest.id),
          };
        }
        return { profile: guest && { id: guest.id.slice(0, 22), kind: 'guest', name: 'Guest' } };
      },
      async continueAsGuest() {
        if (!user && !guest) {
          guest = guests.create();
          cookies.push(guest.cookie!);
        }
        return session.session();
      },
      async signIn() {
        return { url: `${origin}/account?next=/settings%3Faccount%3Dconnected` };
      },
      async signOut() {
        const { headers } = await auth.api.signOut({ headers: req.headers, returnHeaders: true });
        cookies.push(...headers.getSetCookie());
        user = null;
        return session.session();
      },
      syncNow: () => session.session(),
      /** Moves the guest's data into the account. */
      async importGuestData() {
        if (user && guest) {
          const id = guest.id;
          for (const c of ['puzzle_attempt', 'rush_run', 'saved_item', 'followed_player'] as const) {
            const records = store.records(id, c);
            for (let i = 0; i < records.length; i += 500) store.put(user.id, records.slice(i, i + 500));
          }
          cookies.push(guests.remove(id));
          guest = null;
        }
        return session.session();
      },
    };

    let res: Response | null = null;
    if (path.startsWith('/api/session')) {
      if (path === '/api/session/guest' && changes && !user && !guest && deps.rateLimit !== false && !newGuests.take(ip)) {
        return json({ error: 'Too many new visitors from this network. Try again later, or sign in.' }, 429);
      }
      res = await sessionRoute(session, req, path);
    } else {
      const id = user?.id ?? guest?.id;
      if (!id) return json({ error: 'sign in required' }, 401);
      if (path.startsWith('/api/kept/')) res = user ? await keptRoute(store, user.id, req, url) : json({ error: 'sign in required' }, 401);
      // Pasted games are read in the browser; the server only keeps them for accounts, above.
      else if (path !== '/api/games/import') res = await handleApi(servicesFor(id, !user), req);
    }
    const answer = res ?? json({ error: 'not found' }, 404);
    // Personal answers must never be kept by a shared cache.
    if (!answer.headers.has('Cache-Control')) answer.headers.set('Cache-Control', 'private, no-store');
    for (const c of cookies) answer.headers.append('Set-Cookie', c);
    return compressed(req, answer);
  };
}
