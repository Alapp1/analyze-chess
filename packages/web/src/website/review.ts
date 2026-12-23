// The review service on the website. Games and settings come from the server; the analysis runs
// here, with the same scheduler the local app uses. Finished analyses are kept in this browser, and
// with the account when signed in.
import {
  ANALYSIS_VERSION,
  AnalysisScheduler,
  createGameNamer,
  createOpeningBook,
  easyRulesFor,
  importedSummary,
  jobState,
  parseGame,
  reviewEvents,
  type AnalysisState,
  type Engine,
  type GameAnalysis,
  type EngineSettings,
  type GameListItem,
  type GameSummary,
  type GameView,
  type LiveListener,
  type ParsedGame,
  type ReviewEvent,
  type ReviewService,
  type Settings,
} from '@app/core';
import type { AccountAnalyses, AccountAnalysis } from './account.ts';
import type { BrowserStorage } from './storage.ts';

// Smaller budgets than the local app's, for whatever device this is. A game's positions are spread
// over several engines (`engineCount`), so the time depends on how many cores there are.
const FULL_NODES = 1_000_000;
const FULL: EngineSettings = { nodes: FULL_NODES, multiPv: 3, easy: easyRulesFor(FULL_NODES) };
const QUICK: EngineSettings = { nodes: 100_000, multiPv: 3 };
/** Live evaluation of the position on the board: it shouldn't run a phone's battery down. */
const LIVE: EngineSettings = { nodes: 5_000_000, multiPv: 3 };

export class BrowserReviewService implements ReviewService {
  private listeners = new Set<(e: ReviewEvent) => void>();
  private errors = new Map<string, string>();
  private scheduler: Promise<AnalysisScheduler> | null = null;

  constructor(
    private http: ReviewService,
    private engine: Engine,
    private storage: BrowserStorage,
    /** More engines like `engine`, to analyze a game's positions in parallel. */
    private helpers: Engine[] = [],
    private account: AccountAnalyses | null = null,
  ) {}

  /** The scheduler needs the opening book, to tell book moves. */
  private getScheduler(): Promise<AnalysisScheduler> {
    if (!this.scheduler) {
      this.scheduler = this.openingBook().then((entries) => {
        const scheduler = new AnalysisScheduler({ engine: this.engine, cache: this.storage, isBook: createOpeningBook(entries).isBook }, FULL, QUICK, this.helpers);
        scheduler.subscribe((e) => {
          if (e.type === 'done') {
            void this.storage.putAccuracy(this.accuracyKey(e.gameId), e.analysis.accuracy);
            void this.keepInAccount(e.gameId, e.analysis);
          }
          for (const event of reviewEvents(e)) for (const l of this.listeners) l(event);
        });
        return scheduler;
      });
      this.scheduler.catch(() => (this.scheduler = null)); // offline: try again next time
    }
    return this.scheduler;
  }

  /** What the account already has, by game. Null when signed out; asked for again after a failure. */
  private inAccount: Promise<Map<string, AccountAnalysis> | null> | null = null;
  private accountIndex(): Promise<Map<string, AccountAnalysis> | null> {
    if (!this.account) return Promise.resolve(null);
    this.inAccount ??= this.account.list().then(
      (list) => list && new Map(list.map((a) => [a.gameId, a])),
      () => (this.inAccount = null),
    );
    return this.inAccount;
  }

  /** Adds a finished analysis to the account, unless it's there. If that fails, opening the game tries again. */
  private async keepInAccount(id: string, analysis: GameAnalysis): Promise<void> {
    // Pasted games aren't sent: the account's other browsers don't have the game.
    if (await this.storage.getImported(id)) return;
    const index = await this.accountIndex();
    if (!index || index.get(id)?.key === analysis.key) return;
    try {
      await this.account!.put(id, analysis);
      index.set(id, { gameId: id, key: analysis.key, accuracy: analysis.accuracy });
    } catch {
      // Offline or signed out: it's still in this browser.
    }
  }

  /** The account's analysis of a game, if it's what this browser would come up with itself. */
  private async fromAccount(id: string, key: string): Promise<GameAnalysis | null> {
    if ((await this.accountIndex())?.get(id)?.key !== key) return null;
    try {
      const analysis = await this.account!.get(id);
      if (analysis.key !== key) return null;
      await this.storage.putGame(key, analysis);
      return analysis;
    } catch {
      return null; // analyze it here instead
    }
  }

  /** Accuracies from older labeling rules or another engine don't count. */
  private accuracyKey(gameId: string): string {
    return `${ANALYSIS_VERSION}/${this.engine.id}/${gameId}`;
  }

