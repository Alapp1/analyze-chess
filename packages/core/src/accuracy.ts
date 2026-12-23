// Accuracy, following Lichess's published method (chess.com's CAPS is proprietary):
// https://lichess.org/page/accuracy

import type { Color } from './ports.ts';

/** Accuracy (0..100) of one move from the mover's win% before and after it. */
export function moveAccuracy(winBefore: number, winAfter: number): number {
  if (winAfter >= winBefore) return 100;
  const diff = winBefore - winAfter;
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * diff) - 3.166924740191411;
  // Lichess adds a 1-point bonus for evaluation imprecision.
  return Math.min(100, Math.max(0, raw + 1));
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
export function gameAccuracy(whiteWin: number[], movers: Color[], include: boolean[]): GameAccuracy {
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
    return c === 'white' ? moveAccuracy(before, after) : moveAccuracy(100 - before, 100 - after);
  });

  const forColor = (color: Color): number | null => {
    const idx = movers.map((c, i) => i).filter((i) => movers[i] === color && include[i]);
    if (idx.length === 0) return null;
    const wSum = idx.reduce((a, i) => a + weights[i]!, 0);
    const weighted = idx.reduce((a, i) => a + moves[i]! * weights[i]!, 0) / wSum;
    const invSum = idx.reduce((a, i) => a + 1 / moves[i]!, 0);
    const harmonic = idx.length / invSum; // a 0% move makes invSum Infinity → harmonic 0
    return (weighted + harmonic) / 2;
  };

  return { white: forColor('white'), black: forColor('black'), moves };
}
