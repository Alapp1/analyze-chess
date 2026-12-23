// The review service on the website. Games and settings come from the server; the analysis runs
// here, with the same scheduler the local app uses. The results are kept in this browser, and in
// the account of whoever is signed in (account.ts).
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
  ) {}

  /** The scheduler needs the opening book, to tell book moves. */
  private getScheduler(): Promise<AnalysisScheduler> {
    if (!this.scheduler) {
      this.scheduler = this.openingBook().then((entries) => {
        const scheduler = new AnalysisScheduler({ engine: this.engine, cache: this.storage, isBook: createOpeningBook(entries).isBook }, FULL, QUICK, this.helpers);
        scheduler.subscribe((e) => {
          if (e.type === 'done') void this.storage.putAccuracy(this.accuracyKey(e.gameId), e.analysis.accuracy);
          for (const event of reviewEvents(e)) for (const l of this.listeners) l(event);
        });
        return scheduler;
      });
      this.scheduler.catch(() => (this.scheduler = null)); // offline: try again next time
    }
    return this.scheduler;
  }

  /** Accuracies from older labeling rules or another engine don't count. */
  private accuracyKey(gameId: string): string {
    return `${ANALYSIS_VERSION}/${this.engine.id}/${gameId}`;
  }

  /** Games from the server, with what's known here about their analysis. */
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
    const accuracy = await this.storage.getAccuracy(this.accuracyKey(id));
    return accuracy ? { state: 'done', accuracy } : { state: 'none' };
  }

  private async view(id: string, analyze: boolean): Promise<GameView> {
    const imported = await this.storage.getImported(id);
    const [base, scheduler] = await Promise.all([imported ? this.importedView(imported) : this.http.peekGame(id), this.getScheduler()]);
    const finished = await scheduler.cachedGame(base.game);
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

  /** Pasted games are read here, and kept with the reviews. */
  async importPgn(pgn: string): Promise<{ id: string }> {
    if (!pgn.trim()) throw new Error('empty PGN');
    const game = parseGame(pgn);
    if (game.moves.length === 0) throw new Error('the PGN has no moves');
    const summary = importedSummary(game, pgn, Date.now());
    await this.storage.putImported(summary);
    return { id: summary.id };
  }

  recentGames = async (username?: string) => this.withAnalysis(await this.http.recentGames(username));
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
