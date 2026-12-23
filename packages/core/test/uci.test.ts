import { describe, expect, test } from 'bun:test';
import { parseInfoLine, PvCollector } from '../src/uci.ts';

const info = (s: string) => `info ${s}`;

describe('parseInfoLine', () => {
  test('parses depth, multipv, cp score and pv (white to move)', () => {
    const r = parseInfoLine(info('depth 18 seldepth 25 multipv 2 score cp 34 nodes 1000 nps 5 pv e2e4 e7e5 g1f3'), 'white');
    expect(r).toEqual({ multipv: 2, line: { moves: ['e2e4', 'e7e5', 'g1f3'], score: { cp: 34 }, depth: 18 }, nodes: 1000 });
  });

  test('converts black-to-move scores to White POV', () => {
    expect(parseInfoLine(info('depth 10 score cp 50 pv e7e5'), 'black')!.line.score).toEqual({ cp: -50 });
    expect(parseInfoLine(info('depth 10 score mate 3 pv d8h4'), 'black')!.line.score).toEqual({ mate: -3 });
  });

  test('defaults multipv to 1', () => {
    expect(parseInfoLine(info('depth 5 score cp 0 pv d2d4'), 'white')!.multipv).toBe(1);
  });

  test('ignores bound scores, lines without pv, and non-info output', () => {
    expect(parseInfoLine(info('depth 12 score cp 20 lowerbound pv e2e4'), 'white')).toBeNull();
    expect(parseInfoLine(info('depth 12 score cp 20 upperbound pv e2e4'), 'white')).toBeNull();
    expect(parseInfoLine(info('depth 1 currmove e2e4 currmovenumber 1'), 'white')).toBeNull();
    expect(parseInfoLine(info('string NNUE evaluation using nn-xyz.nnue'), 'white')).toBeNull();
    expect(parseInfoLine('bestmove e2e4 ponder e7e5', 'white')).toBeNull();
  });
});

describe('PvCollector', () => {
  test('keeps the latest line per multipv, sorted by index', () => {
    const c = new PvCollector('white');
    c.push(info('depth 10 multipv 2 score cp 10 pv d2d4'));
    c.push(info('depth 10 multipv 1 score cp 30 pv e2e4'));
    c.push(info('depth 11 multipv 1 score cp 25 pv e2e4 e7e5'));
    c.push(info('depth 11 multipv 1 score cp 99 lowerbound pv e2e4'));
    expect(c.lines().map((l) => [l.moves[0], l.score, l.depth])).toEqual([
      ['e2e4', { cp: 25 }, 11],
      ['d2d4', { cp: 10 }, 10],
    ]);
  });
});
