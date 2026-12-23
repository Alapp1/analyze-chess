// Accuracy. The shape follows Lichess's published method (https://lichess.org/page/accuracy);
// chess.com's CAPS is proprietary, so the constants are calibrated against chess.com's numbers
// (see `bun run calibrate-accuracy`).

import type { Color } from './ports.ts';

export interface AccuracyOptions {
  /** How steeply a drop in win% costs accuracy: acc = 103.17 · e^(−k · drop) − 3.17. */
  k: number;
  /** Points added to every imperfect move (Lichess adds 1 for evaluation noise). */
  bonus: number;
  /**
   * How per-move accuracies combine into a game accuracy:
   * - lichess: mean of the volatility-weighted mean and the harmonic mean (harsh on single blunders)
   * - weighted: volatility-weighted mean only
   * - mean: plain average
   */
  aggregate: 'lichess' | 'weighted' | 'mean';
}

export const LICHESS_ACCURACY: AccuracyOptions = { k: 0.04354415386753951, bonus: 1, aggregate: 'lichess' };

/**
 * The options the app uses, fitted to chess.com's accuracy on 34 real games (68 player results):
 * mean absolute error 5.9 vs 8.1 for the Lichess settings, bias +0.7 vs −4.5. Dropping the
 * harmonic mean matters most: chess.com doesn't let one blunder sink the whole game.
 * Book moves count toward accuracy (see finishAnalysis).
 */
export const CALIBRATED_ACCURACY: AccuracyOptions = { k: 0.04, bonus: 0, aggregate: 'weighted' };
export const DEFAULT_ACCURACY: AccuracyOptions = CALIBRATED_ACCURACY;

/** Accuracy (0..100) of one move from the mover's win% before and after it. */
export function moveAccuracy(winBefore: number, winAfter: number, opts: AccuracyOptions = DEFAULT_ACCURACY): number {
  if (winAfter >= winBefore) return 100;
  const diff = winBefore - winAfter;
  const raw = 103.1668100711649 * Math.exp(-opts.k * diff) - 3.166924740191411;
  return Math.min(100, Math.max(0, raw + opts.bonus));
}

function stdDev(xs: number[]): number {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
}

export interface GameAccuracy {
  white: number | null;
  black: number | null;
  /** Per-move accuracy, aligned with the game's moves. */
  moves: number[];
}

/**
 * @param whiteWin White's win% (0..100) for every position, starting position first (moves + 1 entries).
 * @param movers   Color of each move.
 * @param include  Whether each move counts toward the game accuracy (forced moves don't).
 */
export function gameAccuracy(whiteWin: number[], movers: Color[], include: boolean[], opts: AccuracyOptions = DEFAULT_ACCURACY): GameAccuracy {
  const n = movers.length;
  if (whiteWin.length !== n + 1) throw new Error('need one win% per position');
  if (n === 0) return { white: null, black: null, moves: [] };

  // Volatility weights: std-dev of win% over a sliding window, clamped to [0.5, 12].
  const windowSize = Math.min(8, Math.max(2, Math.floor(n / 10)));
  const windows: number[][] = [];
  const pad = Math.min(windowSize, whiteWin.length) - 2;
  for (let i = 0; i < pad; i++) windows.push(whiteWin.slice(0, windowSize));
  for (let i = 0; i + windowSize <= whiteWin.length; i++) windows.push(whiteWin.slice(i, i + windowSize));
  const weights = windows.slice(0, n).map((w) => Math.min(12, Math.max(0.5, stdDev(w))));

  const moves = movers.map((c, i) => {
    const before = whiteWin[i]!;
    const after = whiteWin[i + 1]!;
    return c === 'white' ? moveAccuracy(before, after, opts) : moveAccuracy(100 - before, 100 - after, opts);
  });

  const forColor = (color: Color): number | null => {
    const idx = movers.map((c, i) => i).filter((i) => movers[i] === color && include[i]);
    if (idx.length === 0) return null;
    const mean = idx.reduce((a, i) => a + moves[i]!, 0) / idx.length;
    if (opts.aggregate === 'mean') return mean;
    const wSum = idx.reduce((a, i) => a + weights[i]!, 0);
    const weighted = idx.reduce((a, i) => a + moves[i]! * weights[i]!, 0) / wSum;
    if (opts.aggregate === 'weighted') return weighted;
    const invSum = idx.reduce((a, i) => a + 1 / moves[i]!, 0);
    const harmonic = idx.length / invSum; // a 0% move makes invSum Infinity → harmonic 0
    return (weighted + harmonic) / 2;
  };

  return { white: forColor('white'), black: forColor('black'), moves };
}
