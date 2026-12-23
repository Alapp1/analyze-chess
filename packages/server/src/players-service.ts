import {
  followId,
  followRecord,
  headToHeadGames,
  isValidUsername,
  liveRecords,
  mergeFeed,
  opponentStats,
  unfollowRecord,
  type Feed,
  type FollowedPlayer,
  type FollowingEntry,
  type GameListItem,
  type GameSource,
  type GameSummary,
  type OpponentStat,
  type PlayerProfile,
  type PlayerSource,
  type PlayersService,
} from '@app/core';
import type { PersonalStore } from './db.ts';
import { BadRequestError, type LocalReviewService } from './service.ts';

/** Games per followed player that go into the feed. */
const FEED_PER_PLAYER = 10;
/** Newest feed games analyzed in the background (after your own), for accuracy on the home page. */
export const FEED_PRE_ANALYZE = 5;
/** Your games scanned for recent opponents. */
const OPPONENT_GAMES = 100;
/** Months of your history searched for head-to-head games. */
const HEAD_TO_HEAD_MONTHS = 12;

export interface LocalPlayersDeps {
  source: GameSource & PlayerSource;
  store: PersonalStore;
  review: Pick<LocalReviewService, 'listItems'>;
  now?: () => number;
}

export class LocalPlayersService implements PlayersService {
  private now: () => number;

  constructor(private deps: LocalPlayersDeps) {
    this.now = deps.now ?? Date.now;
  }

  private validate(username: unknown): string {
    if (typeof username !== 'string' || !isValidUsername(username.trim())) throw new BadRequestError('invalid chess.com username');
    return username.trim();
  }

  private me(): string {
    const { username } = this.deps.store.getSettings();
    if (!username) throw new BadRequestError('no chess.com username set');
    return username;
  }

  private followed(): FollowedPlayer[] {
    return liveRecords(this.deps.store.followedPlayers());
  }

  /** A player's newest games, or none if chess.com can't be reached. */
  private async latestGames(username: string, n: number): Promise<GameSummary[]> {
    try {
      return (await this.deps.source.recentGames(username, n)).slice(0, n);
    } catch {
      return [];
    }
  }

  async profile(username: string): Promise<PlayerProfile> {
    return this.deps.source.profile(this.validate(username));
  }

  async following(): Promise<FollowingEntry[]> {
    const entries: FollowingEntry[] = [];
    for (const f of this.followed()) {
      const profile = await this.deps.source.profile(f.username).catch(() => null);
      const [lastGame] = await this.latestGames(f.username, 1);
      entries.push({ username: profile?.username ?? f.username, followedAt: f.createdAt, profile, lastGame: lastGame ?? null });
    }
    // Most recently active first; players with no games last, by name.
    return entries.sort((a, b) => (b.lastGame?.endTime ?? 0) - (a.lastGame?.endTime ?? 0) || a.username.localeCompare(b.username));
  }

  async followedNames(): Promise<string[]> {
    return this.followed().map((f) => f.username);
  }

  async follow(username: string): Promise<FollowedPlayer> {
    const profile = await this.deps.source.profile(this.validate(username)); // 404s for unknown players
    const existing = this.deps.store.getFollowed(followId(profile.username));
    const record = followRecord(existing, profile.username, this.now());
    if (!record) return existing!;
    this.deps.store.putFollowed(record);
    return record;
  }

  async unfollow(username: string): Promise<void> {
    const record = unfollowRecord(this.deps.store.getFollowed(followId(this.validate(username))), this.now());
    if (record) this.deps.store.putFollowed(record);
  }

  async feed(): Promise<Feed> {
    const lists: GameSummary[][] = [];
    for (const f of this.followed()) lists.push(await this.latestGames(f.username, FEED_PER_PLAYER));
    return { items: await this.deps.review.listItems(mergeFeed(lists), FEED_PRE_ANALYZE), seenAt: this.deps.store.getMeta<number>('feedSeenAt') ?? 0 };
  }

  async markFeedSeen(): Promise<void> {
    this.deps.store.setMeta('feedSeenAt', this.now());
  }

  async recentOpponents(): Promise<OpponentStat[]> {
    const me = this.me();
    return opponentStats(await this.deps.source.recentGames(me, OPPONENT_GAMES), me);
  }

  async headToHead(username: string): Promise<GameListItem[]> {
    const other = this.validate(username);
    const me = this.me();
    const games: GameSummary[] = [];
    for (const month of (await this.deps.source.months(me)).slice(0, HEAD_TO_HEAD_MONTHS)) {
      games.push(...(await this.deps.source.monthGames(me, month)));
    }
    return this.deps.review.listItems(headToHeadGames(games, me, other));
  }
}
