import { describe, expect, test } from 'bun:test';
import { createOpeningTheory, INITIAL_FEN, playSan } from '@app/core';
import { loadOpenings } from '../src/book.ts';

const { entries, theory } = await loadOpenings();

describe('built opening theory (data/theory.json)', () => {
  test('matches the book and has every line', () => {
    expect(theory.positions).toBe(entries.length);
    expect(theory.lines.length).toBeGreaterThan(3000);
  });

  test('every line is legal from the starting position', () => {
    for (const [, name, sans] of theory.lines) expect(() => playSan(INITIAL_FEN, sans.split(' ')), name).not.toThrow();
  });

  test('every theory move points at real positions and a real label line', () => {
    for (const [from, to, , , count, label] of theory.edges) {
      expect(from >= -1 && from < entries.length && to >= 0 && to < entries.length).toBe(true);
      expect(count).toBeGreaterThan(0);
      expect(theory.lines[label]).toBeDefined();
    }
  });

  test('deep lines: the Najdorf offers its main sixth moves', () => {
    const t = createOpeningTheory(entries, theory);
    const fen = playSan(INITIAL_FEN, 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6'.split(' ')).at(-1)!.fenAfter;
    const sans = t.next(fen).map((m) => m.san);
    expect(sans).toEqual(expect.arrayContaining(['Bg5', 'Be3', 'Be2']));
  });
});
