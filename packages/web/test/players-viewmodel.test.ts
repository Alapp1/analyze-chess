import { describe, expect, test } from 'bun:test';
import type { GameSummary } from '@app/core';
import { addRecentSearch, feedPlayer, gameHref, joinedText, playerHref, profileRatings, recordText, removeRecentSearch, searchSuggestions } from '../src/viewmodel.ts';

describe('links', () => {
  test('game links open from another player\'s side with ?as=', () => {
    expect(gameHref('abc')).toBe('/game/abc');
    expect(gameHref('a/b', 'Hikaru')).toBe('/game/a%2Fb?as=Hikaru');
    expect(playerHref('x y')).toBe('/player/x%20y');
  });
});

describe('recent searches', () => {
  test('newest first, no duplicates in any case, capped', () => {
    expect(addRecentSearch(['b', 'A'], ' a ')).toEqual(['a', 'b']);
    expect(addRecentSearch(['1', '2', '3'], '4', 3)).toEqual(['4', '1', '2']);
  });
});

test('removeRecentSearch drops one name in any case', () => {
  expect(removeRecentSearch(['Hikaru', 'bob'], 'hikaru')).toEqual(['bob']);
  expect(removeRecentSearch(['bob'], 'amy')).toEqual(['bob']);
});

describe('searchSuggestions', () => {
  test('prefix matches across sources in priority order, deduped', () => {
    expect(searchSuggestions('hi', [['Hikaru'], ['hikaru', 'Hillary', 'Bob'], ['Hiro']])).toEqual(['Hikaru', 'Hillary', 'Hiro']);
    expect(searchSuggestions('x', [['a', 'b']])).toEqual([]);
    expect(searchSuggestions('a', [['a1', 'a2', 'a3']], 2)).toEqual(['a1', 'a2']);
  });
});

describe('feedPlayer', () => {
  const s = { white: { username: 'Carol', rating: 1, result: 'win' }, black: { username: 'Hikaru', rating: 1, result: 'resigned' } } as GameSummary;
  test('the followed player in the game', () => {
    expect(feedPlayer(s, ['magnus', 'hikaru'])).toBe('hikaru');
    expect(feedPlayer(s, [])).toBe('Carol');
  });
});

describe('profile display', () => {
  test('ratings in a fixed order, missing ones skipped', () => {
    expect(profileRatings({ username: 'x', url: '', ratings: { daily: 1, blitz: 2, rapid: 3 } })).toEqual([
      { timeClass: 'rapid', rating: 3 },
      { timeClass: 'blitz', rating: 2 },
      { timeClass: 'daily', rating: 1 },
    ]);
  });
  test('record and joined text', () => {
    expect(recordText({ wins: 3, draws: 1, losses: 2 })).toBe('3W 1D 2L');
    expect(joinedText(Date.UTC(2019, 2, 15))).toBe('Joined Mar 2019');
    expect(joinedText(undefined)).toBe('');
  });
});
