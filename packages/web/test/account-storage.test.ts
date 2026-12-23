import { ANALYSIS_VERSION, type GameSummary } from '@app/core';
import { describe, expect, test } from 'bun:test';
import { MemoryCache } from '../../core/test/helpers.ts';
import { ApiError } from '../src/api.ts';
import { AccountStorage, type Kept, type LocalStorage } from '../src/website/account.ts';
import type { Accuracy } from '../src/website/storage.ts';

class Browser extends MemoryCache implements LocalStorage {
  all = { game: new Map<string, unknown>(), accuracy: new Map<string, Accuracy>(), imported: new Map<string, GameSummary>() };
  override getGame = async (k: string) => this.all.game.get(k) ?? null;
  override putGame = async (k: string, v: unknown) => void this.all.game.set(k, v);
  getAccuracy = async (k: string) => this.all.accuracy.get(k) ?? null;
  putAccuracy = async (k: string, v: Accuracy) => void this.all.accuracy.set(k, v);
  getImported = async (k: string) => this.all.imported.get(k) ?? null;
  putImported = async (s: GameSummary) => void this.all.imported.set(s.id, s);
  keys = async (s: 'game' | 'accuracy') => [...this.all[s].keys()];
}
class Server implements Kept {
  data = new Map<string, unknown>();
  asked: string[] = [];
  fail: Error | null = null;
  get: Kept['get'] = async (kind, key) => {
    this.asked.push(`${kind}/${key}`);
    if (this.fail) throw this.fail;
    return this.data.get(`${kind}/${key}`) ?? null;
  };
  put: Kept['put'] = async (kind, key, value) => {
    if (this.fail) throw this.fail;
    this.data.set(`${kind}/${key}`, value);
  };
  accuracies = async () => {
    if (this.fail) throw this.fail;
    return Object.fromEntries([...this.data].filter(([k]) => k.startsWith('accuracy/')).map(([k, v]) => [k.slice(9), v as Accuracy]));
  };
}
function device(server: Server, browser = new Browser()) {
  const items = new Map<string, string>();
  const store = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) };
  return { browser, storage: new AccountStorage(browser, server, store, 0) };
}
const settle = () => Bun.sleep(30);
const G = `v${ANALYSIS_VERSION}|engine|abc`;
const A = `${ANALYSIS_VERSION}/engine/g1`;
const accuracy = { white: 91, black: 72 };
const pasted = { id: 'pgn-abc', pgn: '1. e4' } as GameSummary;

describe('reviews in an account', () => {
  test('a review made on one device is there on another', async () => {
    const server = new Server();
    const one = device(server).storage;
    one.setAccount('me');
    await one.putGame(G, { moves: 1 });
    await one.putAccuracy(A, accuracy);
    await one.putImported(pasted);
    await settle();
    const two = device(server);
    two.storage.setAccount('me');
    expect(await two.storage.getGame(G)).toEqual({ moves: 1 });
    expect(await two.storage.getAccuracy(A)).toEqual(accuracy);
    expect(await two.storage.getImported(pasted.id)).toEqual(pasted);
    expect(two.browser.all.game.has(G)).toBe(true); // and from then on in that browser
  });

  test('without an account nothing is sent or asked for', async () => {
    const server = new Server();
    const { storage } = device(server);
    storage.setAccount(null);
    await storage.putGame(G, 1);
    await storage.putImported(pasted);
    await storage.getGame('other');
    await storage.getImported('pgn-x');
    await settle();
    expect([server.data.size, server.asked.length]).toEqual([0, 0]);
  });

  test('signing in adds the current reviews already in the browser, and a pasted game once it is opened', async () => {
    const server = new Server();
    const { storage, browser } = device(server);
    await browser.putGame(G, 1);
    await browser.putGame('v0|engine|old', 1);
    await browser.putAccuracy(A, accuracy);
    await browser.putImported(pasted);
    storage.setAccount('me');
    await settle();
    expect([...server.data.keys()].sort()).toEqual([`accuracy/${A}`, `game/${G}`]);
    await storage.getImported(pasted.id);
    await settle();
    expect(server.data.has(`imported/${pasted.id}`)).toBe(true);
  });

  test('what could not be sent is sent later; what is refused is not tried again', async () => {
    const server = new Server();
    const { storage } = device(server);
    storage.setAccount('me');
    await settle();
    server.fail = new Error('offline');
    await storage.putGame(G, 1);
    await settle();
    expect(server.data.size).toBe(0);
    expect(await storage.getGame('elsewhere')).toBeNull();
    expect(await storage.getAccuracy('elsewhere')).toBeNull();
    server.fail = null;
    await storage.refresh();
    await settle();
    expect(server.data.has(`game/${G}`)).toBe(true);
    server.fail = new ApiError('request too large', 413);
    await storage.putGame('big', 1);
    await settle();
    server.fail = null;
    await storage.refresh();
    await settle();
    expect(server.data.has('game/big')).toBe(false);
  });

  test('a review the account lacks is asked for once, until the player returns', async () => {
    const server = new Server();
    const { storage } = device(server);
    storage.setAccount('me');
    await storage.getGame(G);
    await storage.getGame(G);
    expect(server.asked).toHaveLength(1);
    server.data.set(`game/${G}`, 5);
    await storage.refresh();
    expect(await storage.getGame(G)).toBe(5);
  });
});
