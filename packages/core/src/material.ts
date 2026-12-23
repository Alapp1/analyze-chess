import {
  bishopAttacks,
  kingAttacks,
  knightAttacks,
  opposite,
  pawnAttacks,
  rookAttacks,
  SquareSet,
  type Color,
  type Position,
  type Role,
  type Square,
} from 'chessops';
import { parseLegalUci, positionFromFen } from './pgn.ts';

export const PIECE_VALUE: Record<Role, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 100 };
const ROLES_BY_VALUE: Role[] = ['pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];

/** Material of `color` minus material of the opponent (kings excluded). */
export function materialBalance(pos: Position, color: Color): number {
  let sum = 0;
  for (const sq of pos.board.occupied) {
    const p = pos.board.get(sq)!;
    if (p.role === 'king') continue;
    sum += (p.color === color ? 1 : -1) * PIECE_VALUE[p.role];
  }
  return sum;
}

/** Pieces of `color` attacking `sq`, given an occupancy (pieces outside it are treated as gone; x-rays work). */
function attackersOf(pos: Position, sq: Square, color: Color, occupied: SquareSet): SquareSet {
  const b = pos.board;
  const mine = b[color].intersect(occupied);
  return mine.intersect(
    rookAttacks(sq, occupied)
      .intersect(b.rook.union(b.queen))
      .union(bishopAttacks(sq, occupied).intersect(b.bishop.union(b.queen)))
      .union(knightAttacks(sq).intersect(b.knight))
      .union(kingAttacks(sq).intersect(b.king))
      .union(pawnAttacks(opposite(color), sq).intersect(b.pawn)),
  );
}

function leastValuable(pos: Position, set: SquareSet): Square | undefined {
  for (const role of ROLES_BY_VALUE) {
    const s = set.intersect(pos.board[role]).first();
    if (s !== undefined) return s;
  }
  return undefined;
}

/**
 * Static exchange evaluation: the material `attacker` gains by capturing on `sq` and continuing the
 * exchange optimally, or 0 if capturing doesn't pay. The first capture must be legal (respects pins
 * and checks); later recaptures are pseudo-legal. Kings never capture into a defended square.
 */
export function see(pos: Position, sq: Square, attacker: Color): number {
  const target = pos.board.get(sq);
  if (!target || target.color === attacker) return 0;

  const legalFirst = attackersOf(pos, sq, attacker, pos.board.occupied).intersect(
    [...pos.board[attacker]].reduce((acc, from) => (pos.dests(from).has(sq) ? acc.with(from) : acc), SquareSet.empty()),
  );
  let from = leastValuable(pos, legalFirst);
  if (from === undefined) return 0;

  let occupied = pos.board.occupied;
  const gain: number[] = [PIECE_VALUE[target.role]];
  let side: Color = attacker;
  let d = 0;
  for (;;) {
    const moverValue = PIECE_VALUE[pos.board.get(from)!.role];
    occupied = occupied.without(from);
    side = opposite(side);
    const next = leastValuable(pos, attackersOf(pos, sq, side, occupied));
    if (next === undefined) break;
    // A king may only recapture if the square is no longer defended.
    if (pos.board.king.has(next) && !attackersOf(pos, sq, opposite(side), occupied).isEmpty()) break;
    d++;
    gain[d] = moverValue - gain[d - 1]!;
    from = next;
  }
  while (d > 0) {
    gain[d - 1] = -Math.max(-gain[d - 1]!, gain[d]!);
    d--;
  }
  return Math.max(0, gain[0]!);
}

/** The most material `attacker` can win with a single capture sequence in `pos` (0 if none). */
export function maxCaptureGain(pos: Position, attacker: Color): number {
  let best = 0;
  for (const sq of pos.board[opposite(attacker)]) {
    if (pos.board.king.has(sq)) continue;
    best = Math.max(best, see(pos, sq, attacker));
  }
  return best;
}

/**
 * How much material the mover gives up with `uci` from `fenBefore`, assuming the opponent then makes
 * their best capture: balance before the move minus balance after the move and that capture.
 * Positive = a sacrifice. A pawn is 1, a minor piece 3.
 */
export function sacrificeAmount(fenBefore: string, uci: string): number {
  const pos = positionFromFen(fenBefore);
  const mover = pos.turn;
  const before = materialBalance(pos, mover);
  pos.play(parseLegalUci(pos, uci));
  if (pos.isCheckmate()) return 0;
  const after = materialBalance(pos, mover) - maxCaptureGain(pos, opposite(mover));
  return before - after;
}
