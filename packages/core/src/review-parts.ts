// What the review service works out from a game itself: its opening's name, a summary for a pasted
// PGN, and the UI's view of the scheduler. Shared by the local server and the website's browser code.

import { gameKey, gamePositions } from './analyze.ts';
import { chessComOpeningPly, createChessComNamer, type ChessComNamer } from './chesscom-openings.ts';
import type { AnalysisState, GameSummary, ReviewEvent } from './games.ts';
import type { Opening, OpeningBook } from './openings.ts';
import type { ParsedGame } from './pgn.ts';
import type { AnalysisScheduler, SchedulerEvent } from './scheduler.ts';
import { foldOpeningText, type OpeningTheoryData } from './theory.ts';

/**
 * Names games' openings: chess.com's own name when the PGN carries one (with the ply it describes),
 * else the most specific Lichess name the game reached.
 */
export function createGameNamer(openings: { book: OpeningBook; theory?: OpeningTheoryData }): (game: ParsedGame) => Opening | null {
  let namer: ChessComNamer | null = null;
  return (game) => {
    const fens = gamePositions(game);
    let lichessPly = -1;
    for (let i = fens.length - 1; i >= 0 && lichessPly < 0; i--) if (openings.book.opening(fens[i]!)) lichessPly = i;
    const lichess = lichessPly >= 0 ? { ...openings.book.opening(fens[lichessPly]!)!, ply: lichessPly } : null;
    if (openings.theory && game.headers.ECOUrl) {
      namer ??= createChessComNamer(openings.theory.lines.map((l) => l[1]));
      const named = namer(game.headers.ECOUrl, game.headers.ECO ?? lichess?.eco ?? '');
      if (named) {
        // Without moves in the name, its depth is only known when it's the same name Lichess gives.
        const ply = chessComOpeningPly(named, game.moves.map((m) => m.san)) ?? (lichess && foldOpeningText(lichess.name) === foldOpeningText(named.name) ? lichess.ply : undefined);
        return { eco: named.eco, name: named.name, ...(ply !== undefined && { ply }) };
      }
    }
    return lichess;
  };
}

/** A queued or running analysis as the UI shows it; null when the scheduler isn't working on the game. */
export function jobState(scheduler: AnalysisScheduler, gameId: string): AnalysisState | null {
  const job = scheduler.status(gameId);
  if (!job) return null;
  const quick = scheduler.provisional(gameId);
  return { state: job.state, done: job.done, total: job.total, phase: job.phase, ...(quick && { accuracy: quick.accuracy }) };
}

/** What the UI hears about a scheduler event. */
export function reviewEvents(e: SchedulerEvent): ReviewEvent[] {
  switch (e.type) {
    case 'queued':
      return [{ type: 'status', gameId: e.gameId, status: { state: 'queued', done: 0, total: 0 } }];
    case 'progress':
      return [{ type: 'progress', gameId: e.gameId, phase: e.phase, index: e.index, done: e.done, total: e.total, moves: e.moves, position: e.position }];
    case 'provisional':
      return [{ type: 'provisional', gameId: e.gameId, analysis: e.analysis }];
    case 'done':
      return [
        { type: 'done', gameId: e.gameId, analysis: e.analysis },
        { type: 'status', gameId: e.gameId, status: { state: 'done', accuracy: e.analysis.accuracy } },
      ];
    case 'error':
      return [{ type: 'status', gameId: e.gameId, status: { state: 'error', message: e.message } }];
  }
}

const RESULT_CODES: Record<string, [string, string]> = {
  '1-0': ['win', 'lose'],
  '0-1': ['lose', 'win'],
  '1/2-1/2': ['agreed', 'agreed'],
};

/** A GameSummary for a pasted/uploaded PGN. The id is derived from the moves, so re-importing is idempotent. */
export function importedSummary(game: ParsedGame, pgn: string, now: number): GameSummary {
  const h = game.headers;
  const [wr, br] = RESULT_CODES[h.Result ?? ''] ?? ['unknown', 'unknown'];
  const date = (h.UTCDate ?? h.Date ?? '').replace(/\./g, '-');
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T${h.UTCTime ?? '12:00:00'}Z`) : NaN;
  return {
    id: `pgn-${gameKey(game)}`,
    url: '',
    endTime: Number.isFinite(parsedDate) ? parsedDate : now,
    timeClass: 'imported',
    timeControl: h.TimeControl ?? '-',
    rated: false,
    white: { username: h.White && h.White !== '?' ? h.White : 'White', rating: Number(h.WhiteElo) || 0, result: wr },
    black: { username: h.Black && h.Black !== '?' ? h.Black : 'Black', rating: Number(h.BlackElo) || 0, result: br },
    pgn,
  };
}
