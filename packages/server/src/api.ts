// HTTP + WebSocket adapter over ReviewService. Binds to 127.0.0.1 only.
//
//   (games routes take ?user=<chess.com username>; default is the settings user)
//   GET  /api/session           → Session            (profile null on first visit)
//   POST /api/session/guest     → Session            (continue without an account)
//   POST /api/session/sign-in   ← { returnTo }       → { url }   (open it: the hosted sign-in page)
//   GET  /auth/callback?code&state                 (the hosted page sends the browser here)
//   POST /api/session/sign-out  → Session            (back to the guest profile)
//   POST /api/session/sync      → Session            (sync now)
//   POST /api/session/import-guest → Session         (copy guest data into the account)
//   GET  /api/settings          → Settings
//   PUT  /api/settings          ← Partial<Settings>  → Settings
//   GET  /api/games/recent      → GameListItem[]     (also starts pre-analysis)
//   GET  /api/months            → ["2026-12", …]     (newest first)
//   GET  /api/games/month/:m    → GameListItem[]     (m = YYYY-MM)
//   POST /api/games/import      ← { pgn }            → { id }
//   GET  /api/games/:id         → GameView           (moves the game to the front of the queue)
//   WS   /api/events            → ReviewEvent stream, plus live eval:
//        client → { type: "live", id, fen } | { type: "live-stop" }
//        server → { type: "live", id, evaluation, final }   (throttled to ~10/s)
//   GET  /api/openings          → OpeningEntry[]     (names and book positions)
//   GET  /api/openings/theory   → OpeningTheoryData  (named lines and theory moves)
//   GET  /api/explorer?fen=     → ExplorerResult     (Lichess Masters; 503 when unavailable)
//   GET  /api/explorer/main-line?fen= → { moves }    (most-played line, standard UCI)
//   GET  /api/puzzles/status    → { count }
//   GET  /api/puzzles/themes    → string[]
//   GET  /api/puzzles/next?rating=&mode=&theme=&exclude=a,b  → Puzzle
//   GET  /api/puzzles/profile   → PuzzleProfile
//   POST /api/puzzles/attempts  ← { id?, puzzleId, mode, solved }  → PuzzleProfile
//   GET  /api/puzzles/:id       → Puzzle
//   POST /api/rush/runs         ← { id?, mode, score, missed }     → { best, isBest }
//   GET  /api/rush/stats        → { best, recent }
//   GET    /api/saved           → SavedItem[]        (not deleted, newest first)
//   GET    /api/saved/:id       → SavedItem
//   PUT    /api/saved/:id       ← SavedInput         → SavedItem   (create or update; client id)
//   DELETE /api/saved/:id       → { ok: true }       (tombstone)
//   GET    /api/players/following        → FollowingEntry[]
//   GET    /api/players/followed-names   → string[]
//   PUT    /api/players/following/:u     → FollowedPlayer
//   DELETE /api/players/following/:u     → { ok: true }
//   GET    /api/players/feed             → Feed
//   POST   /api/players/feed/seen        → { ok: true }
//   GET    /api/players/opponents        → OpponentStat[]
//   GET    /api/player/:u                → PlayerProfile
//   GET    /api/player/:u/head-to-head   → GameListItem[]
//   anything else               → the built web app (packages/web/dist), with SPA fallback
import { positionFromFen, SyncValidationError } from '@app/core';
import type { ExplorerService, PlayersService, SessionService, PositionEval, PuzzleMode, PuzzleService, ReviewEvent, ReviewService, SavedService } from '@app/core';
import type { Server, ServerWebSocket } from 'bun';
import { existsSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { ChessComError } from './chesscom.ts';
import { ExplorerUnavailableError } from './explorer.ts';
import { SignInError } from './profiles.ts';
import { PuzzlesNotImportedError } from './puzzle-service.ts';
import { BadRequestError, NotFoundError } from './service.ts';

export const WEB_DIST = join(import.meta.dir, '..', '..', 'web', 'dist');
const TOPIC = 'events';
const LIVE_THROTTLE_MS = 100;

interface SocketData {
  stopLive?: () => void;
}

/** Starts (or replaces) this socket's live eval, throttling partial updates. */
function startLive(service: ReviewService, ws: ServerWebSocket<SocketData>, id: unknown, fen: unknown): void {
  ws.data.stopLive?.();
  if (typeof fen !== 'string') return;
  let lastSent = 0;
  let pending: ReturnType<typeof setTimeout> | null = null;
  let latest: PositionEval | null = null;
  let stopped = false;
  const send = (evaluation: PositionEval, final: boolean) => {
    if (stopped) return;
    lastSent = Date.now();
    ws.send(JSON.stringify({ type: 'live', id, evaluation, final }));
  };
  try {
    const stopSearch = service.liveEval(fen, (evaluation, final) => {
      if (final) {
        if (pending) clearTimeout(pending);
        pending = null;
        return send(evaluation, true);
      }
      latest = evaluation;
      const wait = LIVE_THROTTLE_MS - (Date.now() - lastSent);
      if (wait <= 0) return send(evaluation, false);
      pending ??= setTimeout(() => {
        pending = null;
        if (latest) send(latest, false);
      }, wait);
    });
    ws.data.stopLive = () => {
      stopped = true;
      if (pending) clearTimeout(pending);
      stopSearch();
    };
  } catch {
    ws.send(JSON.stringify({ type: 'live', id, error: 'invalid position' }));
  }
}

/** True if `fen` is a legal position. */
function safeFen(fen: string): boolean {
  try {
    positionFromFen(fen);
    return true;
  } catch {
    return false;
  }
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

export function errorResponse(err: unknown): Response {
  if (err instanceof BadRequestError) return json({ error: err.message }, 400);
  if (err instanceof NotFoundError) return json({ error: err.message }, 404);
  if (err instanceof PuzzlesNotImportedError) return json({ error: err.message }, 503);
  if (err instanceof ChessComError) return json({ error: err.message }, err.status);
  if (err instanceof ExplorerUnavailableError) return json({ error: err.message }, 503);
  if (err instanceof SignInError) return json({ error: err.message }, 400);
  if (err instanceof SyncValidationError) return json({ error: 'That’s too large to save.' }, 400);
  console.error(err);
  return json({ error: err instanceof Error ? err.message : 'internal error' }, 500);
}

async function serveStatic(pathname: string, dist: string): Promise<Response> {
  if (!existsSync(dist)) {
    return new Response('Web app not built. Run `bun run build`, or use `bun run dev` for development.', { status: 404 });
  }
  const rel = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
  const file = Bun.file(join(dist, rel));
  if (rel !== '/' && (await file.exists())) {
    // Built files have a hash of their contents in the name, so a copy never goes stale.
    return new Response(file, rel.startsWith('/assets/') ? { headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } } : undefined);
  }
  return new Response(Bun.file(join(dist, 'index.html'))); // client-side routing
}

export interface ServeOptions {
  port?: number;
  hostname?: string;
  webDist?: string;
  puzzles?: PuzzleService;
  saved?: SavedService;
  players?: PlayersService;
  session?: SessionService;
  explorer?: ExplorerService;
  /** Finishes a browser sign-in (GET /auth/callback); returns where to send the browser. */
  authCallback?: (params: URLSearchParams) => Promise<string>;
}

async function playersRoute(players: PlayersService, req: Request, path: string): Promise<Response | null> {
  const get = req.method === 'GET';
  if (path === '/api/players/following' && get) return json(await players.following());
  if (path === '/api/players/followed-names' && get) return json(await players.followedNames());
  if (path === '/api/players/feed' && get) return json(await players.feed());
  if (path === '/api/players/feed/seen' && req.method === 'POST') {
    await players.markFeedSeen();
    return json({ ok: true });
  }
  if (path === '/api/players/opponents' && get) return json(await players.recentOpponents());
  const follow = path.match(/^\/api\/players\/following\/([^/]+)$/);
  if (follow) {
    const u = decodeURIComponent(follow[1]!);
    if (req.method === 'PUT') return json(await players.follow(u));
    if (req.method === 'DELETE') {
      await players.unfollow(u);
      return json({ ok: true });
    }
  }
  const h2h = path.match(/^\/api\/player\/([^/]+)\/head-to-head$/);
  if (h2h && get) return json(await players.headToHead(decodeURIComponent(h2h[1]!)));
  const profile = path.match(/^\/api\/player\/([^/]+)$/);
  if (profile && get) return json(await players.profile(decodeURIComponent(profile[1]!)));
  return null;
}

export async function sessionRoute(session: SessionService, req: Request, path: string): Promise<Response | null> {
  if (path === '/api/session' && req.method === 'GET') return json(await session.session());
  if (req.method !== 'POST') return null;
  if (path === '/api/session/guest') return json(await session.continueAsGuest());
  if (path === '/api/session/sign-in') {
    const body = ((await req.json().catch(() => null)) ?? {}) as { returnTo?: string };
    return json(await session.signIn(body.returnTo ?? ''));
  }
  if (path === '/api/session/sign-out') return json(await session.signOut());
  if (path === '/api/session/sync') return json(await session.syncNow());
  if (path === '/api/session/import-guest') return json(await session.importGuestData());
  return null;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function savedRoute(saved: SavedService, req: Request, path: string): Promise<Response | null> {
  if (path === '/api/saved' && req.method === 'GET') return json(await saved.listSaved());
  const m = path.match(/^\/api\/saved\/([^/]+)$/);
  if (!m) return null;
  const id = decodeURIComponent(m[1]!);
  if (req.method === 'GET') return json(await saved.getSaved(id));
  if (req.method === 'PUT') {
    const body = (await req.json().catch(() => ({}))) as object;
    return json(await saved.saveItem({ ...body, id } as never));
  }
  if (req.method === 'DELETE') {
    await saved.deleteSaved(id);
    return json({ ok: true });
  }
  return null;
}

/** Puzzle and rush routes; returns null if the path isn't one of them. */
async function puzzleRoute(puzzles: PuzzleService, req: Request, path: string, url: URL): Promise<Response | null> {
  // Untrusted JSON: the service validates every field.
  const body = async () => (await req.json().catch(() => ({}))) as never;
  if (req.method === 'GET') {
    if (path === '/api/puzzles/status') return json(await puzzles.puzzleStatus());
    if (path === '/api/puzzles/themes') return json(await puzzles.themes());
    if (path === '/api/puzzles/profile') return json(await puzzles.profile());
    if (path === '/api/rush/stats') return json(await puzzles.rushStats());
    if (path === '/api/puzzles/next') {
      const q = url.searchParams;
      return json(
        await puzzles.nextPuzzle({
          rating: Number(q.get('rating') ?? NaN),
          mode: (q.get('mode') ?? 'normal') as PuzzleMode,
          theme: q.get('theme') || undefined,
          exclude: q.get('exclude')?.split(',').filter(Boolean),
        }),
      );
    }
    const m = path.match(/^\/api\/puzzles\/([A-Za-z0-9]+)$/);
    if (m) return json(await puzzles.getPuzzle(m[1]!));
  }
  if (req.method === 'POST') {
    if (path === '/api/puzzles/attempts') return json(await puzzles.recordAttempt(await body()));
    if (path === '/api/rush/runs') return json(await puzzles.saveRushRun(await body()));
  }
  return null;
}

export interface ApiServices {
  review: ReviewService;
  puzzles?: PuzzleService;
  saved?: SavedService;
  players?: PlayersService;
  explorer?: ExplorerService;
}

/**
 * The routes for one person's services (everything but sessions, the event socket and static files).
 * Null if the path isn't one of them; failures become error responses. Also used by the website.
 */
export async function handleApi(services: ApiServices, req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const path = url.pathname;
  const { review } = services;
  try {
    if (path === '/api/settings') {
      if (req.method === 'GET') return json(await review.getSettings());
      if (req.method === 'PUT') return json(await review.saveSettings((await req.json()) as object));
      return json({ error: 'method not allowed' }, 405);
    }
    const user = url.searchParams.get('user') ?? undefined;
    if (path === '/api/games/recent' && req.method === 'GET') return json(await review.recentGames(user));
    if (path === '/api/months' && req.method === 'GET') return json(await review.months(user));
    if (path === '/api/openings' && req.method === 'GET') {
      const res = json(await review.openingBook());
      res.headers.set('Cache-Control', 'max-age=3600');
      return res;
    }
    if (services.explorer && (path === '/api/explorer' || path === '/api/explorer/main-line') && req.method === 'GET') {
      const fen = url.searchParams.get('fen') ?? '';
      if (!safeFen(fen)) return json({ error: 'invalid position' }, 400);
      return json(path === '/api/explorer' ? await services.explorer.masters(fen) : { moves: await services.explorer.mainLine(fen) });
    }
    if (path === '/api/openings/theory' && req.method === 'GET') {
      const res = json(await review.openingTheory());
      res.headers.set('Cache-Control', 'max-age=3600');
      return res;
    }
    const month = path.match(/^\/api\/games\/month\/(\d{4}-\d{2})$/);
    if (month && req.method === 'GET') return json(await review.monthGames(month[1]!, user));
    if (path === '/api/games/import' && req.method === 'POST') {
      const body = (await req.json().catch(() => ({}))) as { pgn?: string };
      return json(await review.importPgn(body.pgn ?? ''));
    }
    const m = path.match(/^\/api\/games\/([^/]+)$/);
    if (m && req.method === 'GET') {
      const id = decodeURIComponent(m[1]!);
      return json(await (url.searchParams.has('peek') ? review.peekGame(id) : review.openGame(id)));
    }
    if (services.puzzles && (path.startsWith('/api/puzzles') || path.startsWith('/api/rush'))) {
      const res = await puzzleRoute(services.puzzles, req, path, url);
      if (res) return res;
    }
    if (services.saved && path.startsWith('/api/saved')) {
      const res = await savedRoute(services.saved, req, path);
      if (res) return res;
    }
    if (services.players && path.startsWith('/api/player')) {
      const res = await playersRoute(services.players, req, path);
      if (res) return res;
    }
    return null;
  } catch (err) {
    return errorResponse(err);
  }
}

export function startServer(service: ReviewService, opts: ServeOptions = {}): { server: Server<SocketData>; stop: () => void } {
  const dist = opts.webDist ?? WEB_DIST;
  const server = Bun.serve<SocketData>({
    hostname: opts.hostname ?? '127.0.0.1',
    port: opts.port ?? 4321,
    async fetch(req, srv) {
      const url = new URL(req.url);
      const path = url.pathname;
      try {
        if (path === '/api/events') {
          return srv.upgrade(req, { data: {} }) ? undefined : json({ error: 'expected a WebSocket' }, 400);
        }
        if (opts.session && path.startsWith('/api/session')) {
          const res = await sessionRoute(opts.session, req, path);
          if (res) return res;
        }
        if (opts.authCallback && path === '/auth/callback' && req.method === 'GET') {
          try {
            return Response.redirect(await opts.authCallback(url.searchParams), 302);
          } catch (err) {
            const message = err instanceof Error ? err.message : 'Signing in failed.';
            return new Response(`<!doctype html><meta charset="utf-8"><title>Sign-in failed</title><p>${escapeHtml(message)}</p><p><a href="/settings">Back to Settings</a></p>`, {
              status: 400,
              headers: { 'Content-Type': 'text/html; charset=utf-8' },
            });
          }
        }
        const res = await handleApi({ ...opts, review: service }, req);
        if (res) return res;
        if (path.startsWith('/api/')) return json({ error: 'not found' }, 404);
        return serveStatic(path, dist);
      } catch (err) {
        return errorResponse(err);
      }
    },
    websocket: {
      open(ws) {
        ws.subscribe(TOPIC);
      },
      message(ws, raw) {
        let msg: { type?: string; id?: unknown; fen?: unknown };
        try {
          msg = JSON.parse(String(raw));
        } catch {
          return;
        }
        if (msg.type === 'live') startLive(service, ws, msg.id, msg.fen);
        else if (msg.type === 'live-stop') {
          ws.data.stopLive?.();
          ws.data.stopLive = undefined;
        }
      },
      close(ws) {
        ws.data.stopLive?.();
        ws.unsubscribe(TOPIC);
      },
    },
  });
  const unsubscribe = service.subscribe((e: ReviewEvent) => server.publish(TOPIC, JSON.stringify(e)));
  return {
    server,
    stop: () => {
      unsubscribe();
      server.stop(true);
    },
  };
}
