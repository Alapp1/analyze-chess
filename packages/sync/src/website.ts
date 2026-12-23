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
import { ANALYSES_PATH, analysesRoute, MAX_ANALYSIS_BODY_BYTES } from './analyses.ts';
import { CLIENT_IP_HEADER, type Auth } from './auth.ts';
import { MAX_GUEST_RECORDS, type Guests } from './guests.ts';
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

/** Longest request body the website's routes take, other than analyses (the largest is a saved line). */
const MAX_BODY_BYTES = 256 * 1024;

const guestData = (store: SyncStore, guestId: string): GuestData | null => {
  const live = (c: 'puzzle_attempt' | 'rush_run' | 'saved_item' | 'followed_player') => store.records(guestId, c).filter((r) => !r.deleted).length;
  const data = { puzzles: live('puzzle_attempt'), rushRuns: live('rush_run'), saved: live('saved_item'), follows: live('followed_player') };
  return data.puzzles + data.rushRuns + data.saved + data.follows > 0 ? data : null;
};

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
    const forAnalyses = path === ANALYSES_PATH || path.startsWith(`${ANALYSES_PATH}/`);
    const changes = req.method !== 'GET' && req.method !== 'HEAD';
    if (changes && req.headers.get('origin') !== origin) return json({ error: 'forbidden' }, 403);
    if (changes) {
      const body = await req.arrayBuffer();
      if (body.byteLength > (forAnalyses ? MAX_ANALYSIS_BODY_BYTES : MAX_BODY_BYTES)) return json({ error: 'request too large' }, 413);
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
      // Pasted games stay in the browser.
      if (forAnalyses) res = await analysesRoute(store, user?.id ?? null, req, path);
      else if (path !== '/api/games/import') res = await handleApi(servicesFor(id, !user), req);
    }
    const answer = res ?? json({ error: 'not found' }, 404);
    // Personal answers must never be kept by a shared cache.
    if (!answer.headers.has('Cache-Control')) answer.headers.set('Cache-Control', 'private, no-store');
    for (const c of cookies) answer.headers.append('Set-Cookie', c);
    return compressed(req, answer);
  };
}
