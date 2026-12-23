import {
  gameKey,
  gamePositions,
  openingAt,
  type OpeningBook,
  type OpeningEntry,
  parseGame,
  PgnParseError,
  type AnalysisCache,
  type AnalysisScheduler,
  type AnalysisState,
  type GameAnalysis,
  type GameListItem,
  type GameSource,
  type GameSummary,
  type GameView,
  type LiveListener,
  type ParsedGame,
  type ReviewEvent,
  type ReviewService,
  type Settings,
} from '@app/core';
import type { AppStore } from './db.ts';

/** How many recent games the home screen lists. */
export const RECENT_GAMES = 30;

export class NotFoundError extends Error {}
export class BadRequestError extends Error {}

export interface LocalReviewDeps {
  source: GameSource;
  scheduler: AnalysisScheduler;
  cache: AnalysisCache;
  store: AppStore;
  openings?: { book: OpeningBook; entries: OpeningEntry[] };
}

/** ReviewService running in-process on the local server. */
export class LocalReviewService implements ReviewService {
  private parsed = new Map<string, ParsedGame>();
  private errors = new Map<string, string>();

  constructor(private deps: LocalReviewDeps) {}

  async getSettings(): Promise<Settings> {
    return this.deps.store.getSettings();
  }

  async saveSettings(patch: Partial<Settings>): Promise<Settings> {
    const clean: Partial<Settings> = {};
    if (patch.username !== undefined) {
      const u = patch.username?.trim() ?? '';
      if (u && !/^[A-Za-z0-9_-]{2,30}$/.test(u)) throw new BadRequestError('invalid chess.com username');
      clean.username = u || null;
    }
    if (patch.preAnalyzeCount !== undefined) {
      const n = Number(patch.preAnalyzeCount);
      if (!Number.isInteger(n) || n < 0 || n > 50) throw new BadRequestError('preAnalyzeCount must be 0–50');
      clean.preAnalyzeCount = n;
    }
    return this.deps.store.saveSettings(clean);
  }

  private parse(summary: GameSummary): ParsedGame {
    let game = this.parsed.get(summary.id);
    if (!game) {
      game = parseGame(summary.pgn);
      this.parsed.set(summary.id, game);
    }
    return game;
  }

  private async cachedAnalysis(game: ParsedGame): Promise<GameAnalysis | null> {
    return (await this.deps.cache.getGame(this.deps.scheduler.keyFor(game))) as GameAnalysis | null;
  }

  private async stateOf(id: string, game: ParsedGame): Promise<AnalysisState> {
    const job = this.deps.scheduler.status(id);
    if (job) return { state: job.state, done: job.done, total: job.total };
    const error = this.errors.get(id);
    if (error) return { state: 'error', message: error };
    const cached = await this.cachedAnalysis(game);
    return cached ? { state: 'done', accuracy: cached.accuracy } : { state: 'none' };
  }

  private enqueue(id: string, game: ParsedGame, priority: 'open' | 'background'): void {
    this.errors.delete(id);
    this.deps.scheduler.enqueue(id, game, priority).catch((err: unknown) => {
      this.errors.set(id, err instanceof Error ? err.message : String(err));
    });
  }

  async recentGames(): Promise<GameListItem[]> {
    const settings = this.deps.store.getSettings();
    if (!settings.username) throw new BadRequestError('no chess.com username set');
    const summaries = await this.deps.source.recentGames(settings.username, RECENT_GAMES);
    return this.toItems(summaries.slice(0, RECENT_GAMES), settings.preAnalyzeCount);
  }

  async months(): Promise<string[]> {
    return this.deps.source.months(this.requireUsername());
  }

  async monthGames(month: string): Promise<GameListItem[]> {
    return this.toItems(await this.deps.source.monthGames(this.requireUsername(), month), 0);
  }

  private requireUsername(): string {
    const { username } = this.deps.store.getSettings();
    if (!username) throw new BadRequestError('no chess.com username set');
    return username;
  }

