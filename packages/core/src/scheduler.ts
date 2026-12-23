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
import type { Engine, EngineSettings, PositionEval } from './ports.ts';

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
  cacheCheck: 'todo' | 'running' | 'done';
  /** Engines working on this job right now. */
  active: number;
  /** Full-analysis evaluations, in order from the start. */
  positions: PositionEval[];
  /** Quick-pass evaluations by position, for positions the full analysis hasn't reached. */
  quick: (PositionEval | undefined)[];
  /** What the engines have taken on, and results that finished before an earlier position's. */
  full: PassProgress;
  quickPass: PassProgress;
  /** The analysis from the quick pass, once every position has an evaluation. */
  provisional: GameAnalysis | null;
  promise: Promise<GameAnalysis>;
  resolve: (a: GameAnalysis) => void;
  reject: (e: Error) => void;
}

/** One pass over a job's positions, which several engines may finish out of order. */
interface PassProgress {
  taken: Set<number>;
  ready: Map<number, PositionEval>;
}

type Work = { kind: 'cache' } | { kind: 'quick' | 'full'; index: number };

/** One engine and what it's doing. */
interface Lane {
  engine: Engine;
  running: boolean;
  searching: { kind: 'game' } | { kind: 'live'; token: number } | null;
  /** Set when a game search was stopped to make way for live eval; its result is thrown away. */
  preempted: boolean;
  /** A helper whose engine failed: it sits out until the next game is queued. */
  failed: boolean;
}

interface LiveRequest {
  token: number;
  fen: string;
  settings: EngineSettings;
  listener: LiveListener;
}

/**
 * Runs everything on one engine, or on a main engine plus helpers, one search at a time on each:
 * 1. live eval (the position you're exploring), 2. the open game, 3. pre-analysis.
 *
 * Game analysis is split per position, so a newly opened game takes over after the current
 * searches. Helpers take the next positions of the same game; results are still reported in game
 * order. A live request takes over the main engine immediately: its running game search is stopped
 * and its (shallow) result discarded, then that position is redone later. Helpers carry on with
 * the game meanwhile. Paused jobs resume exactly where they stopped.
 */
export class AnalysisScheduler {
  private jobs = new Map<string, Job>();
  private seq = 0;
  private main: Lane;
  private lanes: Lane[];
  private listeners = new Set<(e: SchedulerEvent) => void>();
  private idleWaiters: (() => void)[] = [];
  private live: LiveRequest | null = null;

