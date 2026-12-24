import { expect, test } from 'bun:test';
import { gamePositions, parseGame } from '@app/core';
import { moveSound, playSound } from '../src/sound.ts';

test('taking a piece sounds different from moving one', () => {
  const sounds = (pgn: string) => {
    const fens = gamePositions(parseGame(pgn));
    return fens.slice(1).map((f, i) => moveSound(fens[i]!, f));
  };
  expect(sounds('1. e4 d5 2. exd5 Qxd5 3. Nf3 *')).toEqual(['move', 'move', 'capture', 'capture', 'move']);
  expect(sounds('1. e4 a6 2. e5 d5 3. exd6 *').at(-1)).toBe('capture'); // en passant
  expect(sounds('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O *').at(-1)).toBe('move'); // castling
  expect(sounds('[SetUp "1"]\n[FEN "7k/P7/8/8/8/8/8/K7 w - - 0 1"]\n\n1. a8=Q+ *')).toEqual(['move']); // promotion
});

test('stepping back past a capture is a plain move', () => {
  const [, , before, after] = gamePositions(parseGame('1. e4 d5 2. exd5 *'));
  expect(moveSound(after!, before!)).toBe('move');
});

test('does nothing where there is no sound to play', () => {
  expect(() => playSound('move')).not.toThrow();
});
