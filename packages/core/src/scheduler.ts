import {
  analysisBudget,
  analysisKey,
  EarlyStop,
  finishAnalysis,
  settledBetween,
  gamePositions,
  partialLabels,
  positionCacheKey,
  terminalState,
  uniformSettings,
  type AnalyzeDeps,
  type GameAnalysis,
} from './analyze.ts';
import type { LiveListener } from './games.ts';
import type { LabeledMove } from './labels.ts';
import type { ParsedGame } from './pgn.ts';
import type { EngineSettings, PositionEval } from './ports.ts';

/** `open`: the game on screen. `background`: pre-analysis. Live eval runs above both. */
export type Priority = 'open' | 'background';

/**
 * `quick`: the fast first pass for the game on screen. `full`: the full analysis. `refining`: the
 * full analysis after a quick pass, which is already showing.
 */
export type AnalysisPhase = 'quick' | 'full' | 'refining';

export type SchedulerEvent =
  | { type: 'queued'; gameId: string; priority: Priority }
  | {
      type: 'progress';
      gameId: string;
      phase: AnalysisPhase;
      /** The position just evaluated (0 = the start). */
      index: number;
      done: number;
      total: number;
      /** Labels from the best evaluations so far (full where done, else quick). */
      moves: LabeledMove[];
      position: PositionEval;
    }
  | { type: 'provisional'; gameId: string; analysis: GameAnalysis }
  | { type: 'done'; gameId: string; analysis: GameAnalysis }
  | { type: 'error'; gameId: string; message: string };

export interface JobStatus {
  state: 'queued' | 'running';
  priority: Priority;
  phase: AnalysisPhase;
  done: number;
  total: number;
}

/** Default budget for a live search: long enough to go deep, bounded so it doesn't run forever. */
export const LIVE_SETTINGS: EngineSettings = { nodes: 30_000_000, multiPv: 3 };

/** The quick first pass for the game on screen: about a tenth of a second per position. */
export const QUICK_SETTINGS: EngineSettings = { nodes: 250_000, multiPv: 3 };

interface Job {
  id: string;
  game: ParsedGame;
  fens: string[];
  priority: Priority;
  /** Ordering: open jobs run most-recently-opened first; background jobs run in enqueue order. */
  order: number;
  checkedCache: boolean;
  /** Full-analysis evaluations, in order from the start. */
  positions: PositionEval[];
  /** Quick-pass evaluations by position, for positions the full analysis hasn't reached. */
  quick: (PositionEval | undefined)[];
  /** The analysis from the quick pass, once every position has an evaluation. */
  provisional: GameAnalysis | null;
  promise: Promise<GameAnalysis>;
  resolve: (a: GameAnalysis) => void;
  reject: (e: Error) => void;
}

interface LiveRequest {
  token: number;
  fen: string;
  settings: EngineSettings;
  listener: LiveListener;
}

/**
 * Runs everything on a single engine, one search at a time:
 * 1. live eval (the position you're exploring), 2. the open game, 3. pre-analysis.
 *
 * Game analysis is split per position, so a newly opened game takes over after the current
 * position's search. A live request takes over immediately: the running game search is stopped
 * and its (shallow) result discarded, then that position is redone later. Paused jobs resume
 * exactly where they stopped.
 */
export class AnalysisScheduler {
  private jobs = new Map<string, Job>();
  private seq = 0;
  private running = false;
  private current: Job | null = null;
  private listeners = new Set<(e: SchedulerEvent) => void>();
  private idleWaiters: (() => void)[] = [];
  private live: LiveRequest | null = null;
  /** What the engine is searching right now. */
  private searching: { kind: 'game' } | { kind: 'live'; token: number } | null = null;
  /** Set when a game search was stopped to make way for live eval; its result is thrown away. */
  private gameSearchPreempted = false;

  /**
   * `settings` is the full analysis (with `easy` rules to spend less on easy positions); `quick`,
   * when given, is a fast first pass run for games opened on screen, so their review shows at once.
   */
  constructor(
    private deps: AnalyzeDeps,
    readonly settings: EngineSettings,
    readonly quick: EngineSettings | null = null,
  ) {}

  subscribe(listener: (e: SchedulerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(e: SchedulerEvent): void {
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        // A failing listener must not break analysis.
      }
    }
  }

  /** Cache key under which this scheduler stores `game`'s finished analysis. */
  keyFor(game: ParsedGame): string {
    return analysisKey(this.deps.engine.id, this.settings, game);
  }

  /** A finished analysis of `game` from the cache: under the current settings, or an older uniform-budget one (at least as good). */
  async cachedGame(game: ParsedGame): Promise<GameAnalysis | null> {
    const cache = this.deps.cache;
    if (!cache) return null;
    const found = (await cache.getGame(this.keyFor(game))) as GameAnalysis | null | undefined;
    if (found || !this.settings.easy) return found ?? null;
    return ((await cache.getGame(analysisKey(this.deps.engine.id, uniformSettings(this.settings), game))) as GameAnalysis | null | undefined) ?? null;
  }

