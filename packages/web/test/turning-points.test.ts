import { describe, expect, test } from 'bun:test';
import type { Label, LabeledMove } from '@app/core';
import { resultHeadline, turningPointFrom } from '../src/viewmodel.ts';

const moves = (['book', 'mistake', 'best', 'inaccuracy', 'great', 'blunder'] as Label[]).map((label, i) => ({ ply: i + 1, label }) as LabeledMove);

describe('turningPointFrom', () => {
  test('finds the next and previous turning point, skipping ordinary moves', () => {
    expect(turningPointFrom(moves, 0, 1)).toBe(2);
    expect(turningPointFrom(moves, 2, 1)).toBe(5);
    expect(turningPointFrom(moves, 5, -1)).toBe(2);
    expect(turningPointFrom(moves, 4, -1)).toBe(2);
  });
  test('is null past either end, or with no analysis yet', () => {
    expect(turningPointFrom(moves, 6, 1)).toBeNull();
    expect(turningPointFrom(moves, 2, -1)).toBeNull();
    expect(turningPointFrom([], 0, 1)).toBeNull();
  });
});

test('resultHeadline', () => {
  expect(resultHeadline('You', 'win', 'kelly')).toBe('You beat kelly');
  expect(resultHeadline('hikaru', 'loss', 'magnus')).toBe('hikaru lost to magnus');
  expect(resultHeadline('You', 'draw', 'kelly')).toBe('You drew with kelly');
});
