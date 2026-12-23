// HTTP + WebSocket adapter over ReviewService. Binds to 127.0.0.1 only.
//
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
//   anything else               → the built web app (packages/web/dist), with SPA fallback
import type { PositionEval, PuzzleMode, PuzzleService, ReviewEvent, ReviewService, SavedService } from '@app/core';
import type { Server, ServerWebSocket } from 'bun';
import { existsSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { ChessComError } from './chesscom.ts';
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

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

function errorResponse(err: unknown): Response {
  if (err instanceof BadRequestError) return json({ error: err.message }, 400);
  if (err instanceof NotFoundError) return json({ error: err.message }, 404);
  if (err instanceof PuzzlesNotImportedError) return json({ error: err.message }, 503);
  if (err instanceof ChessComError) return json({ error: err.message }, err.status);
  console.error(err);
  return json({ error: err instanceof Error ? err.message : 'internal error' }, 500);
}

async function serveStatic(pathname: string, dist: string): Promise<Response> {
  if (!existsSync(dist)) {
    return new Response('Web app not built. Run `bun run build`, or use `bun run dev` for development.', { status: 404 });
  }
  const rel = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
  const file = Bun.file(join(dist, rel));
  if (rel !== '/' && (await file.exists())) return new Response(file);
  return new Response(Bun.file(join(dist, 'index.html'))); // client-side routing
}

export interface ServeOptions {
  port?: number;
  hostname?: string;
  webDist?: string;
  puzzles?: PuzzleService;
  saved?: SavedService;
}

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
        if (path === '/api/settings') {
          if (req.method === 'GET') return json(await service.getSettings());
          if (req.method === 'PUT') return json(await service.saveSettings((await req.json()) as object));
          return json({ error: 'method not allowed' }, 405);
        }
        if (path === '/api/games/recent' && req.method === 'GET') return json(await service.recentGames());
        if (path === '/api/months' && req.method === 'GET') return json(await service.months());
        if (path === '/api/openings' && req.method === 'GET') {
          const res = json(await service.openingBook());
          res.headers.set('Cache-Control', 'max-age=3600');
          return res;
        }
        const month = path.match(/^\/api\/games\/month\/(\d{4}-\d{2})$/);
        if (month && req.method === 'GET') return json(await service.monthGames(month[1]!));
        if (path === '/api/games/import' && req.method === 'POST') {
          const body = (await req.json().catch(() => ({}))) as { pgn?: string };
          return json(await service.importPgn(body.pgn ?? ''));
        }
        const m = path.match(/^\/api\/games\/([^/]+)$/);
        if (m && req.method === 'GET') return json(await service.openGame(decodeURIComponent(m[1]!)));
        if (opts.puzzles && (path.startsWith('/api/puzzles') || path.startsWith('/api/rush'))) {
          const res = await puzzleRoute(opts.puzzles, req, path, url);
          if (res) return res;
        }
        if (opts.saved && path.startsWith('/api/saved')) {
          const res = await savedRoute(opts.saved, req, path);
          if (res) return res;
        }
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