  /** The quick-pass analysis of a job whose full analysis is still running. */
  provisional(gameId: string): GameAnalysis | null {
    return this.jobs.get(gameId)?.provisional ?? null;
  }

  /**
   * Queues a game, or raises its priority if it's already queued (progress is kept).
   * Enqueuing the same id twice returns the same promise.
   */
  enqueue(gameId: string, game: ParsedGame, priority: Priority): Promise<GameAnalysis> {
    const existing = this.jobs.get(gameId);
    if (existing) {
      if (priority === 'open') {
        existing.priority = 'open';
        existing.order = ++this.seq;
      }
      return existing.promise;
    }
    let resolve!: (a: GameAnalysis) => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<GameAnalysis>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    // Callers that only fire-and-forget (pre-analysis) shouldn't see unhandled rejections.
    promise.catch(() => undefined);
    const job: Job = {
      id: gameId,
      game,
      fens: gamePositions(game),
      priority,
      order: ++this.seq,
      checkedCache: false,
      positions: [],
      quick: [],
      provisional: null,
      promise,
      resolve,
      reject,
    };
    this.jobs.set(gameId, job);
    this.emit({ type: 'queued', gameId, priority });
    void this.pump();
    return promise;
  }

  /**
   * Searches `fen` ahead of all game analysis, streaming results to `listener` (throttling is
   * the caller's job). A new live request replaces the previous one. Returns a stop function.
   */
  liveEval(fen: string, listener: LiveListener, settings: EngineSettings = LIVE_SETTINGS): () => void {
    const terminal = terminalState(fen);
    if (terminal) {
      listener({ fen, lines: [], terminal }, true);
      return () => {};
    }
    const token = ++this.seq;
    this.live = { token, fen, settings, listener };
    if (this.searching?.kind === 'game') this.gameSearchPreempted = true;
    if (this.searching) this.deps.engine.stop();
    void this.pump();
    return () => {
      if (this.live?.token === token) this.live = null;
      if (this.searching?.kind === 'live' && this.searching.token === token) this.deps.engine.stop();
    };
  }

  status(gameId: string): JobStatus | null {
    const job = this.jobs.get(gameId);
    if (!job) return null;
    const phase = this.phaseOf(job);
    return {
      state: job === this.current ? 'running' : 'queued',
      priority: job.priority,
      phase,
      done: phase === 'quick' ? this.best(job).length : job.positions.length,
      total: job.fens.length,
    };
  }

  /** Labels for the moves analyzed so far in a queued or running job (full where done, else quick). */
  partial(gameId: string): LabeledMove[] {
    const job = this.jobs.get(gameId);
    return job ? partialLabels(job.game, this.best(job), this.deps) : [];
  }

  /** Position evaluations so far in a queued or running job (full where done, else quick). */
  partialPositions(gameId: string): PositionEval[] {
    const job = this.jobs.get(gameId);
    return job ? this.best(job) : [];
  }

  /** The best evaluation of each position from the start, as far as there are any. */
  private best(job: Job): PositionEval[] {
    const out: PositionEval[] = [];
    for (let i = 0; i < job.fens.length; i++) {
      const ev = job.positions[i] ?? job.quick[i];
      if (!ev) break;
      out.push(ev);
    }
    return out;
  }

  private phaseOf(job: Job): AnalysisPhase {
    if (job.provisional) return 'refining';
    return this.wantsQuick(job) ? 'quick' : 'full';
  }

  /** Open games get a quick pass first, unless the full analysis has nearly finished anyway. */
  private wantsQuick(job: Job): boolean {
    return !!this.quick && job.priority === 'open' && !job.provisional && job.fens.length - job.positions.length > 2;
  }

  /** Ids of queued/running jobs, in the order they'll run. */
  queue(): string[] {
    return this.ordered().map((j) => j.id);
  }

