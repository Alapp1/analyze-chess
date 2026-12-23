// Other players: profiles, following, the feed and recent opponents.
// The public chess.com API has no search and no friend lists, so you follow players by exact username.

import { colorOf, outcomeOf, type GameListItem, type GameSummary } from './games.ts';
import type { Rec } from './saved.ts';

export interface PlayerProfile {
  /** Display spelling, with the capitals the player chose. */
  username: string;
  name?: string;
  avatar?: string;
  /** Chess title, e.g. "GM". */
  title?: string;
  /** ISO country code, e.g. "US". */
  country?: string;
  /** Unix milliseconds. */
  joined?: number;
  url: string;
  ratings: { rapid?: number; blitz?: number; bullet?: number; daily?: number };
}

/** A followed player. Sync-ready; the id is derived from the username, so following twice (on any device) is one record. */
export interface FollowedPlayer extends Rec {
  username: string;
}

/** Where profiles come from (chess.com's public API). */
export interface PlayerSource {
  /** Rejects with a 404-style error for an unknown username. */
  profile(username: string): Promise<PlayerProfile>;
}

export interface FollowingEntry {
  username: string;
  followedAt: number;
  /** Null when chess.com can't be reached and nothing is cached. */
  profile: PlayerProfile | null;
  lastGame: GameSummary | null;
}

export interface OpponentStat {
  username: string;
  /** Their rating in the most recent game. */
  rating: number;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  lastPlayed: number;
}

export interface Feed {
  items: GameListItem[];
  /** When the feed was last marked seen (Unix ms); games that ended after it are new. */
  seenAt: number;
}

export interface PlayersService {
  /** A chess.com profile with ratings. Rejects (404) for an unknown username. */
  profile(username: string): Promise<PlayerProfile>;
  following(): Promise<FollowingEntry[]>;
  /** Just the followed usernames (no network), e.g. to show Follow / Following buttons. */
  followedNames(): Promise<string[]>;
  /** Follows a player (checked against chess.com). Following again is a no-op. */
  follow(username: string): Promise<FollowedPlayer>;
  unfollow(username: string): Promise<void>;
  /** Recent games by everyone you follow, newest first. */
  feed(): Promise<Feed>;
  markFeedSeen(): Promise<void>;
  /** People you played recently, most games first. */
  recentOpponents(): Promise<OpponentStat[]>;
  /** Your games against `username` over the last months, newest first. */
  headToHead(username: string): Promise<GameListItem[]>;
}

const USERNAME = /^[A-Za-z0-9_-]{2,30}$/;

export function isValidUsername(u: string): boolean {
  return USERNAME.test(u);
}

export function followId(username: string): string {
  return `follow:${username.toLowerCase()}`;
}

export function sameUser(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** Per-opponent record from `me`'s games: most games first, then most recent. Imported games are skipped. */
export function opponentStats(games: GameSummary[], me: string): OpponentStat[] {
  const byName = new Map<string, OpponentStat>();
  for (const g of [...games].sort((a, b) => b.endTime - a.endTime)) {
    if (g.timeClass === 'imported') continue;
    const color = colorOf(g, me);
    if (!color) continue;
    const opp = g[color === 'white' ? 'black' : 'white'];
    const key = opp.username.toLowerCase();
    let s = byName.get(key);
    if (!s) {
      s = { username: opp.username, rating: opp.rating, games: 0, wins: 0, draws: 0, losses: 0, lastPlayed: g.endTime };
      byName.set(key, s);
    }
    s.games++;
    const outcome = outcomeOf(g[color].result);
    if (outcome === 'win') s.wins++;
    else if (outcome === 'draw') s.draws++;
    else s.losses++;
  }
  return [...byName.values()].sort((a, b) => b.games - a.games || b.lastPlayed - a.lastPlayed);
}

/** Merges several players' game lists: no duplicates (two followed players can share a game), newest first. */
export function mergeFeed(lists: GameSummary[][], limit = 50): GameSummary[] {
  const byId = new Map<string, GameSummary>();
  for (const list of lists) for (const g of list) byId.set(g.id, g);
  return [...byId.values()].sort((a, b) => b.endTime - a.endTime).slice(0, limit);
}

/** Games between `me` and `other`, newest first. */
export function headToHeadGames(games: GameSummary[], me: string, other: string): GameSummary[] {
  return games
    .filter((g) => {
      const c = colorOf(g, me);
      return c !== null && sameUser(g[c === 'white' ? 'black' : 'white'].username, other);
    })
    .sort((a, b) => b.endTime - a.endTime);
}

/** Following someone: a new record, or the existing one brought back. Returns null if already followed. */
export function followRecord(existing: FollowedPlayer | null, username: string, now: number): FollowedPlayer | null {
  if (existing && !existing.deletedAt) return null;
  return {
    id: followId(username),
    username,
    createdAt: existing?.createdAt ?? now,
    updatedAt: Math.max(now, (existing?.updatedAt ?? 0) + 1),
  };
}

/** Unfollowing: a tombstone, or null if not followed. */
export function unfollowRecord(existing: FollowedPlayer | null, now: number): FollowedPlayer | null {
  if (!existing || existing.deletedAt) return null;
  const t = Math.max(now, existing.updatedAt + 1);
  return { ...existing, updatedAt: t, deletedAt: t };
}
