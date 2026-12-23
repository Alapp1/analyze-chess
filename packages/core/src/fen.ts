import type { Color } from './ports.ts';

export const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function turnOf(fen: string): Color {
  return fen.split(' ')[1] === 'b' ? 'black' : 'white';
}

/** Position identity without move counters: board, turn, castling, en passant. */
export function epdKey(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(' ');
}
