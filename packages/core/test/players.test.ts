import { describe, expect, test } from 'bun:test';
import type { GameSummary } from '../src/games.ts';
import { followId, followRecord, headToHeadGames, isValidUsername, mergeFeed, opponentStats, unfollowRecord } from '../src/players.ts';
import { mergeRecords } from '../src/saved.ts';

let n = 0;
function game(white: string, black: string, end: number, result: 'white' | 'black' | 'draw', timeClass = 'blitz'): GameSummary {
  const [wr, br] = result === 'white' ? ['win', 'resigned'] : result === 'black' ? ['checkmated', 'win'] : ['agreed', 'agreed'];
  return {
    id: `g${++n}`,
    url: '',
    endTime: end,
    timeClass,
    timeControl: '180',
    rated: true,
    white: { username: white, rating: 1500, result: wr },
    black: { username: black, rating: 1600 + end, result: br },
    pgn: '',
  };
}

describe('isValidUsername', () => {
  test('chess.com usernames', () => {
    expect(isValidUsername('AidenLapp')).toBe(true);
    expect(isValidUsername('a_b-c9')).toBe(true);
    expect(isValidUsername('x')).toBe(false);
    expect(isValidUsername('has space')).toBe(false);
    expect(isValidUsername('../etc')).toBe(false);
  });
});

describe('opponentStats', () => {
  test('counts games and results per opponent, case-insensitively, most games first', () => {
    const games = [
      game('Me', 'Alice', 1, 'white'),
      game('alice', 'me', 2, 'white'), // Alice beat me as White
      game('Me', 'ALICE', 3, 'draw'),
      game('Bob', 'Me', 4, 'black'),
      game('Carol', 'Dave', 5, 'white'), // not my game
      game('Me', 'Eve', 6, 'white', 'imported'),
    ];
    const stats = opponentStats(games, 'me');
    expect(stats.map((s) => s.username)).toEqual(['ALICE', 'Bob']); // spelling from the latest game
    expect(stats[0]).toMatchObject({ games: 3, wins: 1, draws: 1, losses: 1, lastPlayed: 3, rating: 1603 });
    expect(stats[1]).toMatchObject({ games: 1, wins: 1, draws: 0, losses: 0 });
  });

  test('ties on games go to the most recent opponent', () => {
    const stats = opponentStats([game('Me', 'Old', 1, 'white'), game('Me', 'New', 9, 'white')], 'Me');
    expect(stats.map((s) => s.username)).toEqual(['New', 'Old']);
  });
});

describe('mergeFeed', () => {
  test('dedupes games shared by two followed players and sorts newest first', () => {
    const shared = game('A', 'B', 5, 'white');
    const feed = mergeFeed([[game('A', 'X', 1, 'white'), shared], [shared, game('B', 'Y', 9, 'black')]]);
    expect(feed.map((g) => g.endTime)).toEqual([9, 5, 1]);
  });

  test('respects the limit', () => {
    expect(mergeFeed([[game('A', 'X', 1, 'white'), game('A', 'X', 2, 'white')]], 1).map((g) => g.endTime)).toEqual([2]);
  });
});

describe('headToHeadGames', () => {
  test('keeps only games between the two players, either color', () => {
    const games = [game('Me', 'Rival', 1, 'white'), game('rival', 'me', 3, 'draw'), game('Me', 'Other', 2, 'white'), game('Rival', 'Other', 4, 'white')];
    expect(headToHeadGames(games, 'Me', 'RIVAL').map((g) => g.endTime)).toEqual([3, 1]);
  });
});

describe('follow records', () => {
  test('ids come from the lowercase username, so devices agree', () => {
    expect(followId('AidenLapp')).toBe(followId('aidenlapp'));
  });

  test('follow, follow again, unfollow, follow back', () => {
    const a = followRecord(null, 'Hikaru', 100)!;
    expect(a).toEqual({ id: 'follow:hikaru', username: 'Hikaru', createdAt: 100, updatedAt: 100 });
    expect(followRecord(a, 'Hikaru', 200)).toBeNull();
    const gone = unfollowRecord(a, 100)!; // same clock tick still moves updatedAt forward
    expect(gone.deletedAt).toBe(101);
    expect(unfollowRecord(gone, 300)).toBeNull();
    const back = followRecord(gone, 'Hikaru', 50)!;
    expect(back.deletedAt).toBeUndefined();
    expect(back.updatedAt).toBe(102);
    expect(back.createdAt).toBe(100);
  });

  test('merging two devices: the later change wins', () => {
    const followed = followRecord(null, 'Hikaru', 100)!;
    const unfollowedOnPhone = unfollowRecord(followed, 200)!;
    expect(mergeRecords([followed], [unfollowedOnPhone])[0]!.deletedAt).toBe(200);
    const refollowedOnMac = followRecord(unfollowedOnPhone, 'Hikaru', 300)!;
    expect(mergeRecords([unfollowedOnPhone], [refollowedOnMac])[0]!.deletedAt).toBeUndefined();
  });
});
