// The review screen's state. Swift sends what was tapped, and gets back everything to show.
import {
  colorOf,
  deepOpeningAt,
  outcomeOf,
  type Color,
  type GameView,
  type Label,
  type LabeledMove,
  type OpeningBook,
  type PositionEval,
  type ReviewEvent,
  type ReviewService,
} from '../../packages/core/src/index.ts';
import {
  applyBoardMove,
  betterMoveArrow,
  engineLines,
  evalBarText,
  explorationMoveText,
  formatAccuracy,
  LABEL_META,
  LABEL_ORDER,
  labelCounts,
  moveComment,
  progressText,
  resultHeadline,
  shownFen,
  stepExploration,
  turningPointFrom,
  whiteWin,
  type Exploration,
} from '../../packages/web/src/viewmodel.ts';
import { boardState, type BoardState } from './board.ts';

export interface PlayerState {
  name: string;
  rating: number;
  color: Color;
  accuracy: string;
}

export interface ReviewState {
  id: string;
  title: string;
  headline: string;
  opening: string | null;
  board: BoardState;
  orientation: Color;
  /** The reviewed player first. */
  players: PlayerState[];
  /** White's chance to win, 0–100. Null until the position has been evaluated. */
  whiteWin: number | null;
  evalText: string;
  lines: { score: string; moves: string }[];
  /** The label of the move on the board, and what to say about it. */
  label: Label | null;
  comment: string;
  /** From and to squares of the better move. */
  arrow: string[];
  moves: { ply: number; san: string; label: Label | null }[];
  ply: number;
  total: number;
  exploring: boolean;
  counts: { label: Label; name: string; mine: number; theirs: number }[];
  progress: string | null;
  /** 0–1 */
  progressPart: number;
  error: string | null;
  hasPreviousKeyMove: boolean;
  hasNextKeyMove: boolean;
}

/** Between live engine updates, so the numbers can be read and the phone stays cool. */
const LIVE_GAP_MS = 200;

export class ReviewController {
  private view: GameView | null = null;
  private labels: LabeledMove[] = [];
  private positions: (PositionEval | undefined)[] = [];
  private accuracy: { white: number | null; black: number | null } | null = null;
  private progress: { done: number; total: number; phase?: 'quick' | 'full' | 'refining' } | null = null;
  private error: string | null = null;
  private ply = 0;
  private exploration: Exploration | null = null;
  private live: { fen: string; evaluation: PositionEval | undefined; stop: () => void } | null = null;
  private lastLive = 0;
  private closed = false;
  /** For naming the opening. The review works without it. */
  book: OpeningBook | null = null;
  private unsubscribe: () => void;

  constructor(
    private service: ReviewService,
    readonly id: string,
    private username: string,
    private emit: (state: ReviewState) => void,
  ) {
    this.unsubscribe = service.subscribe((e) => this.onEvent(e));
  }

  async open(): Promise<void> {
    const v = await this.service.openGame(this.id);
    if (this.closed) return;
    this.view = v;
    // An event may have arrived first with something newer than this answer.
    if (!this.labels.length) this.labels = v.analysis?.moves ?? v.partial;
    if (!this.positions.length) this.positions = v.analysis?.positions ?? v.partialPositions;
    this.accuracy ??= v.analysis?.accuracy ?? null;
    if (v.status.state === 'queued' || v.status.state === 'running') this.progress ??= v.status;
    if (v.status.state === 'error') this.error = v.status.message;
    this.changed();
  }

  close(): void {
    this.closed = true;
    this.live?.stop();
    this.unsubscribe();
  }

  private onEvent(e: ReviewEvent): void {
    if (e.gameId !== this.id) return;
    if (e.type === 'progress') {
      this.labels = e.moves;
      this.positions = this.positions.slice();
      this.positions[e.index] = e.position;
      this.progress = e;
    } else if (e.type === 'status') {
      if (e.status.state !== 'error') return;
      this.error = e.status.message;
      this.progress = null;
    } else {
      this.labels = e.analysis.moves;
      this.positions = e.analysis.positions;
      this.accuracy = e.analysis.accuracy;
      this.progress = e.type === 'done' ? null : { done: 0, total: e.analysis.positions.length, phase: 'refining' };
    }
    this.changed();
  }

  // ---- What was tapped ----

  go(ply: number): void {
    this.exploration = null;
    this.ply = Math.max(0, Math.min(this.view?.game.moves.length ?? 0, ply));
    this.changed();
  }

