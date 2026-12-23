import { describe, expect, test } from 'bun:test';
import { filterableThemes, formatClock, puzzlePrompt, ratingDelta, themeName } from '../src/puzzle-viewmodel.ts';

describe('formatClock', () => {
  test('minutes and zero-padded seconds, rounding up', () => {
    expect(formatClock(180_000)).toBe('3:00');
    expect(formatClock(125_000)).toBe('2:05');
    expect(formatClock(8_200)).toBe('0:09');
    expect(formatClock(1)).toBe('0:01');
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(-50)).toBe('0:00');
  });
});

describe('ratingDelta', () => {
  test('signed, rounded change', () => {
    expect(ratingDelta(1500, 1512.4)).toBe('+12');
    expect(ratingDelta(1500, 1491.6)).toBe('−8');
    expect(ratingDelta(1500, 1500.3)).toBe('±0');
  });
});

describe('themeName', () => {
  test('known and camelCase tags', () => {
    expect(themeName('mateIn2')).toBe('Mate in 2');
    expect(themeName('hangingPiece')).toBe('Hanging piece');
    expect(themeName('fork')).toBe('Fork');
    expect(themeName('backRankMate')).toBe('Back rank mate');
  });
  test('filterable themes drop length and evaluation tags', () => {
    expect(filterableThemes(['short', 'fork', 'crushing', 'mateIn1'])).toEqual(['fork', 'mateIn1']);
  });
});

describe('puzzlePrompt', () => {
  test('names the side to move', () => {
    expect(puzzlePrompt('your-move', 'black')).toBe('Black to move. Find the best move.');
    expect(puzzlePrompt('solved', 'white')).toBe('Solved!');
  });
});
