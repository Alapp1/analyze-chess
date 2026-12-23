import { describe, expect, test } from 'bun:test';
import { expectedPoints, formatScore, positionExpectedPoints, toWhitePov, whiteWinPercent } from '../src/winprob.ts';

describe('whiteWinPercent', () => {
  test('0 cp is 50%', () => expect(whiteWinPercent({ cp: 0 })).toBe(50));

  test('matches the Lichess formula at reference points', () => {
    // 50 + 50 * (2 / (1 + exp(-0.00368208 * cp)) - 1)
    expect(whiteWinPercent({ cp: 100 })).toBeCloseTo(59.1, 1);
    expect(whiteWinPercent({ cp: 300 })).toBeCloseTo(75.1, 1);
    expect(whiteWinPercent({ cp: -300 })).toBeCloseTo(24.9, 1);
  });

  test('clamps at ±1000 cp', () => {
    expect(whiteWinPercent({ cp: 5000 })).toBe(whiteWinPercent({ cp: 1000 }));
    expect(whiteWinPercent({ cp: -5000 })).toBe(whiteWinPercent({ cp: -1000 }));
  });

  test('mate is a certain result', () => {
    expect(whiteWinPercent({ mate: 3 })).toBe(100);
    expect(whiteWinPercent({ mate: -1 })).toBe(0);
  });

  test('symmetric: ep(x) + ep(-x) = 1', () => {
    for (const cp of [0, 37, 150, 420, 999]) {
      expect(expectedPoints({ cp }, 'white') + expectedPoints({ cp: -cp }, 'white')).toBeCloseTo(1, 12);
    }
  });
});

describe('expectedPoints', () => {
  test('flips for Black', () => {
    expect(expectedPoints({ cp: 200 }, 'black')).toBeCloseTo(1 - expectedPoints({ cp: 200 }, 'white'), 12);
    expect(expectedPoints({ mate: -2 }, 'black')).toBe(1);
  });
});

describe('toWhitePov', () => {
  test('white to move is unchanged', () => expect(toWhitePov({ cp: 50 }, 'white')).toEqual({ cp: 50 }));
  test('black to move negates cp and mate', () => {
    expect(toWhitePov({ cp: 50 }, 'black')).toEqual({ cp: -50 });
    expect(toWhitePov({ mate: 2 }, 'black')).toEqual({ mate: -2 });
  });
});

describe('positionExpectedPoints', () => {
  const matedWhite = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
  test('checkmate: side to move gets 0', () => {
    expect(positionExpectedPoints({ fen: matedWhite, lines: [], terminal: 'checkmate' }, 'white')).toBe(0);
    expect(positionExpectedPoints({ fen: matedWhite, lines: [], terminal: 'checkmate' }, 'black')).toBe(1);
  });
  test('stalemate is a draw', () => {
    expect(positionExpectedPoints({ fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', lines: [], terminal: 'stalemate' }, 'white')).toBe(0.5);
  });
});

describe('formatScore', () => {
  test('formats cp and mate', () => {
    expect(formatScore({ cp: 35 })).toBe('+0.35');
    expect(formatScore({ cp: -120 })).toBe('-1.20');
    expect(formatScore({ mate: 3 })).toBe('M3');
    expect(formatScore({ mate: -2 })).toBe('-M2');
  });
});
