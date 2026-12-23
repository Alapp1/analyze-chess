// What an account keeps on the server for the website (sync/src/kept.ts): finished reviews, pasted
// games and an unfinished Climb run, so they're there in every browser.
import { ANALYSIS_VERSION, type AnalysisCache, type GameSummary, type PositionEval } from '@app/core';
import { ApiError } from '../api.ts';
import type { Accuracy, BrowserStorage } from './storage.ts';

export type KeptKind = 'game' | 'accuracy' | 'imported' | 'climb';

/** The server's side of it. */
export interface Kept {
  get(kind: KeptKind, key: string): Promise<unknown>;
  put(kind: KeptKind, key: string, value: unknown, at?: number): Promise<void>;
  accuracies(): Promise<Record<string, Accuracy>>;
}

const TIMEOUT_MS = 5_000;

export class HttpKept implements Kept {
  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`/api/kept/${path}`, { signal: AbortSignal.timeout(init.body ? 30_000 : TIMEOUT_MS), ...init });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new ApiError(body.error ?? `request failed (${res.status})`, res.status);
    return body as T;
  }
  get = async (kind: KeptKind, key: string) => (await this.request<{ value: unknown }>(`${kind}/${encodeURIComponent(key)}`)).value;
  async put(kind: KeptKind, key: string, value: unknown, at = Date.now()): Promise<void> {
    const body = JSON.stringify(value);
    // `keepalive` lets a small one finish while the page closes. Browsers refuse it for large bodies.
    await this.request(`${kind}/${encodeURIComponent(key)}?at=${at}`, { method: 'PUT', body, keepalive: body.length < 20_000 });
  }
  accuracies = () => this.request<Record<string, Accuracy>>('accuracy');
}

/** The browser's own storage, which can also list what it holds. */
export interface LocalStorage extends BrowserStorage {
  keys(store: 'game' | 'accuracy'): Promise<string[]>;
}

/** Between uploads, to stay well under the server's request limit. */
const UPLOAD_GAP_MS = 300;

/**
 * The browser's storage, plus the account's while someone is signed in. Everything is kept in the
 * browser first, so nothing waits for the server; uploads are remembered until they succeed. The
 * first time an account is used in a browser, the reviews already there are uploaded too.
 */
export class AccountStorage implements BrowserStorage, AnalysisCache {
  private account: string | null = null;
  private known: Promise<Record<string, Accuracy>> | null = null;
  /** Reviews the account doesn't have, so they aren't asked for again and again. */
  private missing = new Set<string>();
  private uploading = false;
  /** Finished while the first upload was still listing this browser's reviews. */
  private early = new Set<string>();
  /** Pasted games already sent since the page was opened. */
  private sentImported = new Set<string>();

  constructor(
    private local: LocalStorage,
    private kept: Kept,
    private store: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
    private gapMs = UPLOAD_GAP_MS,
  ) {}

  /** Call whenever the session is known or changes. */
  setAccount(id: string | null): void {
    if (id === this.account) return;
    this.account = id;
    this.forget();
    this.sentImported.clear();
    this.early.clear();
    if (id) void this.upload();
  }

  /** Another device may have added reviews: ask again. Also retries uploads that failed. */
  refresh = async (): Promise<void> => {
    this.forget();
    void this.upload();
  };

  private forget(): void {
    this.known = null;
    this.missing.clear();
  }

  // ---- Reading: this browser first, then the account ----

  async getGame(key: string): Promise<unknown> {
    const here = await this.local.getGame(key);
    if (here || !this.account || this.missing.has(key)) return here;
    const found = await this.kept.get('game', key).catch(() => undefined);
    if (found) await this.local.putGame(key, found);
    else if (found === null) this.missing.add(key);
    return found ?? null;
  }

  private accuracies(): Promise<Record<string, Accuracy>> {
    if (!this.account) return Promise.resolve({});
    this.known ??= this.kept.accuracies().catch(() => {
      this.known = null;
      return {};
    });
    return this.known;
  }

  async getAccuracy(gameId: string): Promise<Accuracy | null> {
    return (await this.local.getAccuracy(gameId)) ?? (await this.accuracies())[gameId] ?? null;
  }

