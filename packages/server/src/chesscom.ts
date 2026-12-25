// chess.com public API client (no login): https://www.chess.com/news/view/published-data-api
import { APP_NAME, type GameSource, type GameSummary, type PlayerProfile, type PlayerSource } from '@app/core';
import type { HttpCache } from './db.ts';

const BASE = 'https://api.chess.com/pub';
/** How long the archive list and the current month stay fresh. Finished months are cached forever. */
export const FRESH_MS = 5 * 60 * 1000;
/** The same for the current month of someone waiting for a new game. Chess.com's own copy can be half an hour old on top. */
export const LATEST_FRESH_MS = 20 * 1000;
/** Max monthly archives to fetch when looking for enough recent games. */
const MAX_MONTHS = 6;

export class ChessComError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

interface ChessComPlayer {
  username: string;
  rating: number;
  result: string;
}

interface ChessComGame {
  url: string;
  uuid?: string;
  pgn?: string;
  end_time: number;
  time_class: string;
  time_control: string;
  rated: boolean;
  rules: string;
  white: ChessComPlayer;
  black: ChessComPlayer;
  accuracies?: { white: number; black: number };
}

export function toSummary(g: ChessComGame): GameSummary | null {
  if (g.rules !== 'chess' || !g.pgn) return null;
  return {
    id: g.uuid ?? g.url.split('/').pop()!,
    url: g.url,
    endTime: g.end_time * 1000,
    timeClass: g.time_class,
    timeControl: g.time_control,
    rated: g.rated,
    white: { username: g.white.username, rating: g.white.rating, result: g.white.result },
    black: { username: g.black.username, rating: g.black.rating, result: g.black.result },
    pgn: g.pgn,
    ...(g.accuracies ? { sourceAccuracy: { white: g.accuracies.white, black: g.accuracies.black } } : {}),
  };
}

/** True if a monthly archive URL (…/games/YYYY/MM) can still change: the current month, or the last one for 2 days after it ends. */
export function monthMayChange(url: string, now: number): boolean {
  const m = url.match(/\/(\d{4})\/(\d{2})$/);
  if (!m) return true;
  const monthEnd = Date.UTC(Number(m[1]), Number(m[2]), 1); // first instant of the next month
  return now < monthEnd + 2 * 24 * 60 * 60 * 1000;
}

interface ChessComProfile {
  username: string;
  name?: string;
  avatar?: string;
  title?: string;
  country?: string;
  joined?: number;
  url: string;
}

type ChessComStats = Partial<Record<'chess_rapid' | 'chess_blitz' | 'chess_bullet' | 'chess_daily', { last?: { rating?: number } }>>;

export function toProfile(p: ChessComProfile, stats: ChessComStats): PlayerProfile {
  const rating = (k: keyof ChessComStats) => stats[k]?.last?.rating;
  const ratings: PlayerProfile['ratings'] = {};
  for (const [key, tc] of [['chess_rapid', 'rapid'], ['chess_blitz', 'blitz'], ['chess_bullet', 'bullet'], ['chess_daily', 'daily']] as const) {
    const r = rating(key);
    if (typeof r === 'number') ratings[tc] = r;
  }
  const country = p.country?.match(/\/country\/([A-Z]{2})$/)?.[1];
  // The API returns usernames in lowercase; the profile URL has the player's own spelling.
  const fromUrl = decodeURIComponent(p.url.split('/').pop() ?? '');
  return {
    username: fromUrl.toLowerCase() === p.username.toLowerCase() ? fromUrl : p.username,
    url: p.url,
    ratings,
    ...(p.name ? { name: p.name } : {}),
    ...(p.avatar ? { avatar: p.avatar } : {}),
    ...(p.title ? { title: p.title } : {}),
    ...(country ? { country } : {}),
    ...(p.joined ? { joined: p.joined * 1000 } : {}),
  };
}

export interface ChessComOptions {
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  cache?: HttpCache;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  userAgent?: string;
  /** Requests that may wait at once; more are refused. For the website, where everyone shares the queue. */
  maxWaiting?: number;
}

export class ChessComSource implements GameSource, PlayerSource {
  private fetchFn: NonNullable<ChessComOptions['fetch']>;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;
  /** Network requests go one at a time: chess.com rate-limits parallel requests. */
  private queue: Promise<unknown> = Promise.resolve();
  private waiting = 0;

  constructor(private opts: ChessComOptions = {}) {
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? Bun.sleep;
  }

