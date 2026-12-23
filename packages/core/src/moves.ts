import { chessgroundDests } from 'chessops/compat';
import { makeSan, parseSan } from 'chessops/san';
import { fenOf, parseLegalUci, positionFromFen, standardUci } from './pgn.ts';

export interface PlayedMove {
  uci: string;
  san: string;
  fenBefore: string;
  fenAfter: string;
}

/** Plays a UCI move (standard or king-takes-rook castling) from `fen`. Throws if illegal. */
export function playUci(fen: string, uci: string): PlayedMove {
  const pos = positionFromFen(fen);
  const move = parseLegalUci(pos, uci);
  const san = makeSan(pos, move);
  const std = standardUci(pos, move);
  pos.play(move);
  return { uci: std, san, fenBefore: fen, fenAfter: fenOf(pos) };
}

/** Plays a sequence of UCI moves from `fen`. Throws on the first illegal move. */
export function playLine(fen: string, ucis: string[]): PlayedMove[] {
  const out: PlayedMove[] = [];
  let cur = fen;
  for (const uci of ucis) {
    const m = playUci(cur, uci);
    out.push(m);
    cur = m.fenAfter;
  }
  return out;
}

/** Plays moves given in SAN (e.g. ["e4", "e5", "Nf3"]) from `fen`. Throws on the first illegal or ambiguous move. */
export function playSan(fen: string, sans: string[]): PlayedMove[] {
  const out: PlayedMove[] = [];
  let cur = fen;
  for (const san of sans) {
    const pos = positionFromFen(cur);
    const move = parseSan(pos, san);
    if (!move) throw new Error(`illegal move ${san}`);
    const m = playUci(cur, standardUci(pos, move));
    out.push(m);
    cur = m.fenAfter;
  }
  return out;
}

/** An engine line in SAN, stopping at `max` moves or at the first illegal move. */
export function pvToSan(fen: string, ucis: string[], max = 10): string[] {
  const out: string[] = [];
  let cur = fen;
  for (const uci of ucis.slice(0, max)) {
    try {
      const m = playUci(cur, uci);
      out.push(m.san);
      cur = m.fenAfter;
    } catch {
      break;
    }
  }
  return out;
}

/** Legal destinations per square, in the shape chessground's `movable.dests` wants. */
export function legalDests(fen: string): Map<string, string[]> {
  return chessgroundDests(positionFromFen(fen));
}

/** True if moving from `from` to `to` in `fen` is a pawn promotion. */
export function isPromotion(fen: string, from: string, to: string): boolean {
  const pos = positionFromFen(fen);
  const piece = pos.board.get(parseSquareName(from));
  return piece?.role === 'pawn' && (to[1] === '8' || to[1] === '1');
}

function parseSquareName(sq: string): number {
  return (sq.charCodeAt(0) - 97) + (Number(sq[1]) - 1) * 8;
}

/** True if the side to move is in check. */
export function isCheck(fen: string): boolean {
  return positionFromFen(fen).isCheck();
}