  async getImported(id: string): Promise<GameSummary | null> {
    const here = await this.local.getImported(id);
    // One pasted before signing in belongs to whoever opens it now.
    if (here && this.account && !this.sentImported.has(id)) this.queue(`imported/${id}`);
    // Only pasted games are looked up; any other game comes from the server anyway.
    if (here || !this.account || !id.startsWith('pgn-')) return here;
    const found = (await this.kept.get('imported', id).catch(() => null)) as GameSummary | null;
    if (found) {
      this.sentImported.add(id);
      await this.local.putImported(found);
    }
    return found;
  }

  getPosition = (key: string): Promise<PositionEval | null> => this.local.getPosition(key);
  putPosition = (key: string, evaluation: PositionEval) => this.local.putPosition(key, evaluation);

  // ---- Writing: this browser, then the account in the background ----

  async putGame(key: string, analysis: unknown): Promise<void> {
    await this.local.putGame(key, analysis);
    this.missing.delete(key);
    this.queue(`game/${key}`);
  }

  async putAccuracy(gameId: string, accuracy: Accuracy): Promise<void> {
    const had = (await this.local.getAccuracy(gameId)) ?? (await this.accuracies())[gameId];
    await this.local.putAccuracy(gameId, accuracy);
    if (!had) this.queue(`accuracy/${gameId}`);
  }

  async putImported(summary: GameSummary): Promise<void> {
    await this.local.putImported(summary);
    this.queue(`imported/${summary.id}`);
  }

  // ---- Uploads still to do, as "kind/key", remembered per account ----

  private pendingKey = (account: string) => `account-uploads:${account}`;

  private pending(account: string): string[] | null {
    try {
      const v: unknown = JSON.parse(this.store.getItem(this.pendingKey(account)) ?? 'null');
      return Array.isArray(v) ? (v as string[]) : null;
    } catch {
      return [];
    }
  }

  private setPending(account: string, items: string[]): void {
    try {
      this.store.setItem(this.pendingKey(account), JSON.stringify(items));
    } catch {
      // Storage is blocked or full: opening the review again on another device analyzes it there.
    }
  }

  private queue(item: string): void {
    if (!this.account) return;
    const items = this.pending(this.account);
    if (!items) this.early.add(item);
    else if (!items.includes(item)) this.setPending(this.account, [...items, item]);
    void this.upload();
  }

  private async upload(): Promise<void> {
    const account = this.account;
    if (!account || this.uploading) return;
    this.uploading = true;
    try {
      if (!this.pending(account)) {
        const [games, accuracies] = await Promise.all([this.local.keys('game'), this.local.keys('accuracy')]);
        // Only those of the current rules: older ones are never shown again.
        this.setPending(account, [
          ...new Set([
            ...games.filter((k) => k.startsWith(`v${ANALYSIS_VERSION}|`)).map((k) => `game/${k}`),
            ...accuracies.filter((k) => k.startsWith(`${ANALYSIS_VERSION}/`)).map((k) => `accuracy/${k}`),
            ...this.early,
          ]),
        ]);
        this.early.clear();
      }
      for (let item = this.pending(account)?.[0]; item !== undefined && this.account === account; item = this.pending(account)?.[0]) {
        await this.send(item);
        this.setPending(account, (this.pending(account) ?? []).filter((i) => i !== item));
        await new Promise((r) => setTimeout(r, this.gapMs));
      }
    } catch {
      // Offline, or the server is busy: tried again when the player comes back or finishes a review.
    } finally {
      this.uploading = false;
      // Someone else signed in meanwhile.
      if (this.account && this.account !== account) void this.upload();
    }
  }

  /** Throws if it's worth trying again later. */
  private async send(item: string): Promise<void> {
    const slash = item.indexOf('/');
    const kind = item.slice(0, slash) as 'game' | 'accuracy' | 'imported';
    const key = item.slice(slash + 1);
    const value = await { game: () => this.local.getGame(key), accuracy: () => this.local.getAccuracy(key), imported: () => this.local.getImported(key) }[kind]?.();
    if (!value) return;
    try {
      await this.kept.put(kind, key, value);
    } catch (err) {
      const refused = err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 401 && err.status !== 429;
      const full = err instanceof ApiError && err.status === 507;
      if (!refused && !full) throw err;
    }
    if (kind === 'imported') this.sentImported.add(key);
  }
}
