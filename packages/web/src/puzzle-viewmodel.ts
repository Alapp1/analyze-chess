// Pure view logic for puzzles and rush.
import { turnOf, type Color, type Puzzle, type RushMode } from '@app/core';

/** The solver's color: the side NOT to move in the puzzle's FEN (the opponent moves first). */
export function puzzlePlayer(puzzle: Puzzle): Color {
  return turnOf(puzzle.fen) === 'white' ? 'black' : 'white';
}

/** "2:05" for a clock; rounds up so 0:00 only shows when time is really up. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** "+12", "−8" (true minus sign), or "±0". */
export function ratingDelta(before: number, after: number): string {
  const d = Math.round(after) - Math.round(before);
  if (d === 0) return '±0';
  return d > 0 ? `+${d}` : `−${-d}`;
}

const THEME_NAMES: Record<string, string> = {
  mateIn1: 'Mate in 1',
  mateIn2: 'Mate in 2',
  mateIn3: 'Mate in 3',
  mateIn4: 'Mate in 4',
  mateIn5: 'Mate in 5',
  oneMove: 'One move',
  enPassant: 'En passant',
  superGM: 'Super GM game',
  masterVsMaster: 'Master vs master',
};

/** Human name for a Lichess theme tag: "mateIn2" → "Mate in 2", "hangingPiece" → "Hanging piece". */
export function themeName(tag: string): string {
  const known = THEME_NAMES[tag];
  if (known) return known;
  const words = tag.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Themes worth offering as a filter: tactical motifs first, then the rest, without meta tags. */
const META_THEMES = new Set(['short', 'long', 'veryLong', 'oneMove', 'master', 'masterVsMaster', 'superGM', 'crushing', 'advantage', 'equality']);
export function filterableThemes(themes: string[]): string[] {
  return themes.filter((t) => !META_THEMES.has(t));
}

export type PuzzleFeedback = 'loading' | 'your-move' | 'correct' | 'solved' | 'wrong';

export function puzzlePrompt(feedback: PuzzleFeedback, player: Color): string {
  const side = player === 'white' ? 'White' : 'Black';
  switch (feedback) {
    case 'loading':
      return 'Loading puzzle…';
    case 'your-move':
      return `${side} to move. Find the best move.`;
    case 'correct':
      return 'Correct! Keep going.';
    case 'solved':
      return 'Solved!';
    case 'wrong':
      return 'Not the best move.';
  }
}

export const RUSH_MODE_NAMES: Record<RushMode, string> = { '3min': '3 minutes', '5min': '5 minutes', survival: 'No clock' };