  /** Resolves when there's no work left, live searches included (for tests and shutdown). */
  idle(): Promise<void> {
    if (!this.running && this.jobs.size === 0 && !this.live) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private ordered(): Job[] {
    const all = [...this.jobs.values()];
    const open = all.filter((j) => j.priority === 'open').sort((a, b) => b.order - a.order);
    const background = all.filter((j) => j.priority === 'background').sort((a, b) => a.order - b.order);
    return [...open, ...background];
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        if (this.live) {
          this.current = null;
          await this.runLive(this.live);
          continue;
        }
        const job = this.ordered()[0];
        if (!job) break;
        this.current = job;
        await this.step(job);
      }
    } finally {
      this.current = null;
      this.running = false;
      const waiters = this.idleWaiters.splice(0);
      for (const w of waiters) w();
    }
  }

  private async runLive(req: LiveRequest): Promise<void> {
    const isCurrent = () => this.live?.token === req.token;
    this.searching = { kind: 'live', token: req.token };
    try {
      const result = await this.deps.engine.analyze(req.fen, req.settings, (partial) => {
        if (isCurrent()) req.listener(partial, false);
      });
      if (isCurrent()) req.listener(result, true);
    } catch {
      // Engine failure during live eval: drop the request; game jobs report their own errors.
    } finally {
      this.searching = null;
      if (isCurrent()) this.live = null;
    }
  }

  /**
   * Evaluates position `index` of `job`: cache, terminal check, or a search that live eval may
   * preempt (then null). The quick pass also takes any better cached result; the full pass spends
   * less on easy positions and may stop early when the search has settled.
   */
  private async evaluate(job: Job, index: number, quick: boolean): Promise<PositionEval | null> {
    const fen = job.fens[index]!;
    const terminal = terminalState(fen);
    if (terminal) return { fen, lines: [], terminal };
    const settings = quick ? this.quick! : this.settings;
    const keys = [positionCacheKey(this.deps.engine.id, settings, fen)];
    if (quick) keys.push(positionCacheKey(this.deps.engine.id, this.settings, fen));
    if (this.settings.easy) keys.push(positionCacheKey(this.deps.engine.id, uniformSettings(this.settings), fen));
    for (const key of keys) {
      const cached = await this.deps.cache?.getPosition(key);
      if (cached) return cached;
    }
    if (this.live) return null; // live eval arrived meanwhile; let it go first
    const nodes = quick ? settings.nodes : analysisBudget(job.game, index, this.deps.isBook, settings);
    const easy = !quick && settings.easy && nodes === settings.nodes ? settings.easy : null;
    let ev: PositionEval | null;
    if (easy?.mode === 'restart') {
      // A search of exactly `stopAfter` nodes; settled → done, else search again with the full budget.
      let earlier: PositionEval | null = null;
      ev = await this.search(fen, { nodes: easy.stopAfter, multiPv: settings.multiPv }, (partial, used) => {
        if (!earlier && used >= easy.stopAfter / 2 && partial.lines.length) earlier = partial;
      });
      if (ev && earlier && !settledBetween(earlier, ev, easy)) ev = await this.search(fen, { nodes, multiPv: settings.multiPv });
    } else {
      const early = easy ? new EarlyStop(easy) : null;
      ev = await this.search(fen, { nodes, multiPv: settings.multiPv }, (partial, used) => {
        if (early?.update(partial, used) && !this.gameSearchPreempted) this.deps.engine.stop();
      });
    }
    if (!ev) return null;
    await this.deps.cache?.putPosition(keys[0]!, ev);
    return ev;
  }

  /** One game search; null when live eval preempted it. */
  private async search(fen: string, settings: EngineSettings, onInfo?: (partial: PositionEval, nodes: number) => void): Promise<PositionEval | null> {
    this.searching = { kind: 'game' };
    this.gameSearchPreempted = false;
    let ev: PositionEval;
    try {
      ev = await this.deps.engine.analyze(fen, settings, onInfo);
    } finally {
      this.searching = null;
    }
    return this.gameSearchPreempted ? null : ev;
  }

  /** Does one unit of work on `job`: a cache check, or one position (quick pass first for open games). */
  private async step(job: Job): Promise<void> {
    try {
      if (!job.checkedCache) {
        job.checkedCache = true;
        const cached = await this.cachedGame(job.game);
        if (cached) return this.complete(job, cached);
      }
      if (this.wantsQuick(job)) return await this.stepQuick(job);
      const index = job.positions.length;
      const ev = await this.evaluate(job, index, false);
      if (!ev) return; // preempted by live eval; this position is redone next time
      job.positions.push(ev);
      job.quick[index] = undefined;
      this.emitProgress(job, index, ev, job.provisional ? 'refining' : 'full', job.positions.length);
      if (job.positions.length === job.fens.length) {
        const analysis = finishAnalysis(job.game, job.positions, this.deps, this.settings);
        await this.deps.cache?.putGame(analysis.key, analysis);
        this.complete(job, analysis);
      }
    } catch (err) {
      this.jobs.delete(job.id);
      const message = err instanceof Error ? err.message : String(err);
      this.emit({ type: 'error', gameId: job.id, message });
      job.reject(err instanceof Error ? err : new Error(message));
    }
  }

  private async stepQuick(job: Job): Promise<void> {
    let index = job.positions.length;
    while (index < job.fens.length && job.quick[index]) index++;
    if (index < job.fens.length) {
      const ev = await this.evaluate(job, index, true);
      if (!ev) return;
      job.quick[index] = ev;
      this.emitProgress(job, index, ev, 'quick', this.best(job).length);
      if (index < job.fens.length - 1) return;
    }
    const best = this.best(job);
    job.provisional = { ...finishAnalysis(job.game, best, this.deps, this.quick!), provisional: true };
    this.emit({ type: 'provisional', gameId: job.id, analysis: job.provisional });
  }

  private emitProgress(job: Job, index: number, position: PositionEval, phase: AnalysisPhase, done: number): void {
    this.emit({
      type: 'progress',
      gameId: job.id,
      phase,
      index,
      done,
      total: job.fens.length,
      moves: partialLabels(job.game, this.best(job), this.deps),
      position,
    });
  }

  private complete(job: Job, analysis: GameAnalysis): void {
    this.jobs.delete(job.id);
    this.emit({ type: 'done', gameId: job.id, analysis });
    job.resolve(analysis);
  }
}
