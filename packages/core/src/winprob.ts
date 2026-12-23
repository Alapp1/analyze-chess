import type { Color, PositionEval, Score } from './ports.ts';
import { turnOf } from './fen.ts';

const CP_CLAMP = 1000;
const K = 0.00368208;

/** Lichess win% (0..100) for White, from a White-POV score. Mate counts as a certain result. */
export function whiteWinPercent(score: Score): number {
  if ('mate' in score) return score.mate > 0 ? 100 : 0;
  const cp = Math.max(-CP_CLAMP, Math.min(CP_CLAMP, score.cp));
  return 50 + 50 * (2 / (1 + Math.exp(-K * cp)) - 1);
}

/** Expected points (0..1) for `pov` from a White-POV score. */
export function expectedPoints(score: Score, pov: Color): number {
  const w = whiteWinPercent(score) / 100;
  return pov === 'white' ? w : 1 - w;
}

/** Expected points for `pov` in an evaluated position (uses the best line, or the terminal state). */
export function positionExpectedPoints(ev: PositionEval, pov: Color): number {
  if (ev.terminal === 'checkmate') return turnOf(ev.fen) === pov ? 0 : 1;
  if (ev.terminal) return 0.5;
  const best = ev.lines[0];
  if (!best) throw new Error(`position has no engine lines: ${ev.fen}`);
  return expectedPoints(best.score, pov);
}

/** Converts a UCI score (side-to-move POV) to White POV. */
export function toWhitePov(score: Score, sideToMove: Color): Score {
  if (sideToMove === 'white') return score;
  return 'mate' in score ? { mate: -score.mate } : { cp: -score.cp };
}

/** Human-readable White-POV score: "+0.35", "-1.20", "M3", "-M2". */
export function formatScore(score: Score): string {
  if ('mate' in score) return `${score.mate < 0 ? '-' : ''}M${Math.abs(score.mate)}`;
  const p = score.cp / 100;
  return `${p >= 0 ? '+' : ''}${p.toFixed(2)}`;
}
