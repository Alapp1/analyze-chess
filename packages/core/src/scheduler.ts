import {
  analysisKey,
  finishAnalysis,
  gamePositions,
  partialLabels,
  positionCacheKey,
  terminalState,
  type AnalyzeDeps,
  type GameAnalysis,
} from './analyze.ts';
import type { LiveListener } from './games.ts';
import type { LabeledMove } from './labels.ts';
import type { ParsedGame } from './pgn.ts';
import type { EngineSettings, PositionEval } from './ports.ts';

/** `open`: the game on screen. `background`: pre-analysis. Live eval runs above both. */
export type Priority = 'open' | 'background';

export type SchedulerEvent =
  | { type: 'queued'; gameId: string; priority: Priority }
  | { type: 'progress'; gameId: string; done: number; total: number; moves: LabeledMove[]; position: PositionEval }
  | { type: 'done'; gameId: string; analysis: GameAnalysis }
  | { type: 'error'; gameId: string; message: string };

export interface JobStatus {
  state: 'queued' | 'running';
  priority: Priority;
  done: number;
  total: number;
}

/** Default budget for a live search: long enough to go deep, bounded so it doesn't run forever. */
export const LIVE_SETTINGS: EngineSettings = { nodes: 30_000_000, multiPv: 3 };

interface Job {
  id: string;
  game: ParsedGame;
  fens: string[];
  priority: Priority;
  /** Ordering: open jobs run most-recently-opened first; background jobs run in enqueue order. */
  order: number;
  checkedCache: boolean;
  positions: PositionEval[];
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

  constructor(
    private deps: AnalyzeDeps,
    readonly settings: EngineSettings,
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
    return {
      state: job === this.current ? 'running' : 'queued',
      priority: job.priority,
      done: job.positions.length,
      total: job.fens.length,
    };
  }

  /** Labels for the moves analyzed so far in a queued or running job. */
  partial(gameId: string): LabeledMove[] {
    const job = this.jobs.get(gameId);
    return job ? partialLabels(job.game, job.positions, this.deps) : [];
  }

  /** Position evaluations so far in a queued or running job. */
  partialPositions(gameId: string): PositionEval[] {
    return this.jobs.get(gameId)?.positions.slice() ?? [];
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

  /** Evaluates one game position: cache, terminal check, or a search that live eval may preempt. */
  private async evaluate(fen: string): Promise<PositionEval | null> {
    const terminal = terminalState(fen);
    if (terminal) return { fen, lines: [], terminal };
    const key = positionCacheKey(this.deps.engine.id, this.settings, fen);
    const cached = await this.deps.cache?.getPosition(key);
    if (cached) return cached;
    if (this.live) return null; // live eval arrived meanwhile; let it go first
    this.searching = { kind: 'game' };
    this.gameSearchPreempted = false;
    let ev: PositionEval;
    try {
      ev = await this.deps.engine.analyze(fen, this.settings);
    } finally {
      this.searching = null;
    }
    if (this.gameSearchPreempted) return null;
    await this.deps.cache?.putPosition(key, ev);
    return ev;
  }

  /** Does one unit of work on `job`: a cache check, or one position. */
  private async step(job: Job): Promise<void> {
    try {
      if (!job.checkedCache) {
        job.checkedCache = true;
        const cached = (await this.deps.cache?.getGame(this.keyFor(job.game))) as GameAnalysis | null | undefined;
        if (cached) return this.complete(job, cached);
      }
      const ev = await this.evaluate(job.fens[job.positions.length]!);
      if (!ev) return; // preempted by live eval; this position is redone next time
      job.positions.push(ev);
      this.emit({
        type: 'progress',
        gameId: job.id,
        done: job.positions.length,
        total: job.fens.length,
        moves: partialLabels(job.game, job.positions, this.deps),
        position: ev,
      });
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

  private complete(job: Job, analysis: GameAnalysis): void {
    this.jobs.delete(job.id);
    this.emit({ type: 'done', gameId: job.id, analysis });
    job.resolve(analysis);
  }
}