  /** Games from the server, with what this browser knows about their analysis. */
  async withAnalysis(items: GameListItem[]): Promise<GameListItem[]> {
    const scheduler = await this.scheduler;
    return Promise.all(
      items.map(async (item): Promise<GameListItem> => {
        if (item.analysis.state === 'error') return item;
        return { ...item, analysis: await this.stateOf(item.summary.id, scheduler) };
      }),
    );
  }

  private async stateOf(id: string, scheduler: AnalysisScheduler | null): Promise<AnalysisState> {
    const job = scheduler && jobState(scheduler, id);
    if (job) return job;
    const message = this.errors.get(id);
    if (message) return { state: 'error', message };
    const kept = (await this.accountIndex())?.get(id);
    const current = kept?.key.startsWith(`v${ANALYSIS_VERSION}|${this.engine.id}|`);
    const accuracy = (await this.storage.getAccuracy(this.accuracyKey(id))) ?? (current ? kept!.accuracy : null);
    return accuracy ? { state: 'done', accuracy } : { state: 'none' };
  }

  private async view(id: string, analyze: boolean): Promise<GameView> {
    const imported = await this.storage.getImported(id);
    const [base, scheduler] = await Promise.all([imported ? this.importedView(imported) : this.http.peekGame(id), this.getScheduler()]);
    const local = await scheduler.cachedGame(base.game);
    if (local) void this.keepInAccount(id, local); // finished before signing in, or while offline
    const finished = local ?? (imported ? null : await this.fromAccount(id, scheduler.keyFor(base.game)));
    if (finished) await this.storage.putAccuracy(this.accuracyKey(id), finished.accuracy);
    else if (analyze) {
      this.errors.delete(id);
      scheduler.enqueue(id, base.game, 'open').catch((err: unknown) => this.errors.set(id, err instanceof Error ? err.message : String(err)));
    }
    return {
      ...base,
      analysis: finished ?? scheduler.provisional(id),
      partial: finished ? [] : scheduler.partial(id),
      partialPositions: finished ? [] : scheduler.partialPositions(id),
      status: finished ? { state: 'done', accuracy: finished.accuracy } : await this.stateOf(id, scheduler),
    };
  }

  private async importedView(summary: GameSummary): Promise<GameView> {
    const game: ParsedGame = parseGame(summary.pgn);
    const [entries, theory] = await Promise.all([this.openingBook(), this.openingTheory()]);
    const opening = createGameNamer({ book: createOpeningBook(entries), theory })(game);
    return { summary, game, analysis: null, partial: [], partialPositions: [], status: { state: 'none' }, opening };
  }

  openGame = (id: string) => this.view(id, true);
  peekGame = (id: string) => this.view(id, false);

  /** Pasted games stay in this browser: nobody else has a use for them. */
  async importPgn(pgn: string): Promise<{ id: string }> {
    if (!pgn.trim()) throw new Error('empty PGN');
    const game = parseGame(pgn);
    if (game.moves.length === 0) throw new Error('the PGN has no moves');
    const summary = importedSummary(game, pgn, Date.now());
    await this.storage.putImported(summary);
    return { id: summary.id };
  }

  recentGames = async (username?: string) => {
    void this.accountIndex(); // at the same time, since the list needs both
    return this.withAnalysis(await this.http.recentGames(username));
  };
  monthGames = async (month: string, username?: string) => this.withAnalysis(await this.http.monthGames(month, username));
  months = (username?: string) => this.http.months(username);
  getSettings = () => this.http.getSettings();
  saveSettings = (settings: Partial<Settings>) => this.http.saveSettings(settings);
  // Both are large and the same for everyone, so they're only asked for once.
  private book: ReturnType<ReviewService['openingBook']> | null = null;
  private theory: ReturnType<ReviewService['openingTheory']> | null = null;
  openingBook() {
    this.book ??= this.http.openingBook();
    this.book.catch(() => (this.book = null));
    return this.book;
  }
  openingTheory() {
    this.theory ??= this.http.openingTheory();
    this.theory.catch(() => (this.theory = null));
    return this.theory;
  }

  subscribe(listener: (e: ReviewEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  liveEval(fen: string, listener: LiveListener): () => void {
    let stop: (() => void) | null = null;
    let stopped = false;
    this.getScheduler().then(
      (s) => {
        if (!stopped) stop = s.liveEval(fen, listener, LIVE);
      },
      () => {},
    );
    return () => {
      stopped = true;
      stop?.();
    };
  }
}
