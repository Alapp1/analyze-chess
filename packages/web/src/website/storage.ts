// What the website keeps in the visitor's browser (IndexedDB): finished analyses, evaluated
// positions (so an interrupted analysis resumes), and pasted games. Without storage, for example in
// some private windows, everything still works for as long as the page is open.
import type { AnalysisCache, GameAnalysis, GameSummary, PositionEval } from '@app/core';

export type Accuracy = GameAnalysis['accuracy'];

export interface BrowserStorage extends AnalysisCache {
  /** Accuracy of a finished game by its id, so lists needn't load whole analyses. */
  getAccuracy(gameId: string): Promise<Accuracy | null>;
  putAccuracy(gameId: string, accuracy: Accuracy): Promise<void>;
  getImported(id: string): Promise<GameSummary | null>;
  putImported(summary: GameSummary): Promise<void>;
}

const STORES = ['game', 'position', 'accuracy', 'imported'] as const;
type StoreName = (typeof STORES)[number];
/** Positions only matter until their game is finished. */
const POSITION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const promised = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export class IndexedDbStorage implements BrowserStorage {
  private memory = new Map<string, unknown>();
  private db: Promise<IDBDatabase | null>;

  constructor(name = 'reviews') {
    this.db = this.open(name).catch(() => null);
  }

  private async open(name: string): Promise<IDBDatabase> {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      for (const s of STORES) req.result.createObjectStore(s);
      req.transaction!.objectStore('position').createIndex('at', 'at');
    };
    const db = await promised(req);
    const old = db.transaction('position', 'readwrite').objectStore('position').index('at').openCursor(IDBKeyRange.upperBound(Date.now() - POSITION_TTL_MS));
    old.onsuccess = () => {
      if (!old.result) return;
      old.result.delete();
      old.result.continue();
    };
    return db;
  }

  private async get<T>(store: StoreName, key: string): Promise<T | null> {
    const kept = this.memory.get(`${store}/${key}`);
    if (kept !== undefined) return kept as T;
    const db = await this.db;
    if (!db) return null;
    return promised(db.transaction(store).objectStore(store).get(key)).then((v) => (v as T | undefined) ?? null, () => null);
  }

  private async put(store: StoreName, key: string, value: unknown): Promise<void> {
    const db = await this.db;
    try {
      if (!db) throw new Error('no storage');
      await promised(db.transaction(store, 'readwrite').objectStore(store).put(value, key));
    } catch {
      this.memory.set(`${store}/${key}`, value); // blocked or full: keep it while the page is open
    }
  }

  /** The keys of everything stored of one kind. */
  async keys(store: 'game' | 'accuracy'): Promise<string[]> {
    const kept = [...this.memory.keys()].filter((k) => k.startsWith(`${store}/`)).map((k) => k.slice(store.length + 1));
    const db = await this.db;
    if (!db) return kept;
    return promised(db.transaction(store).objectStore(store).getAllKeys()).then((ks) => [...kept, ...ks.map(String)], () => kept);
  }

  getGame = (key: string) => this.get<unknown>('game', key);
  putGame = (key: string, analysis: unknown) => this.put('game', key, analysis);
  getPosition = async (key: string) => (await this.get<{ evaluation: PositionEval }>('position', key))?.evaluation ?? null;
  putPosition = (key: string, evaluation: PositionEval) => this.put('position', key, { at: Date.now(), evaluation });
  getAccuracy = (gameId: string) => this.get<Accuracy>('accuracy', gameId);
  putAccuracy = (gameId: string, accuracy: Accuracy) => this.put('accuracy', gameId, accuracy);
  getImported = (id: string) => this.get<GameSummary>('imported', id);
  putImported = (summary: GameSummary) => this.put('imported', summary.id, summary);
}
