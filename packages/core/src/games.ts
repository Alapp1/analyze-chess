// Games from an online source, and the review service the UI talks to.
// The server implements ReviewService in-process; the web app implements it over HTTP/WebSocket.

import type { GameAnalysis } from './analyze.ts';
import type { LabeledMove } from './labels.ts';
import type { Opening, OpeningEntry } from './openings.ts';
import type { OpeningTheoryData } from './theory.ts';
import type { ParsedGame } from './pgn.ts';
import type { Color, PositionEval } from './ports.ts';

export interface PlayerInfo {
  username: string;
  rating: number;
  /** Source-specific result code, e.g. chess.com's "win", "checkmated", "agreed". */
  result: string;
}

export interface GameSummary {
  /** Stable id from the source (chess.com game uuid). */
  id: string;
  url: string;
  /** Unix milliseconds. */
  endTime: number;
  timeClass: string;
  timeControl: string;
  rated: boolean;
  white: PlayerInfo;
  black: PlayerInfo;
  pgn: string;
  /** Accuracy from the source's own review, when it has one (chess.com CAPS). */
  sourceAccuracy?: { white: number; black: number };
}

export interface GameSource {
  /**
   * Newest-first games for a player, covering at least `minGames` when the history allows.
   * `latest` asks the source again sooner, for someone waiting to see the game they just played.
   */
  recentGames(username: string, minGames: number, latest?: boolean): Promise<GameSummary[]>;
  /** Months with games, newest first, as "YYYY-MM". */
  months(username: string): Promise<string[]>;
  /** A month's games, newest first. */
  monthGames(username: string, month: string): Promise<GameSummary[]>;
}

export type Outcome = 'win' | 'loss' | 'draw';

const DRAW_CODES = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

/** Outcome for a player from their chess.com result code. */
export function outcomeOf(result: string): Outcome {
  if (result === 'win') return 'win';
  return DRAW_CODES.has(result) ? 'draw' : 'loss';
}

/** Which side `username` played (case-insensitive), or null if they didn't play this game. */
export function colorOf(game: GameSummary, username: string): Color | null {
  const u = username.toLowerCase();
  if (game.white.username.toLowerCase() === u) return 'white';
  if (game.black.username.toLowerCase() === u) return 'black';
  return null;
}

export interface GameFilter {
  /** Time classes to include (e.g. "blitz"); empty or missing means all. */
  timeClasses?: string[];
  color?: Color;
  outcome?: Outcome;
}

/** Filters games from `username`'s point of view. Games they didn't play only pass color/outcome-free filters. */
export function filterGames<T extends { summary: GameSummary }>(items: T[], username: string, filter: GameFilter): T[] {
  return items.filter(({ summary }) => {
    if (filter.timeClasses?.length && !filter.timeClasses.includes(summary.timeClass)) return false;
    if (!filter.color && !filter.outcome) return true;
    const color = colorOf(summary, username);
    if (!color) return false;
    if (filter.color && color !== filter.color) return false;
    if (filter.outcome && outcomeOf(summary[color].result) !== filter.outcome) return false;
    return true;
  });
}

export interface Settings {
  /** Default chess.com username; null until set on first run. */
  username: string | null;
  /** How many of the newest unanalyzed games to pre-analyze. */
  preAnalyzeCount: number;
}

export const DEFAULT_SETTINGS: Settings = { username: null, preAnalyzeCount: 5 };

export type AnalysisState =
  | { state: 'none' }
  | {
      state: 'queued' | 'running';
      done: number;
      total: number;
      /** `quick`: first pass for the game on screen; `refining`: the full pass after it; `full`: the full pass alone. */
      phase?: 'quick' | 'full' | 'refining';
      /** The quick pass's accuracy, while the full analysis refines it. */
      accuracy?: { white: number | null; black: number | null };
    }
  | { state: 'done'; accuracy: { white: number | null; black: number | null } }
  | { state: 'error'; message: string };

export interface GameListItem {
  summary: GameSummary;
  analysis: AnalysisState;
  /** The most specific named opening the game reached, if any. */
  opening?: Opening | null;
}

export interface GameView {
  summary: GameSummary;
  game: ParsedGame;
  /** The finished analysis, or the quick pass's (`provisional: true`) while the full one runs. */
  analysis: GameAnalysis | null;
  /** Labels and position evaluations so far while the analysis is still running. */
  partial: LabeledMove[];
  partialPositions: PositionEval[];
  status: AnalysisState;
  /** The game's opening (chess.com's name when it has one), with the ply it describes. */
  opening?: Opening | null;
}

export type ReviewEvent =
  | { type: 'status'; gameId: string; status: AnalysisState }
  | {
      type: 'progress';
      gameId: string;
      phase: 'quick' | 'full' | 'refining';
      /** The position just evaluated (0 = the start). */
      index: number;
      done: number;
      total: number;
      moves: LabeledMove[];
      position: PositionEval;
    }
  /** The quick first pass is complete: a full (provisional) review while the full analysis runs. */
  | { type: 'provisional'; gameId: string; analysis: GameAnalysis }
  | { type: 'done'; gameId: string; analysis: GameAnalysis };

/** Receives live engine output for a position; `final` is true once the search has finished. */
export type LiveListener = (evaluation: PositionEval, final: boolean) => void;

export interface ReviewService {
  getSettings(): Promise<Settings>;
  saveSettings(settings: Partial<Settings>): Promise<Settings>;
  /**
   * Recent games, newest first, for `username` (default: the settings user). Pre-analysis only
   * starts for the settings user's own games.
   */
  recentGames(username?: string): Promise<GameListItem[]>;
  /** Months with games, newest first ("YYYY-MM"), for `username` (default: the settings user). */
  months(username?: string): Promise<string[]>;
  /** Games in one month, newest first. No pre-analysis. */
  monthGames(month: string, username?: string): Promise<GameListItem[]>;
  /** Adds a game from PGN text and returns its id, ready for openGame. */
  importPgn(pgn: string): Promise<{ id: string }>;
  /** Loads a game for review and moves its analysis to the front of the queue. */
  openGame(id: string): Promise<GameView>;
  /** The same view for a list or preview: never starts or reorders analysis. */
  peekGame(id: string): Promise<GameView>;
  subscribe(listener: (e: ReviewEvent) => void): () => void;
  /**
   * Streams engine output for any position, ahead of all game analysis. Only one live search
   * runs at a time: a new call replaces the previous one. Returns a function that stops it.
   */
  liveEval(fen: string, listener: LiveListener): () => void;
  /** The opening book (names and book positions), for recognizing openings as moves are played. */
  openingBook(): Promise<OpeningEntry[]>;
  /** Named lines with full moves, and theory moves per book position (indexes into openingBook()). */
  openingTheory(): Promise<OpeningTheoryData>;
}
