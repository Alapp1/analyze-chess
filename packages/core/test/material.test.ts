import { describe, expect, test } from 'bun:test';
import { parseSquare } from 'chessops';
import { materialBalance, sacrificeAmount, see } from '../src/material.ts';
import { fromFen } from './helpers.ts';

const sq = (s: string) => parseSquare(s as Parameters<typeof parseSquare>[0])!;

describe('materialBalance', () => {
  test('start position is level', () => {
    expect(materialBalance(fromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), 'white')).toBe(0);
  });
  test('counts from the given side', () => {
    const pos = fromFen('4k3/8/8/8/8/8/8/3QK3 w - - 0 1');
    expect(materialBalance(pos, 'white')).toBe(9);
    expect(materialBalance(pos, 'black')).toBe(-9);
  });
});

describe('see (attacker must be the side to move)', () => {
  test('undefended pawn: wins it', () => {
    expect(see(fromFen('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1'), sq('d5'), 'white')).toBe(1);
  });
  test('pawn for pawn: even', () => {
    expect(see(fromFen('4k3/8/4p3/3p4/4P3/8/8/4K3 w - - 0 1'), sq('d5'), 'white')).toBe(0);
  });
  test('queen should not take a pawn-defended pawn', () => {
    expect(see(fromFen('4k3/8/4p3/3p4/8/8/8/3QK3 w - - 0 1'), sq('d5'), 'white')).toBe(0);
  });
  test('x-ray: doubled rooks win a pawn defended once', () => {
    expect(see(fromFen('3rk3/8/8/3p4/8/8/3R4/3RK3 w - - 0 1'), sq('d5'), 'white')).toBe(1);
    // Single rook: Rxd5 Rxd5 loses the exchange, so don't capture.
    expect(see(fromFen('3rk3/8/8/3p4/8/8/8/3RK3 w - - 0 1'), sq('d5'), 'white')).toBe(0);
  });
  test('a pinned piece cannot make the first capture', () => {
    expect(see(fromFen('4k3/8/8/4n3/8/3B4/8/4RK2 b - - 0 1'), sq('d3'), 'black')).toBe(0);
    expect(see(fromFen('4k3/8/8/4n3/8/3B4/8/R4K2 b - - 0 1'), sq('d3'), 'black')).toBe(3);
  });
  test('king cannot recapture onto a defended square', () => {
    // Qxf7+ (defended by Bc4): Kxf7 is illegal, so Black can't capture at all.
    const pos = fromFen('rnbqkbnr/pppp1Qpp/8/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 3');
    expect(see(pos, sq('f7'), 'black')).toBe(0);
  });
});

describe('sacrificeAmount', () => {
  test('winning a free pawn is negative', () => {
    expect(sacrificeAmount('4k3/8/8/3p4/8/8/8/3QK3 w - - 0 1', 'd1d5')).toBe(-1);
  });
  test('moving the queen to an attacked square gives it up', () => {
    expect(sacrificeAmount('4k3/8/4p3/8/8/8/8/3QK3 w - - 0 1', 'd1d5')).toBe(9);
  });
  test('Greek gift Bxh7+ gives up a bishop for a pawn (2)', () => {
    expect(sacrificeAmount('r1bq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 1', 'd3h7')).toBe(2);
  });
  test('an even trade is not a sacrifice', () => {
    expect(sacrificeAmount('4k3/8/4p3/3n4/8/2N5/8/4K3 w - - 0 1', 'c3d5')).toBe(0);
  });
  test('a pawn sacrifice is only 1', () => {
    expect(sacrificeAmount('4k3/8/3p4/8/8/8/4P3/4K3 w - - 0 1', 'e2e4')).toBe(0);
    expect(sacrificeAmount('4k3/8/8/3p4/8/8/4P3/4K3 w - - 0 1', 'e2e4')).toBe(1);
  });
  test('checkmate is never a sacrifice', () => {
    expect(sacrificeAmount('rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2', 'd8h4')).toBe(0);
  });
});
