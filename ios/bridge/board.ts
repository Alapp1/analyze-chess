import { isCheck, legalDests, turnOf } from '../../packages/core/src/index.ts';

/** What the board shows: everything BoardView.swift needs to draw a position and take a move. */
export interface BoardState {
  fen: string;
  /** From and to squares of the move that led here. */
  lastMove: string[];
  /** The king's square when it's in check. */
  check: string | null;
  /** Legal moves by from-square. Empty when moves aren't wanted. */
  dests: Record<string, string[]>;
}

export function boardState(fen: string, lastUci: string | undefined, canMove: boolean): BoardState {
  return {
    fen,
    lastMove: lastUci ? [lastUci.slice(0, 2), lastUci.slice(2, 4)] : [],
    check: isCheck(fen) ? kingSquare(fen) : null,
    dests: canMove ? Object.fromEntries(legalDests(fen)) : {},
  };
}

function kingSquare(fen: string): string | null {
  const king = turnOf(fen) === 'white' ? 'K' : 'k';
  for (const [row, text] of fen.split(' ')[0]!.split('/').entries()) {
    let file = 0;
    for (const c of text) {
      if (c === king) return `${'abcdefgh'[file]}${8 - row}`;
      file += Number(c) || 1;
    }
  }
  return null;
}