  step(delta: 1 | -1): void {
    if (!this.exploration) return this.go(this.ply + delta);
    this.exploration = stepExploration(this.exploration, delta);
    this.changed();
  }

  keyMove(direction: 1 | -1): void {
    const ply = turningPointFrom(this.labels, this.ply, direction);
    if (ply !== null) this.go(ply);
  }

  /** A move made on the board: the game's own next move, or one to try out. */
  play(uci: string): void {
    if (!this.view) return;
    const move = applyBoardMove(this.view.game, this.ply, this.exploration, uci);
    if (move.kind === 'game') return this.go(move.ply);
    this.exploration = move.exploration;
    this.changed();
  }

  // ---- What to show ----

  private changed(): void {
    if (this.closed || !this.view) return;
    this.watch(this.exploration ? shownFen(this.view.game, this.ply, this.exploration) : null);
    this.emit(this.state(this.view));
  }

  /** The engine looks at a position only when it isn't one of the game's, which are analyzed anyway. */
  private watch(fen: string | null): void {
    if (this.live?.fen === fen || (!this.live && !fen)) return;
    this.live?.stop();
    this.live = null;
    if (!fen) return;
    const live = { fen, evaluation: undefined as PositionEval | undefined, stop: () => {} };
    this.live = live;
    live.stop = this.service.liveEval(fen, (evaluation, final) => {
      if (this.live !== live || this.closed) return;
      const first = !live.evaluation;
      live.evaluation = evaluation;
      const now = Date.now();
      if (!first && !final && now - this.lastLive < LIVE_GAP_MS) return;
      this.lastLive = now;
      if (this.view) this.emit(this.state(this.view));
    });
  }

  private state(v: GameView): ReviewState {
    const { summary, game } = v;
    const exp = this.exploration;
    const mine = colorOf(summary, this.username) ?? 'white';
    const theirs: Color = mine === 'white' ? 'black' : 'white';
    const fen = shownFen(game, this.ply, exp);
    const tried = exp?.line[exp.cursor - 1];
    const played = exp ? undefined : game.moves[this.ply - 1];
    const labeled = played && this.labels.find((m) => m.ply === played.ply);
    const evaluation = exp ? (this.live?.evaluation ?? undefined) : this.positions[this.ply];
    const opening = (this.book && deepOpeningAt(this.book, game.startFen, game.moves, this.ply || undefined)) ?? v.opening;
    const counts = labelCounts(this.labels);
    const byPly = new Map(this.labels.map((m) => [m.ply, m.label]));
    const arrow = betterMoveArrow(labeled);
    const lines = engineLines(evaluation, exp ? 3 : 1, 8).map((l) => ({ score: l.score, moves: l.san.join(' ') }));
    return {
      id: this.id,
      title: `vs ${summary[theirs].username}`,
      headline: resultHeadline(summary[mine].username, outcomeOf(summary[mine].result), summary[theirs].username),
      opening: opening?.name ?? null,
      board: boardState(fen, (tried ?? played ?? (exp ? game.moves[exp.basePly - 1] : undefined))?.uci, true),
      orientation: mine,
      players: [mine, theirs].map((color) => ({
        name: summary[color].username,
        rating: summary[color].rating,
        color,
        accuracy: formatAccuracy(this.accuracy?.[color]),
      })),
      whiteWin: whiteWin(evaluation),
      evalText: evalBarText(evaluation),
      lines,
      label: labeled?.label ?? null,
      comment: exp ? this.triedText(exp) : labeled ? moveComment(labeled) : played ? played.san : '',
      arrow: arrow ?? [],
      moves: game.moves.map((m) => ({ ply: m.ply, san: m.san, label: byPly.get(m.ply) ?? null })),
      ply: exp ? exp.basePly : this.ply,
      total: game.moves.length,
      exploring: !!exp,
      counts: LABEL_ORDER.map((label) => ({ label, name: LABEL_META[label].text, mine: counts[label][mine], theirs: counts[label][theirs] })),
      progress: this.progress && progressText(this.progress),
      progressPart: this.progress?.total ? this.progress.done / this.progress.total : 0,
      error: this.error,
      hasPreviousKeyMove: turningPointFrom(this.labels, this.ply, -1) !== null,
      hasNextKeyMove: turningPointFrom(this.labels, this.ply, 1) !== null,
    };
  }

  private triedText(exp: Exploration): string {
    const moves = exp.line.slice(0, exp.cursor).map(explorationMoveText);
    return moves.length ? `Your line: ${moves.join(' ')}` : 'Back where your line starts.';
  }
}
