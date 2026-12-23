// Lichess opening explorer, Masters database (no login needed):
// https://lichess.org/api#tag/Opening-Explorer
// Lichess asks API users to make one request at a time and to wait a full minute after a 429,
// so requests are queued, and a 429 pauses network lookups for 60 s (cached positions still work).
// Responses are cached by position for 30 days, so studied lines work offline.
import { APP_NAME, epdKey, mainLine, playUci, type ExplorerMove, type ExplorerResult, type ExplorerService } from '@app/core';
import type { HttpCache } from './db.ts';

const BASE = 'https://explorer.lichess.ovh/masters';
export const EXPLORER_FRESH_MS = 30 * 24 * 60 * 60 * 1000;
export const RATE_LIMIT_PAUSE_MS = 60_000;

export class ExplorerUnavailableError extends Error {}

export interface LichessExplorerOptions {
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  cache?: HttpCache;
  now?: () => number;
  /** Requests that may wait at once; more are refused. For the website, where everyone shares the queue. */
  maxWaiting?: number;
}

export class LichessExplorer implements ExplorerService {
  private queue: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  private pausedUntil = 0;
  private fetchFn: NonNullable<LichessExplorerOptions['fetch']>;
  private now: () => number;

  constructor(private opts: LichessExplorerOptions = {}) {
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
    this.now = opts.now ?? Date.now;
  }

  /** Same position, same URL: move counters don't matter to the database. */
  static url(fen: string): string {
    return `${BASE}?fen=${encodeURIComponent(`${epdKey(fen)} 0 1`)}&moves=15&topGames=0`;
  }

  mainLine(fen: string): Promise<string[]> {
    return mainLine(this, fen, (f, uci) => playUci(f, uci).fenAfter);
  }

  async masters(fen: string): Promise<ExplorerResult> {
    const url = LichessExplorer.url(fen);
    const cached = this.opts.cache?.get(url);
    if (cached && this.now() - cached.fetchedAt < EXPLORER_FRESH_MS) return cached.json as ExplorerResult;
    if (this.waiting >= (this.opts.maxWaiting ?? Infinity)) {
      if (cached) return cached.json as ExplorerResult;
      throw new ExplorerUnavailableError('The opening explorer is busy. Try again in a moment.');
    }
    this.waiting++;
    const run = this.queue.then(() => this.fetchResult(url, fen)).finally(() => this.waiting--);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async fetchResult(url: string, fen: string): Promise<ExplorerResult> {
    const cached = this.opts.cache?.get(url);
    if (cached && this.now() - cached.fetchedAt < EXPLORER_FRESH_MS) return cached.json as ExplorerResult;
    const stale = () => {
      if (cached) return cached.json as ExplorerResult;
      return null;
    };
    if (this.now() < this.pausedUntil) {
      const s = stale();
      if (s) return s;
      throw new ExplorerUnavailableError('The Lichess explorer asked us to slow down. Try again in a minute.');
    }
    let res: Response;
    try {
      res = await this.fetchFn(url, { headers: { 'User-Agent': APP_NAME, Accept: 'application/json' } });
    } catch {
      const s = stale();
      if (s) return s;
      throw new ExplorerUnavailableError("Can't reach the Lichess explorer (offline?).");
    }
    if (res.status === 429) {
      this.pausedUntil = this.now() + RATE_LIMIT_PAUSE_MS;
      const s = stale();
      if (s) return s;
      throw new ExplorerUnavailableError('The Lichess explorer asked us to slow down. Try again in a minute.');
    }
    if (!res.ok) {
      const s = stale();
      if (s) return s;
      throw new ExplorerUnavailableError(`The Lichess explorer returned ${res.status}.`);
    }
    const raw = (await res.json()) as ExplorerResult;
    const result: ExplorerResult = {
      white: raw.white,
      draws: raw.draws,
      black: raw.black,
      opening: raw.opening ?? null,
      // Lichess writes castling as king-takes-rook (e1h1); we use standard UCI (e1g1).
      moves: raw.moves.flatMap((m): ExplorerMove[] => {
        let uci: string;
        try {
          uci = playUci(fen, m.uci).uci;
        } catch {
          return []; // not legal here: skip rather than break the board
        }
        return [{ uci, san: m.san, white: m.white, draws: m.draws, black: m.black, averageRating: m.averageRating, opening: m.opening ?? null }];
      }),
    };
    this.opts.cache?.put(url, result, this.now());
    return result;
  }
}
