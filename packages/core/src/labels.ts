import type { ParsedGame } from './pgn.ts';
import { sanOf } from './pgn.ts';
import type { Color, PositionEval, Score } from './ports.ts';
import { expectedPoints, positionExpectedPoints } from './winprob.ts';
import { sacrificeAmount } from './material.ts';

export type Label =
  | 'book'
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder';

export interface LabelConfig {
  /** Upper bounds (inclusive) of each loss band, in expected points. Above `mistake` is a blunder. */
  bands: { excellent: number; good: number; inaccuracy: number; mistake: number };
  /** Great: gap between best and second-best line, in expected points. */
  greatGap: number;
  /** Great/Brilliant don't apply when the mover is already this far ahead before the move. */
  alreadyWinning: number;
  /** Brilliant: max loss, min material given up (pawn = 1), min expected points after the move. */
  brilliantMaxLoss: number;
  brilliantMinSacrifice: number;
  brilliantMinEp: number;
  /** Miss: the opponent's previous move lost at least this much, and this move lost at least this much... */
  missMinOpponentLoss: number;
  missMinLoss: number;
  /** ...and gave back at least this fraction of what the opponent's mistake handed over. */
  missGiveBackFraction: number;
}

export const DEFAULT_LABEL_CONFIG: LabelConfig = {
  bands: { excellent: 0.02, good: 0.05, inaccuracy: 0.1, mistake: 0.2 },
  greatGap: 0.15,
  alreadyWinning: 0.97,
  brilliantMaxLoss: 0.02,
  brilliantMinSacrifice: 2,
  brilliantMinEp: 0.5,
  missMinOpponentLoss: 0.1,
  missMinLoss: 0.1,
  missGiveBackFraction: 0.5,
};

export interface LabeledMove {
  ply: number;
  color: Color;
  moveNumber: number;
  san: string;
  uci: string;
  label: Label;
  /** Expected points lost versus the best move (0..1), from the mover's view. */
  loss: number;
  /** Expected points for the mover before the move (with best play) and after the move played. */
  epBest: number;
  epPlayed: number;
  /** Engine's best move in the position before, when the position wasn't terminal. */
  bestUci?: string;
  bestSan?: string;
  /** White-POV score after the move, when the engine searched the resulting position. */
  scoreAfter?: Score;
  /** Only one legal move: always labeled best and left out of accuracy. */
  forced: boolean;
}

const EPS = 1e-9;

function bandLabel(loss: number, cfg: LabelConfig): Label {
  if (loss <= EPS) return 'best';
  if (loss <= cfg.bands.excellent + EPS) return 'excellent';
  if (loss <= cfg.bands.good + EPS) return 'good';
  if (loss <= cfg.bands.inaccuracy + EPS) return 'inaccuracy';
  if (loss <= cfg.bands.mistake + EPS) return 'mistake';
  return 'blunder';
}

function isRecapture(game: ParsedGame, i: number): boolean {
  const prev = game.moves[i - 1];
  const cur = game.moves[i]!;
  if (!prev) return false;
  // Previous move captured (SAN contains "x") on the square this move captures on.
  return prev.san.includes('x') && cur.san.includes('x') && prev.uci.slice(2, 4) === cur.uci.slice(2, 4);
}

/**
 * Labels every move of `game`. `evals[i]` is the evaluation of the position before move i
 * (so `evals` has `moves.length + 1` entries, the last being the final position).
 */
export function labelMoves(
  game: ParsedGame,
  evals: PositionEval[],
  isBook: (fen: string) => boolean,
  cfg: LabelConfig = DEFAULT_LABEL_CONFIG,
): LabeledMove[] {
  if (evals.length !== game.moves.length + 1) {
    throw new Error(`expected ${game.moves.length + 1} evaluations, got ${evals.length}`);
  }
  const out: LabeledMove[] = [];
  let inBook = true;

  game.moves.forEach((m, i) => {
    const before = evals[i]!;
    const after = evals[i + 1]!;
    const best = before.lines[0];
    const second = before.lines[1];
    const playedIsBest = best?.moves[0] === m.uci;

    const epBest = positionExpectedPoints(before, m.color);
    const epPlayed = positionExpectedPoints(after, m.color);
    const loss = playedIsBest ? 0 : Math.max(0, epBest - epPlayed);
    const forced = m.legalMoves === 1;

    let label: Label;
    inBook = inBook && isBook(m.fenAfter);
    if (inBook) {
      label = 'book';
    } else if (forced) {
      label = 'best';
    } else if (
      loss <= cfg.brilliantMaxLoss + EPS &&
      epPlayed >= cfg.brilliantMinEp &&
      epBest < cfg.alreadyWinning &&
      m.uci.length === 4 && // promotions aren't sacrifices
      !isRecapture(game, i) &&
      sacrificeAmount(m.fenBefore, m.uci) >= cfg.brilliantMinSacrifice
    ) {
      label = 'brilliant';
    } else if (
      playedIsBest &&
      second &&
      epBest < cfg.alreadyWinning &&
      !isRecapture(game, i) &&
      epBest - expectedPoints(second.score, m.color) >= cfg.greatGap - EPS
    ) {
      label = 'great';
    } else {
      label = bandLabel(loss, cfg);
      const prev = out[i - 1];
      if (
        prev &&
        prev.loss >= cfg.missMinOpponentLoss - EPS &&
        loss >= cfg.missMinLoss - EPS &&
        loss >= cfg.missGiveBackFraction * prev.loss - EPS
      ) {
        label = 'miss';
      }
    }

    out.push({
      ply: m.ply,
      color: m.color,
      moveNumber: m.moveNumber,
      san: m.san,
      uci: m.uci,
      label,
      loss,
      epBest,
      epPlayed,
      bestUci: best?.moves[0],
      bestSan: best ? sanOf(m.fenBefore, best.moves[0]!) : undefined,
      scoreAfter: after.lines[0]?.score,
      forced,
    });
  });
  return out;
}