  private async getJson<T>(url: string, maxAge: number): Promise<T> {
    const cached = this.opts.cache?.get(url);
    if (cached && this.now() - cached.fetchedAt < maxAge) return cached.json as T;
    if (this.waiting >= (this.opts.maxWaiting ?? Infinity)) {
      if (cached) return cached.json as T;
      throw new ChessComError('Lots of people are loading games right now. Try again in a moment.', 503);
    }
    this.waiting++;
    const run = this.queue.then(() => this.fetchJson<T>(url, maxAge)).finally(() => this.waiting--);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async fetchJson<T>(url: string, maxAge: number): Promise<T> {
    // Another queued request may have fetched this URL while we waited.
    const cached = this.opts.cache?.get(url);
    if (cached && this.now() - cached.fetchedAt < maxAge) return cached.json as T;

    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchFn(url, { headers: { 'User-Agent': this.opts.userAgent ?? `${APP_NAME} (local app)`, Accept: 'application/json', ...(cached?.etag && { 'If-None-Match': cached.etag }) } });
      } catch (err) {
        // Offline: fall back to stale data if we have any.
        if (cached) return cached.json as T;
        throw new ChessComError(`couldn't reach chess.com: ${err instanceof Error ? err.message : err}`, 503);
      }
      if (res.status === 429 && attempt < 2) {
        const retryAfter = Number(res.headers.get('Retry-After'));
        await this.sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * (attempt + 1));
        continue;
      }
      if (res.status === 304 && cached) {
        this.opts.cache?.confirm(url, this.now());
        return cached.json as T;
      }
      if (res.status === 404) throw new ChessComError('chess.com user not found', 404);
      if (!res.ok) {
        if (cached) return cached.json as T;
        throw new ChessComError(`chess.com returned ${res.status}`, 502);
      }
      const json = (await res.json()) as T;
      this.opts.cache?.put(url, json, this.now(), res.headers.get('ETag'));
      return json;
    }
  }

  private playerUrl(username: string): string {
    return `${BASE}/player/${encodeURIComponent(username.trim().toLowerCase())}`;
  }

  async profile(username: string): Promise<PlayerProfile> {
    const profile = await this.getJson<ChessComProfile>(this.playerUrl(username), FRESH_MS);
    let stats: ChessComStats = {};
    try {
      stats = await this.getJson<ChessComStats>(`${this.playerUrl(username)}/stats`, FRESH_MS);
    } catch (err) {
      if (!(err instanceof ChessComError)) throw err; // ratings are optional
    }
    return toProfile(profile, stats);
  }

  private archivesUrl(username: string): string {
    return `${BASE}/player/${encodeURIComponent(username.trim().toLowerCase())}/games/archives`;
  }

  private async archiveUrls(username: string): Promise<string[]> {
    const { archives } = await this.getJson<{ archives: string[] }>(this.archivesUrl(username), FRESH_MS);
    return archives;
  }

  private async gamesAt(url: string, fresh = FRESH_MS): Promise<GameSummary[]> {
    const month = await this.getJson<{ games: ChessComGame[] }>(url, monthMayChange(url, this.now()) ? fresh : Infinity);
    return month.games.flatMap((g) => toSummary(g) ?? []).sort((a, b) => b.endTime - a.endTime);
  }

  async months(username: string): Promise<string[]> {
    return (await this.archiveUrls(username))
      .flatMap((url) => {
        const m = url.match(/\/(\d{4})\/(\d{2})$/);
        return m ? [`${m[1]}-${m[2]}`] : [];
      })
      .reverse();
  }

  async monthGames(username: string, month: string): Promise<GameSummary[]> {
    const m = month.match(/^(\d{4})-(\d{2})$/);
    if (!m) throw new ChessComError(`invalid month "${month}" (expected YYYY-MM)`, 400);
    const url = this.archivesUrl(username).replace(/archives$/, `${m[1]}/${m[2]}`);
    return this.gamesAt(url);
  }

  async recentGames(username: string, minGames: number, latest = false): Promise<GameSummary[]> {
    const archives = await this.archiveUrls(username);
    const games: GameSummary[] = [];
    for (const url of archives.slice().reverse().slice(0, MAX_MONTHS)) {
      games.push(...(await this.gamesAt(url, latest ? LATEST_FRESH_MS : FRESH_MS)));
      if (games.length >= minGames) break;
    }
    return games.sort((a, b) => b.endTime - a.endTime);
  }
}
