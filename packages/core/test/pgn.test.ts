import { describe, expect, test } from 'bun:test';
import { parseGame, PgnParseError, sanOf } from '../src/pgn.ts';

const CHESSCOM = `[Event "Live Chess"]
[Site "Chess.com"]
[White "alice"]
[Black "bob"]
[Result "0-1"]
[TimeControl "180"]

1. f3 {[%clk 0:02:59.9]} 1... e5 {[%clk 0:02:59.1]} 2. g4?? {[%clk 0:02:58]} (2. e4 Nc6) 2... Qh4# {[%clk 0:02:57]} 0-1
`;

describe('parseGame', () => {
  test('parses a chess.com PGN with clocks, NAGs and a variation (mainline only)', () => {
    const g = parseGame(CHESSCOM);
    expect(g.headers.White).toBe('alice');
    expect(g.moves.map((m) => m.san)).toEqual(['f3', 'e5', 'g4', 'Qh4#']);
    expect(g.moves.map((m) => m.uci)).toEqual(['f2f3', 'e7e5', 'g2g4', 'd8h4']);
    expect(g.moves.map((m) => [m.ply, m.color, m.moveNumber])).toEqual([
      [1, 'white', 1],
      [2, 'black', 1],
      [3, 'white', 2],
      [4, 'black', 2],
    ]);
    expect(g.startFen).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    expect(g.moves[3]!.fenAfter).toBe('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
    // FENs chain: each move starts where the previous ended.
    for (let i = 1; i < g.moves.length; i++) expect(g.moves[i]!.fenBefore).toBe(g.moves[i - 1]!.fenAfter);
    expect(g.moves[0]!.legalMoves).toBe(20);
  });

  test('honors a SetUp/FEN header', () => {
    const g = parseGame(`[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]\n\n1. e4 Kd7 *`);
    expect(g.startFen).toBe('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1');
    expect(g.moves.map((m) => m.uci)).toEqual(['e2e4', 'e8d7']);
  });

  test('counts a single legal move as forced', () => {
    const g = parseGame(`[SetUp "1"]\n[FEN "k7/8/8/8/8/8/1r6/K7 w - - 0 1"]\n\n1. Kxb2 *`);
    expect(g.moves[0]!.legalMoves).toBe(1);
  });

  test('rejects an illegal move with its location', () => {
    expect(() => parseGame('1. e4 e5 2. Ke3 *')).toThrow(PgnParseError);
    expect(() => parseGame('1. e4 e5 2. Ke3 *')).toThrow(/Ke3.*move 2\./);
  });

  test('castling is written as standard UCI (king to destination square)', () => {
    const g = parseGame('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O d6 5. d4 Bg4 6. Nc3 Qd7 7. Be3 O-O-O *');
    expect(g.moves[6]!.uci).toBe('e1g1');
    expect(g.moves[13]!.uci).toBe('e8c8');
  });

  test('an empty game has no moves', () => {
    expect(parseGame('*').moves).toEqual([]);
  });
});

describe('sanOf', () => {
  test('accepts both castling notations', () => {
    const fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    expect(sanOf(fen, 'e1g1')).toBe('O-O');
    expect(sanOf(fen, 'e1h1')).toBe('O-O');
    expect(sanOf(fen, 'e1c1')).toBe('O-O-O');
  });

  test('converts UCI to SAN', () => {
    expect(sanOf('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'g1f3')).toBe('Nf3');
  });
});