  /**
   * `settings` is the full analysis (with `easy` rules to spend less on easy positions); `quick`,
   * when given, is a fast first pass run for games opened on screen, so their review shows at once.
   * `helpers` are more engines of the same build as `deps.engine`, to analyze positions in parallel.
   */
  constructor(
    private deps: AnalyzeDeps,
    readonly settings: EngineSettings,
    readonly quick: EngineSettings | null = null,
    helpers: Engine[] = [],
  ) {
    const lane = (engine: Engine): Lane => ({ engine, running: false, searching: null, preempted: false, failed: false });
    this.main = lane(deps.engine);
    this.lanes = [this.main, ...helpers.map(lane)];
  }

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
        this.wake();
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
      cacheCheck: 'todo',
      active: 0,
      positions: [],
      quick: [],
      full: { taken: new Set(), ready: new Map() },
      quickPass: { taken: new Set(), ready: new Map() },
      provisional: null,
      promise,
      resolve,
      reject,
    };
    this.jobs.set(gameId, job);
    this.emit({ type: 'queued', gameId, priority });
    for (const lane of this.lanes) lane.failed = false;
    this.wake();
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
    if (this.main.searching?.kind === 'game') this.main.preempted = true;
    if (this.main.searching) this.main.engine.stop();
    this.wake();
    return () => {
      if (this.live?.token === token) this.live = null;
      if (this.main.searching?.kind === 'live' && this.main.searching.token === token) this.main.engine.stop();
    };
  }

  status(gameId: string): JobStatus | null {
    const job = this.jobs.get(gameId);
    if (!job) return null;
    const phase = this.phaseOf(job);
    return {
      state: job.active > 0 ? 'running' : 'queued',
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
    if (!this.lanes.some((l) => l.running) && this.jobs.size === 0 && !this.live) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private ordered(): Job[] {
    const all = [...this.jobs.values()];
    const open = all.filter((j) => j.priority === 'open').sort((a, b) => b.order - a.order);
    const background = all.filter((j) => j.priority === 'background').sort((a, b) => a.order - b.order);
    return [...open, ...background];
  }

  /** Starts every engine that's idle; those with nothing to do stop again at once. */
  private wake(): void {
    for (const lane of this.lanes) if (!lane.running && !lane.failed) void this.run(lane);
  }

  private async run(lane: Lane): Promise<void> {
    lane.running = true;
    try {
      while (!lane.failed) {
        if (lane === this.main && this.live) {
          await this.runLive(this.live);
          continue;
        }
        const next = this.nextWork();
        if (!next) break;
        next.job.active++;
        try {
          await this.step(lane, next.job, next.work);
        } finally {
          next.job.active--;
        }
      }
    } finally {
      lane.running = false;
      if (!this.lanes.some((l) => l.running)) for (const w of this.idleWaiters.splice(0)) w();
    }
  }

  /** The most urgent work no engine has taken yet. */
  private nextWork(): { job: Job; work: Work } | null {
    for (const job of this.ordered()) {
      if (job.cacheCheck === 'todo') return { job, work: { kind: 'cache' } };
      if (job.cacheCheck === 'running') continue;
      for (const kind of this.wantsQuick(job) ? (['quick', 'full'] as const) : (['full'] as const)) {
        const { taken, ready } = kind === 'quick' ? job.quickPass : job.full;
        for (let index = job.positions.length; index < job.fens.length; index++) {
          if (!taken.has(index) && !ready.has(index) && !(kind === 'quick' && job.quick[index])) return { job, work: { kind, index } };
        }
      }
    }
    return null;
  }

  private async runLive(req: LiveRequest): Promise<void> {
    const isCurrent = () => this.live?.token === req.token;
    this.main.searching = { kind: 'live', token: req.token };
    try {
      const result = await this.main.engine.analyze(req.fen, req.settings, (partial) => {
        if (isCurrent()) req.listener(partial, false);
      });
      if (isCurrent()) req.listener(result, true);
    } catch {
      // Engine failure during live eval: drop the request; game jobs report their own errors.
    } finally {
      this.main.searching = null;
      if (isCurrent()) this.live = null;
    }
  }

  /**
   * Evaluates position `index` of `job`: cache, terminal check, or a search that live eval may
   * preempt (then null). The quick pass also takes any better cached result; the full pass spends
   * less on easy positions and may stop early when the search has settled.
   */
  private async evaluate(lane: Lane, job: Job, index: number, quick: boolean): Promise<PositionEval | null> {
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
    if (lane === this.main && this.live) return null; // live eval arrived meanwhile; let it go first
    const nodes = quick ? settings.nodes : analysisBudget(job.game, index, this.deps.isBook, settings);
    const easy = !quick && settings.easy && nodes === settings.nodes ? settings.easy : null;
    let ev: PositionEval | null;
    if (easy?.mode === 'restart') {
      // A search of exactly `stopAfter` nodes; settled → done, else search again with the full budget.
      let earlier: PositionEval | null = null;
      ev = await this.search(lane, fen, { nodes: easy.stopAfter, multiPv: settings.multiPv }, (partial, used) => {
        if (!earlier && used >= easy.stopAfter / 2 && partial.lines.length) earlier = partial;
      });
      if (ev && earlier && !settledBetween(earlier, ev, easy)) ev = await this.search(lane, fen, { nodes, multiPv: settings.multiPv });
    } else {
      const early = easy ? new EarlyStop(easy) : null;
      ev = await this.search(lane, fen, { nodes, multiPv: settings.multiPv }, (partial, used) => {
        if (early?.update(partial, used) && !lane.preempted) lane.engine.stop();
      });
    }
    if (!ev) return null;
    await this.deps.cache?.putPosition(keys[0]!, ev);
    return ev;
  }

  /** One game search; null when live eval preempted it. */
  private async search(lane: Lane, fen: string, settings: EngineSettings, onInfo?: (partial: PositionEval, nodes: number) => void): Promise<PositionEval | null> {
    lane.searching = { kind: 'game' };
    lane.preempted = false;
    let ev: PositionEval;
    try {
      ev = await lane.engine.analyze(fen, settings, onInfo);
    } finally {
      lane.searching = null;
    }
    return lane.preempted ? null : ev;
  }

  /** Does one unit of work on `job`: the cache check, or one position of a pass. */
  private async step(lane: Lane, job: Job, work: Work): Promise<void> {
    try {
      if (work.kind === 'cache') {
        job.cacheCheck = 'running';
        const cached = await this.cachedGame(job.game);
        if (cached) return this.complete(job, cached);
        job.cacheCheck = 'done';
        return this.wake(); // the helpers can start on its positions
      }
      const pass = work.kind === 'quick' ? job.quickPass : job.full;
      pass.taken.add(work.index);
      let ev: PositionEval | null;
      try {
        ev = await this.evaluate(lane, job, work.index, work.kind === 'quick');
      } finally {
        pass.taken.delete(work.index);
      }
      if (this.jobs.get(job.id) !== job) return; // it failed on another engine meanwhile
      if (!ev) return this.wake(); // preempted by live eval: a helper may redo this position now
      pass.ready.set(work.index, ev);
      this.publish(job);
      // Only a full result can finish the game; a leftover quick one may arrive while it's being saved.
      if (work.kind === 'full' && job.positions.length === job.fens.length) {
        const analysis = finishAnalysis(job.game, job.positions, this.deps, this.settings);
        await this.deps.cache?.putGame(analysis.key, analysis);
        this.complete(job, analysis);
      }
    } catch (err) {
      if (this.jobs.get(job.id) !== job) return;
      if (lane !== this.main) {
        // The game doesn't depend on a helper: the other engines take over its work.
        lane.failed = true;
        if (job.cacheCheck === 'running') job.cacheCheck = 'todo';
        return this.wake();
      }
      this.jobs.delete(job.id);
      const message = err instanceof Error ? err.message : String(err);
      this.emit({ type: 'error', gameId: job.id, message });
      job.reject(err instanceof Error ? err : new Error(message));
    }
  }

  /** Reports finished positions, each once every earlier one is in, then the quick review when it's complete. */
  private publish(job: Job): void {
    for (;;) {
      let index = job.positions.length;
      const full = job.full.ready.get(index);
      if (full) {
        job.full.ready.delete(index);
        job.positions.push(full);
        job.quick[index] = undefined;
        const phase = this.phaseOf(job);
        this.emitProgress(job, index, full, phase, phase === 'quick' ? this.best(job).length : job.positions.length);
        continue;
      }
      if (!this.wantsQuick(job)) return;
      while (job.quick[index]) index++;
      const quick = job.quickPass.ready.get(index);
      if (!quick) break;
      job.quickPass.ready.delete(index);
      job.quick[index] = quick;
      this.emitProgress(job, index, quick, 'quick', this.best(job).length);
    }
    const best = this.best(job);
    if (best.length < job.fens.length) return;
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
