import { Chess, isNormal, makeUci, parseUci, squareRank, type Move, type Position } from 'chessops';
import { normalizeMove } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { parsePgn, startingPosition } from 'chessops/pgn';
import { makeSan, parseSan } from 'chessops/san';
import type { Color } from './ports.ts';

export interface ParsedMove {
  /** 1-based half-move index within the game. */
  ply: number;
  color: Color;
  /** Full-move number as shown in the move list ("12." / "12..."). */
  moveNumber: number;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  /** Number of legal moves in `fenBefore`; 1 means the move was forced. */
  legalMoves: number;
}

export interface ParsedGame {
  headers: Record<string, string>;
  startFen: string;
  moves: ParsedMove[];
}

export class PgnParseError extends Error {}

/**
 * Standard UCI for a move, as Stockfish and chessground write it: castling is king-to-destination
 * (e1g1), not chessops' internal king-takes-rook (e1h1).
 */
export function standardUci(pos: Position, move: Move): string {
  if (isNormal(move) && pos.board.king.has(move.from)) {
    const target = pos.board.get(move.to);
    if (target?.role === 'rook' && target.color === pos.turn) {
      const to = squareRank(move.from) * 8 + (move.to > move.from ? 6 : 2);
      return makeUci({ from: move.from, to });
    }
  }
  return makeUci(move);
}

/** Parses a UCI move (standard or king-takes-rook castling) and checks it's legal in `pos`. */
export function parseLegalUci(pos: Position, uci: string): Move {
  const raw = parseUci(uci);
  const move = raw && normalizeMove(pos, raw);
  if (!move || !pos.isLegal(move)) throw new PgnParseError(`illegal move ${uci} in ${fenOf(pos)}`);
  return move;
}

export function fenOf(pos: Position): string {
  return makeFen(pos.toSetup());
}

function countLegalMoves(pos: Position): number {
  let n = 0;
  for (const [, dests] of pos.allDests()) n += dests.size();
  return n;
}

/** Parses the first game in `text`, following the mainline only. */
export function parseGame(text: string): ParsedGame {
  const games = parsePgn(text);
  const game = games[0];
  if (!game) throw new PgnParseError('no game found in PGN');

  const start = startingPosition(game.headers);
  if (start.isErr) throw new PgnParseError(`invalid starting position: ${start.error.message}`);
  const pos = start.value;
  if (pos.rules !== 'chess') throw new PgnParseError(`unsupported variant: ${pos.rules}`);

  const startFen = fenOf(pos);
  const moves: ParsedMove[] = [];
  let ply = 0;
  for (const node of game.moves.mainline()) {
    const move = parseSan(pos, node.san);
    const color = pos.turn;
    const moveNumber = pos.fullmoves;
    if (!move) {
      throw new PgnParseError(`illegal or unreadable move "${node.san}" at move ${moveNumber}${color === 'white' ? '.' : '...'}`);
    }
    const fenBefore = fenOf(pos);
    const legalMoves = countLegalMoves(pos);
    const san = makeSan(pos, move);
    const uci = standardUci(pos, move);
    pos.play(move);
    ply++;
    moves.push({ ply, color, moveNumber, san, uci, fenBefore, fenAfter: fenOf(pos), legalMoves });
  }

  const headers: Record<string, string> = {};
  for (const [k, v] of game.headers) headers[k] = v;
  return { headers, startFen, moves };
}

/** Builds a ParsedGame from a starting position and UCI moves (used by tests and engine lines). */
export function gameFromUci(startPos: Position, uciMoves: string[]): ParsedGame {
  const pos = startPos.clone();
  const startFen = fenOf(pos);
  const moves: ParsedMove[] = uciMoves.map((input, i) => {
    const move = parseLegalUci(pos, input);
    const uci = standardUci(pos, move);
    const color = pos.turn;
    const moveNumber = pos.fullmoves;
    const fenBefore = fenOf(pos);
    const legalMoves = countLegalMoves(pos);
    const san = makeSan(pos, move);
    pos.play(move);
    return { ply: i + 1, color, moveNumber, san, uci, fenBefore, fenAfter: fenOf(pos), legalMoves };
  });
  return { headers: {}, startFen, moves };
}

/** SAN for a UCI move in the position given by `fen`. */
export function sanOf(fen: string, uci: string): string {
  const pos = positionFromFen(fen);
  return makeSan(pos, parseLegalUci(pos, uci));
}

export function positionFromFen(fen: string): Chess {
  const setup = parseFen(fen);
  if (setup.isErr) throw new PgnParseError(`invalid FEN: ${fen}`);
  const pos = Chess.fromSetup(setup.value);
  if (pos.isErr) throw new PgnParseError(`illegal position: ${fen}`);
  return pos.value;
}
