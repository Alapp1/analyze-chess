import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { AnalysisScheduler, NO_BOOK, type GameListItem, type GameView, type ReviewEvent } from '@app/core';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/api.ts';
import { SqliteAnalysisCache } from '../src/cache/sqlite.ts';
import { toSummary } from '../src/chesscom.ts';
import { AppStore, openDb } from '../src/db.ts';
import { LocalPuzzleService } from '../src/puzzle-service.ts';
import { importPuzzles, PuzzleDb, streamLines } from '../src/puzzles.ts';
import { LocalReviewService } from '../src/service.ts';
import { FakeEngine } from '../../core/test/helpers.ts';
import { ccGame } from './fixtures.ts';

let base: string;
let stop: () => void;
let scheduler: AnalysisScheduler;

beforeAll(async () => {
  const db = openDb(':memory:');
  const cache = new SqliteAnalysisCache(db);
  const store = new AppStore(db);
  scheduler = new AnalysisScheduler({ engine: new FakeEngine(), cache, isBook: NO_BOOK }, { nodes: 1, multiPv: 2 });
  const games = [0, 1, 2].map((i) => ({ ...toSummary(ccGame({ end: 3000 - i }))!, id: `g${i}` }));
  const source = { recentGames: async () => games, months: async () => ['2026-12'], monthGames: async () => games };
  const service = new LocalReviewService({ source, scheduler, store });

  const dist = mkdtempSync(join(tmpdir(), 'web-dist-'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>app</title>');
  writeFileSync(join(dist, 'app.js'), 'console.log(1)');
  mkdirSync(join(dist, 'assets'));
  writeFileSync(join(dist, 'assets', 'index-abc.js'), 'console.log(2)');

  const puzzleDb = openDb(':memory:');
  await importPuzzles(puzzleDb, streamLines(Bun.file(join(import.meta.dir, 'fixtures', 'puzzles.csv')).stream()), { minPopularity: -100 });
  const puzzles = new LocalPuzzleService(new PuzzleDb(puzzleDb), store);

  const s = startServer(service, { port: 0, webDist: dist, puzzles });
  base = `http://127.0.0.1:${s.server.port}`;
  stop = s.stop;
});

afterAll(() => stop?.());

describe('API', () => {
  test('built files are cached for good; pages and other files are not', async () => {
    const cache = async (path: string) => (await fetch(base + path)).headers.get('cache-control');
    expect(await cache('/assets/index-abc.js')).toContain('immutable');
    for (const path of ['/', '/openings', '/app.js', '/assets/gone.js']) expect(await cache(path)).toBeNull();
  });
  test('settings round trip', async () => {
    expect(await (await fetch(`${base}/api/settings`)).json()).toEqual({ username: null, preAnalyzeCount: 5 });
    const res = await fetch(`${base}/api/settings`, { method: 'PUT', body: JSON.stringify({ username: 'Me', preAnalyzeCount: 1 }) });
    expect(await res.json()).toEqual({ username: 'Me', preAnalyzeCount: 1 });
  });

  test('bad input is a 400 with a message', async () => {
    const res = await fetch(`${base}/api/settings`, { method: 'PUT', body: JSON.stringify({ username: 'no spaces allowed' }) });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid chess.com username' });
  });

  test('recent games, then open one and receive its analysis over the WebSocket', async () => {
    const list = (await (await fetch(`${base}/api/games/recent`)).json()) as GameListItem[];
    expect(list.map((g) => g.summary.id)).toEqual(['g0', 'g1', 'g2']);
    await scheduler.idle();

    const ws = new WebSocket(`${base.replace('http', 'ws')}/api/events`);
    await new Promise((r) => (ws.onopen = r));
    const events: ReviewEvent[] = [];
    const done = new Promise<void>((resolve) => {
      ws.onmessage = (m) => {
        const e = JSON.parse(String(m.data)) as ReviewEvent;
        events.push(e);
        if (e.type === 'done' && e.gameId === 'g2') resolve();
      };
    });

    const view = (await (await fetch(`${base}/api/games/g2`)).json()) as GameView;
    expect(view.summary.id).toBe('g2');
    expect(view.game.moves.length).toBeGreaterThan(0);
    await done;
    ws.close();
    expect(events.some((e) => e.type === 'progress' && e.gameId === 'g2')).toBe(true);

    const reopened = (await (await fetch(`${base}/api/games/g2`)).json()) as GameView;
    expect(reopened.analysis?.moves.length).toBe(view.game.moves.length);
  });

  test('months and month games', async () => {
    expect(await (await fetch(`${base}/api/months`)).json()).toEqual(['2026-12']);
    const items = (await (await fetch(`${base}/api/games/month/2026-12`)).json()) as GameListItem[];
    expect(items.length).toBe(3);
    expect((await fetch(`${base}/api/games/month/december`)).status).toBe(404);
  });

  test('import a PGN, then open it', async () => {
    const res = await fetch(`${base}/api/games/import`, { method: 'POST', body: JSON.stringify({ pgn: '1. d4 d5 2. c4 *' }) });
    const { id } = (await res.json()) as { id: string };
    expect(((await (await fetch(`${base}/api/games/${id}`)).json()) as GameView).game.moves.length).toBe(3);
    const bad = await fetch(`${base}/api/games/import`, { method: 'POST', body: JSON.stringify({ pgn: '1. e4 e5 2. Ke3' }) });
    expect(bad.status).toBe(400);
  });

  test('live eval over the WebSocket', async () => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/api/events`);
    await new Promise((r) => (ws.onopen = r));
    const final = new Promise<{ id: number; evaluation: { fen: string; lines: unknown[] } }>((resolve) => {
      ws.onmessage = (m) => {
        const e = JSON.parse(String(m.data));
        if (e.type === 'live' && e.final) resolve(e);
      };
    });
    const fen = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1';
    ws.send(JSON.stringify({ type: 'live', id: 7, fen }));
    const e = await final;
    ws.close();
    expect(e.id).toBe(7);
    expect(e.evaluation.fen).toBe(fen);
    expect(e.evaluation.lines.length).toBeGreaterThan(0);
  });

  test('live eval of an invalid FEN reports an error instead of crashing', async () => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/api/events`);
    await new Promise((r) => (ws.onopen = r));
    const reply = new Promise<{ error?: string }>((resolve) => {
      ws.onmessage = (m) => {
        const e = JSON.parse(String(m.data));
        if (e.type === 'live') resolve(e);
      };
    });
    ws.send(JSON.stringify({ type: 'live', id: 1, fen: 'not a fen' }));
    expect((await reply).error).toBe('invalid position');
    ws.close();
  });

  test('puzzles: status, next, attempt, profile', async () => {
    expect(await (await fetch(`${base}/api/puzzles/status`)).json()).toEqual({ count: 30 });
    expect(await (await fetch(`${base}/api/puzzles/themes`)).json()).toContain('mateIn1');
    const p = (await (await fetch(`${base}/api/puzzles/next?rating=1500&mode=normal&theme=mateIn1`)).json()) as { id: string; themes: string[] };
    expect(p.themes).toContain('mateIn1');
    expect(((await (await fetch(`${base}/api/puzzles/${p.id}`)).json()) as { id: string }).id).toBe(p.id);
    const profile = await (await fetch(`${base}/api/puzzles/attempts`, { method: 'POST', body: JSON.stringify({ puzzleId: p.id, mode: 'normal', solved: true }) })).json();
    expect(profile).toMatchObject({ attempts: 1, solved: 1 });
    expect(await (await fetch(`${base}/api/puzzles/profile`)).json()).toEqual(profile);
  });

  test('puzzles: bad input is a 400, unknown puzzle a 404', async () => {
    expect((await fetch(`${base}/api/puzzles/next?mode=normal`)).status).toBe(400);
    expect((await fetch(`${base}/api/puzzles/attempts`, { method: 'POST', body: '{}' })).status).toBe(400);
    expect((await fetch(`${base}/api/puzzles/zzzzz`)).status).toBe(404);
  });

  test('rush: save runs and read best scores', async () => {
    const save = (score: number) =>
      fetch(`${base}/api/rush/runs`, { method: 'POST', body: JSON.stringify({ mode: '5min', score, missed: ['0000D'] }) }).then((r) => r.json());
    expect(await save(7)).toEqual({ best: 7, isBest: true });
    expect(await save(3)).toEqual({ best: 7, isBest: false });
    const stats = (await (await fetch(`${base}/api/rush/stats`)).json()) as { best: Record<string, number> };
    expect(stats.best['5min']).toBe(7);
  });

  test('opening book endpoint (empty without data) is cacheable', async () => {
    const res = await fetch(`${base}/api/openings`);
    expect(await res.json()).toEqual([]);
    expect(res.headers.get('cache-control')).toBe('max-age=3600');
  });

  test('unknown game and unknown API routes are 404', async () => {
    expect((await fetch(`${base}/api/games/missing`)).status).toBe(404);
    expect((await fetch(`${base}/api/nope`)).status).toBe(404);
  });

  test('serves the web app, with index.html for client-side routes', async () => {
    expect(await (await fetch(`${base}/app.js`)).text()).toBe('console.log(1)');
    expect(await (await fetch(`${base}/game/g1`)).text()).toContain('<title>app</title>');
    expect(await (await fetch(`${base}/`)).text()).toContain('<title>app</title>');
  });
});
