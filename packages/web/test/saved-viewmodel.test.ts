import { describe, expect, test } from 'bun:test';
import { playLine } from '@app/core';
import { defaultSavedName, lineAfterMove, lineText } from '../src/viewmodel.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('lineAfterMove', () => {
  const line = playLine(START, ['e2e4', 'e7e5', 'g1f3']);

  test('appends at the end', () => {
    const r = lineAfterMove(START, line, 3, 'b8c6');
    expect(r.line.map((m) => m.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
    expect(r.cursor).toBe(4);
  });
  test('replaying the next move just advances, keeping the rest of the line', () => {
    const r = lineAfterMove(START, line, 1, 'e7e5');
    expect(r.line).toBe(line);
    expect(r.cursor).toBe(2);
  });
  test('a different move branches: the rest of the line is replaced', () => {
    const r = lineAfterMove(START, line, 1, 'c7c5');
    expect(r.line.map((m) => m.san)).toEqual(['e4', 'c5']);
  });
  test('from the start position', () => {
    expect(lineAfterMove(START, [], 0, 'd2d4').line.map((m) => m.san)).toEqual(['d4']);
  });
  test('illegal moves throw', () => {
    expect(() => lineAfterMove(START, line, 3, 'e1e3')).toThrow();
  });
});

describe('lineText and default names', () => {
  const line = playLine(START, ['e2e4', 'e7e5', 'g1f3', 'b8c6']);
  test('numbers moves, and truncates with an ellipsis', () => {
    expect(lineText(line)).toBe('1. e4 e5 2. Nf3 Nc6');
    expect(lineText(line, 3)).toBe('1. e4 e5 2. Nf3 …');
  });
  test('a line starting with Black shows "N..."', () => {
    const black = playLine('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', ['c7c5', 'g1f3']);
    expect(lineText(black)).toBe('1... c5 2. Nf3');
  });
  test('default names', () => {
    expect(defaultSavedName('line', line, 'vs bob · Dec 17')).toBe('1. e4 e5 2. Nf3 … (vs bob · Dec 17)');
    expect(defaultSavedName('position', [], 'vs bob · Dec 17')).toBe('Position (vs bob · Dec 17)');
    expect(defaultSavedName('position', [])).toBe('Position');
  });
});
