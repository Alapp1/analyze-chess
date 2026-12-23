import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { AnalysisScheduler, NO_BOOK, type SavedItem } from '@app/core';
import { startServer } from '../src/api.ts';
import { SqliteAnalysisCache } from '../src/cache/sqlite.ts';
import { AppStore, openDb } from '../src/db.ts';
import { LocalSavedService } from '../src/saved-service.ts';
import { BadRequestError, LocalReviewService, NotFoundError } from '../src/service.ts';
import { FakeEngine } from '../../core/test/helpers.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function setup(db = openDb(':memory:')) {
  let t = 1000;
  return { db, service: new LocalSavedService(new AppStore(db), () => (t += 10)) };
}

describe('LocalSavedService', () => {
  test('creates, lists (newest first) and gets items', async () => {
    const { service } = setup();
    const a = await service.saveItem({ kind: 'position', startFen: START, moves: [], name: 'Start' });
    const b = await service.saveItem({ kind: 'line', startFen: START, moves: ['e2e4', 'e7e5'], name: 'Open game', note: 'classic' });
    expect(a.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(b).toMatchObject({ kind: 'line', moves: ['e2e4', 'e7e5'], note: 'classic' });
    expect((await service.listSaved()).map((i) => i.name)).toEqual(['Open game', 'Start']);
    expect(await service.getSaved(a.id)).toEqual(a);
  });

  test('saving with an existing id updates it and keeps createdAt', async () => {
    const { service } = setup();
    const id = crypto.randomUUID();
    const first = await service.saveItem({ id, kind: 'line', startFen: START, moves: ['e2e4'], name: 'v1' });
    const second = await service.saveItem({ id, kind: 'line', startFen: START, moves: ['e2e4', 'c7c5'], name: 'v2' });
    expect(second.createdAt).toBe(first.createdAt);
    expect(second.updatedAt).toBeGreaterThan(first.updatedAt);
    expect(second.moves).toEqual(['e2e4', 'c7c5']);
    expect((await service.listSaved()).length).toBe(1);
  });

  test('deleting leaves a tombstone: hidden from the list and get, kept in the store for sync', async () => {
    const { service, db } = setup();
    const a = await service.saveItem({ kind: 'position', startFen: START, moves: [] });
    await service.deleteSaved(a.id);
    await service.deleteSaved(a.id); // twice is fine
    expect(await service.listSaved()).toEqual([]);
    expect(service.getSaved(a.id)).rejects.toBeInstanceOf(NotFoundError);
    const tomb = new AppStore(db).getSavedItem(a.id)!;
    expect(tomb.deletedAt).toBeGreaterThan(a.updatedAt);
    expect(tomb.updatedAt).toBe(tomb.deletedAt!);
  });

  test('saving over a deleted id brings it back', async () => {
    const { service } = setup();
    const a = await service.saveItem({ kind: 'position', startFen: START, moves: [] });
    await service.deleteSaved(a.id);
    const back = await service.saveItem({ id: a.id, kind: 'position', startFen: START, moves: [], name: 'again' });
    expect(back.deletedAt).toBeUndefined();
    expect((await service.listSaved()).map((i) => i.name)).toEqual(['again']);
  });

  test('invalid input is a BadRequest', async () => {
    const { service } = setup();
    expect(service.saveItem({ kind: 'line', startFen: START, moves: ['e2e5'] })).rejects.toBeInstanceOf(BadRequestError);
    expect(service.saveItem({ id: 'not valid!', kind: 'position', startFen: START, moves: [] })).rejects.toBeInstanceOf(BadRequestError);
  });

  test('items persist across restarts', async () => {
    const db = openDb(':memory:');
    const a = await setup(db).service.saveItem({ kind: 'position', startFen: START, moves: [], name: 'kept' });
    expect(await setup(db).service.getSaved(a.id)).toEqual(a);
  });
});

describe('saved API', () => {
  let base: string;
  let stop: () => void;
  beforeAll(() => {
    const db = openDb(':memory:');
    const cache = new SqliteAnalysisCache(db);
    const store = new AppStore(db);
    const scheduler = new AnalysisScheduler({ engine: new FakeEngine(), cache, isBook: NO_BOOK }, { nodes: 1, multiPv: 1 });
    const source = { recentGames: async () => [], months: async () => [], monthGames: async () => [] };
    const s = startServer(new LocalReviewService({ source, scheduler, cache, store }), { port: 0, saved: new LocalSavedService(store) });
    base = `http://127.0.0.1:${s.server.port}`;
    stop = s.stop;
  });
  afterAll(() => stop?.());

  test('PUT creates and updates, GET lists and reads, DELETE removes', async () => {
    const id = crypto.randomUUID();
    const put = (body: object) => fetch(`${base}/api/saved/${id}`, { method: 'PUT', body: JSON.stringify(body) });
    const created = (await (await put({ kind: 'line', startFen: START, moves: ['d2d4'], name: 'QP' })).json()) as SavedItem;
    expect(created).toMatchObject({ id, name: 'QP' });
    await put({ kind: 'line', startFen: START, moves: ['d2d4', 'd7d5'], name: 'QP 2' });
    expect(((await (await fetch(`${base}/api/saved/${id}`)).json()) as SavedItem).moves).toEqual(['d2d4', 'd7d5']);
    expect(((await (await fetch(`${base}/api/saved`)).json()) as SavedItem[]).length).toBe(1);
    expect(await (await fetch(`${base}/api/saved/${id}`, { method: 'DELETE' })).json()).toEqual({ ok: true });
    expect((await fetch(`${base}/api/saved/${id}`)).status).toBe(404);
  });

  test('invalid moves are a 400 with a message', async () => {
    const res = await fetch(`${base}/api/saved/${crypto.randomUUID()}`, { method: 'PUT', body: JSON.stringify({ kind: 'line', startFen: START, moves: ['e2e5'] }) });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'illegal move in line' });
  });
});
