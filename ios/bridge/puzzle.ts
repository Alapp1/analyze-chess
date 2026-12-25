// The puzzle screen's state: one endless run of rated puzzles. The rules are the website's
// (packages/web PuzzleBoard.tsx and Puzzles.tsx): the first mistake counts, and so does a hint.
import {
  playPuzzleMove,
  remainingSolution,
  startPuzzle,
  type Color,
  type PlayedMove,
  type Puzzle,
  type PuzzleProfile,
  type PuzzleService,
  type PuzzleState as Solving,
} from '../../packages/core/src/index.ts';
import { filterableThemes, puzzlePlayer, puzzlePrompt, ratingDelta, themeName, type PuzzleFeedback } from '../../packages/web/src/puzzle-viewmodel.ts';
import { puzzleRecordText } from '../../packages/web/src/viewmodel.ts';
import { boardState, type BoardState } from './board.ts';

const SETUP_DELAY = 500;
const REPLY_DELAY = 350;
const SOLUTION_STEP = 650;

export interface PuzzleScreenState {
  board: BoardState | null;
  orientation: Color;
  feedback: PuzzleFeedback;
  prompt: string;
  /** Shown small under the prompt. */
  note: string | null;
  rating: number | null;
  delta: string | null;
  record: string | null;
  hintSquare: string | null;
  canHint: boolean;
  canShowSolution: boolean;
  done: boolean;
  puzzleRating: number | null;
  /** The solved puzzle's motifs. Kept back until then: they'd give it away. */
  motifs: string[];
  theme: string;
  themes: { id: string; name: string }[];
  error: string | null;
}

export class PuzzleController {
  private puzzle: Puzzle | null = null;
  private solving: Solving | null = null;
  private line: PlayedMove[] = [];
  private visible = 0;
  private feedback: PuzzleFeedback = 'loading';
  private profile: PuzzleProfile | null = null;
  private delta: string | null = null;
  private hint = false;
  private retrying = false;
  private solutionShown = false;
  private theme = '';
  private themes: string[] = [];
  private error: string | null = null;
  /** Goes up with every new or restarted puzzle: timers and answers from an earlier one are ignored. */
  private turn = 0;

  constructor(
    private service: PuzzleService,
    private emit: (state: PuzzleScreenState) => void,
  ) {}

  /** Opening the screen: the puzzle on the board stays, the rating may have changed elsewhere. */
  async open(): Promise<void> {
    this.changed();
    try {
      this.profile = await this.service.profile();
      if (!this.themes.length) this.themes = filterableThemes(await this.service.themes());
      this.changed();
    } catch (err) {
      return this.failed(err);
    }
    if (!this.puzzle) await this.next();
  }

  async next(theme = this.theme): Promise<void> {
    this.theme = theme;
    const turn = this.reset();
    this.puzzle = null;
    this.retrying = false;
    this.delta = null;
    this.changed();
    try {
      const puzzle = await this.service.nextPuzzle({ rating: this.profile?.rating ?? 1500, theme: theme || undefined, mode: 'normal' });
      if (turn !== this.turn) return;
      this.puzzle = puzzle;
      this.start(turn);
    } catch (err) {
      if (turn === this.turn) this.failed(err);
    }
  }

  retry(): void {
    const turn = this.reset();
    this.retrying = true;
    this.start(turn);
  }

  private reset(): number {
    this.solving = null;
    this.line = [];
    this.visible = 0;
    this.feedback = 'loading';
    this.hint = false;
    this.solutionShown = false;
    this.error = null;
    return ++this.turn;
  }

  /** Shows the position first, then plays the opponent's move. */
  private start(turn: number): void {
    this.changed();
    this.later(turn, SETUP_DELAY, () => {
      this.solving = startPuzzle(this.puzzle!);
      this.line = this.solving.played;
      this.visible = 1;
      this.feedback = 'your-move';
    });
  }

  private later(turn: number, ms: number, run: () => void): void {
    setTimeout(() => {
      if (turn !== this.turn) return;
      run();
      this.changed();
    }, ms);
  }

  play(uci: string): void {
    if (!this.solving || this.feedback !== 'your-move') return;
    const r = playPuzzleMove(this.solving, uci);
    this.solving = r.state;
    this.line = r.state.played;
    this.visible = this.line.length;
    if (r.result === 'correct') {
      this.visible--;
      this.feedback = 'correct';
      this.later(this.turn, REPLY_DELAY, () => {
        this.visible = this.line.length;
        this.feedback = 'your-move';
      });
    } else {
      this.feedback = r.result;
      if (!this.retrying) void this.record(r.result === 'solved' && !this.hint);
    }
    this.changed();
  }

  private async record(solved: boolean): Promise<void> {
    const turn = this.turn;
    const before = this.profile?.rating ?? 1500;
    try {
      this.profile = await this.service.recordAttempt({ puzzleId: this.puzzle!.id, mode: 'normal', solved });
      if (turn === this.turn) this.delta = ratingDelta(before, this.profile.rating);
      this.changed();
    } catch (err) {
      if (turn === this.turn) this.failed(err);
    }
  }

  showHint(): void {
    this.hint = true;
    this.changed();
  }

  showSolution(): void {
    if (this.solving?.status !== 'failed' || this.solutionShown) return;
    const base = this.solving.played.slice(0, -1);
    const rest = remainingSolution(this.solving);
    this.solutionShown = true;
    this.line = [...base, ...rest];
    this.visible = base.length;
    rest.forEach((_, i) => this.later(this.turn, SOLUTION_STEP * (i + 1), () => (this.visible = base.length + i + 1)));
    this.changed();
  }

  private failed(err: unknown): void {
    this.error = err instanceof Error ? err.message : String(err);
    this.changed();
  }

  private changed(): void {
    this.emit(this.state());
  }

  private state(): PuzzleScreenState {
    const { puzzle, profile, feedback } = this;
    const shown = this.line[this.visible - 1];
    const done = feedback === 'solved' || feedback === 'wrong';
    const player = puzzle ? puzzlePlayer(puzzle) : 'white';
    const yourMove = feedback === 'your-move';
    return {
      board: puzzle && boardState(shown?.fenAfter ?? puzzle.fen, shown?.uci, yourMove),
      orientation: player,
      feedback,
      prompt: puzzlePrompt(feedback, player),
      note: this.retrying ? 'Practice, not rated' : feedback === 'solved' && this.hint ? 'Solved with a hint, so it counts as a miss' : null,
      rating: profile && Math.round(profile.rating),
      delta: this.delta,
      record: profile && puzzleRecordText(profile),
      hintSquare: this.hint && yourMove && this.solving ? (puzzle!.moves[this.solving.next]?.slice(0, 2) ?? null) : null,
      canHint: yourMove && !this.hint,
      canShowSolution: feedback === 'wrong' && !this.solutionShown,
      done,
      puzzleRating: done ? puzzle!.rating : null,
      motifs: done ? puzzle!.themes.map(themeName) : [],
      theme: this.theme,
      themes: this.themes.map((id) => ({ id, name: themeName(id) })),
      error: this.error,
    };
  }
}