  /** Stores summaries (so openGame can find them), adds analysis states, and pre-analyzes the first `preAnalyze`. */
  private async toItems(summaries: GameSummary[], preAnalyze: number): Promise<GameListItem[]> {
    this.deps.store.putGames(summaries);
    const items: GameListItem[] = [];
    for (const [i, summary] of summaries.entries()) {
      let game: ParsedGame;
      try {
        game = this.parse(summary);
      } catch (err) {
        items.push({ summary, analysis: { state: 'error', message: `unreadable PGN: ${(err as Error).message}` } });
        continue;
      }
      let analysis = await this.stateOf(summary.id, game);
      // Pre-analysis covers only the newest N games, so the latest game is ready when opened.
      if (i < preAnalyze && analysis.state === 'none') {
        this.enqueue(summary.id, game, 'background');
        analysis = await this.stateOf(summary.id, game);
      }
      items.push({ summary, analysis, opening: this.deps.openings ? openingAt(this.deps.openings.book, gamePositions(game)) : null });
    }
    return items;
  }

  async openGame(id: string): Promise<GameView> {
    const summary = this.deps.store.getGame(id);
    if (!summary) throw new NotFoundError(`unknown game ${id}`);
    const game = this.parse(summary);
    const analysis = await this.cachedAnalysis(game);
    if (!analysis) this.enqueue(id, game, 'open');
    return {
      summary,
      game,
      analysis,
      partial: analysis ? [] : this.deps.scheduler.partial(id),
      partialPositions: analysis ? [] : this.deps.scheduler.partialPositions(id),
      status: await this.stateOf(id, game),
    };
  }

  async importPgn(pgn: string): Promise<{ id: string }> {
    if (typeof pgn !== 'string' || !pgn.trim()) throw new BadRequestError('empty PGN');
    let game: ParsedGame;
    try {
      game = parseGame(pgn);
    } catch (err) {
      throw new BadRequestError(err instanceof PgnParseError ? err.message : 'unreadable PGN');
    }
    if (game.moves.length === 0) throw new BadRequestError('the PGN has no moves');
    const summary = importedSummary(game, pgn, Date.now());
    this.deps.store.putGames([summary]);
    this.parsed.set(summary.id, game);
    return { id: summary.id };
  }

  async openingBook(): Promise<OpeningEntry[]> {
    return this.deps.openings?.entries ?? [];
  }

  liveEval(fen: string, listener: LiveListener): () => void {
    return this.deps.scheduler.liveEval(fen, listener);
  }

  subscribe(listener: (e: ReviewEvent) => void): () => void {
    return this.deps.scheduler.subscribe((e) => {
      switch (e.type) {
        case 'queued':
          return listener({ type: 'status', gameId: e.gameId, status: { state: 'queued', done: 0, total: 0 } });
        case 'progress':
          return listener({ type: 'progress', gameId: e.gameId, done: e.done, total: e.total, moves: e.moves, position: e.position });
        case 'done':
          listener({ type: 'done', gameId: e.gameId, analysis: e.analysis });
          return listener({ type: 'status', gameId: e.gameId, status: { state: 'done', accuracy: e.analysis.accuracy } });
        case 'error':
          return listener({ type: 'status', gameId: e.gameId, status: { state: 'error', message: e.message } });
      }
    });
  }
}

const RESULT_CODES: Record<string, [string, string]> = {
  '1-0': ['win', 'lose'],
  '0-1': ['lose', 'win'],
  '1/2-1/2': ['agreed', 'agreed'],
};

/** A GameSummary for a pasted/uploaded PGN. The id is derived from the moves, so re-importing is idempotent. */
export function importedSummary(game: ParsedGame, pgn: string, now: number): GameSummary {
  const h = game.headers;
  const [wr, br] = RESULT_CODES[h.Result ?? ''] ?? ['unknown', 'unknown'];
  const date = (h.UTCDate ?? h.Date ?? '').replace(/\./g, '-');
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T${h.UTCTime ?? '12:00:00'}Z`) : NaN;
  return {
    id: `pgn-${gameKey(game)}`,
    url: '',
    endTime: Number.isFinite(parsedDate) ? parsedDate : now,
    timeClass: 'imported',
    timeControl: h.TimeControl ?? '-',
    rated: false,
    white: { username: h.White && h.White !== '?' ? h.White : 'White', rating: Number(h.WhiteElo) || 0, result: wr },
    black: { username: h.Black && h.Black !== '?' ? h.Black : 'Black', rating: Number(h.BlackElo) || 0, result: br },
    pgn,
  };
}
