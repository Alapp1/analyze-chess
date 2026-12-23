import { gameAccuracy } from './accuracy.ts';
import { DEFAULT_LABEL_CONFIG, labelMoves, type LabelConfig, type LabeledMove } from './labels.ts';
import { positionFromFen, type ParsedGame } from './pgn.ts';
import type { AnalysisCache, Engine, EngineSettings, PositionEval, Terminal } from './ports.ts';
import { positionExpectedPoints } from './winprob.ts';

/** Bump when labeling or accuracy logic changes, so cached game results are recomputed. */
export const ANALYSIS_VERSION = 2;

export interface GameAnalysis {
  version: number;
  key: string;
  engineId: string;
  settings: EngineSettings;
  headers: Record<string, string>;
  startFen: string;
  /** Evaluation of every position, starting position first. */
  positions: PositionEval[];
  moves: LabeledMove[];
  accuracy: { white: number | null; black: number | null };
}

export interface AnalyzeDeps {
  engine: Engine;
  cache?: AnalysisCache;
  isBook: (fen: string) => boolean;
  labelConfig?: LabelConfig;
}

export interface Progress {
  done: number;
  total: number;
}

/** Small, fast, non-cryptographic string hash (cyrb53) as 14 hex chars. */
export function hashString(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

export function settingsKey(engineId: string, s: EngineSettings): string {
  return `${engineId}|nodes=${s.nodes}|multipv=${s.multiPv}`;
}

export function gameKey(game: ParsedGame): string {
  return hashString(game.startFen + '|' + game.moves.map((m) => m.uci).join(' '));
}

export function terminalState(fen: string): Terminal | undefined {
  const pos = positionFromFen(fen);
  if (pos.isCheckmate()) return 'checkmate';
  if (pos.isStalemate()) return 'stalemate';
  if (pos.isInsufficientMaterial()) return 'insufficient';
  return undefined;
}

export function positionCacheKey(engineId: string, settings: EngineSettings, fen: string): string {
  return `${settingsKey(engineId, settings)}|${fen}`;
}

/** Evaluates one position, using the cache when possible. Terminal positions skip the engine. */
export async function evaluatePosition(
  fen: string,
  deps: Pick<AnalyzeDeps, 'engine' | 'cache'>,
  settings: EngineSettings,
): Promise<PositionEval> {
  const terminal = terminalState(fen);
  if (terminal) return { fen, lines: [], terminal };
  const key = positionCacheKey(deps.engine.id, settings, fen);
  const cached = await deps.cache?.getPosition(key);
  if (cached) return cached;
  const ev = await deps.engine.analyze(fen, settings);
  await deps.cache?.putPosition(key, ev);
  return ev;
}

/** Cache key for a game's finished analysis under an engine and settings. */
export function analysisKey(engineId: string, settings: EngineSettings, game: ParsedGame): string {
  return `v${ANALYSIS_VERSION}|${settingsKey(engineId, settings)}|${gameKey(game)}`;
}

/** Every position to evaluate for `game`: the start position, then the position after each move. */
export function gamePositions(game: ParsedGame): string[] {
  return [game.startFen, ...game.moves.map((m) => m.fenAfter)];
}

/**
 * Labels for the moves whose before/after positions are both evaluated so far
 * (`positions` is a prefix of the game's positions). Used to stream a review as it fills in.
 */
export function partialLabels(game: ParsedGame, positions: PositionEval[], deps: Pick<AnalyzeDeps, 'isBook' | 'labelConfig'>): LabeledMove[] {
  if (positions.length < 2) return [];
  const prefix = { ...game, moves: game.moves.slice(0, positions.length - 1) };
  return labelMoves(prefix, positions, deps.isBook, deps.labelConfig ?? DEFAULT_LABEL_CONFIG);
}

/** Builds the finished analysis from all position evaluations. */
export function finishAnalysis(
  game: ParsedGame,
  positions: PositionEval[],
  deps: Pick<AnalyzeDeps, 'engine' | 'isBook' | 'labelConfig'>,
  settings: EngineSettings,
): GameAnalysis {
  const moves = labelMoves(game, positions, deps.isBook, deps.labelConfig ?? DEFAULT_LABEL_CONFIG);
  const whiteWin = positions.map((p) => positionExpectedPoints(p, 'white') * 100);
  const acc = gameAccuracy(
    whiteWin,
    game.moves.map((m) => m.color),
    moves.map((m) => !m.forced), // book moves count, as on chess.com (calibrated)
  );
  return {
    version: ANALYSIS_VERSION,
    key: analysisKey(deps.engine.id, settings, game),
    engineId: deps.engine.id,
    settings,
    headers: game.headers,
    startFen: game.startFen,
    positions,
    moves,
    accuracy: { white: acc.white, black: acc.black },
  };
}

/** Analyzes a whole game in order (used by the CLI). The app uses AnalysisScheduler instead. */
export async function analyzeGame(
  game: ParsedGame,
  deps: AnalyzeDeps,
  settings: EngineSettings,
  onProgress?: (p: Progress) => void,
): Promise<GameAnalysis> {
  const key = analysisKey(deps.engine.id, settings, game);
  const cached = (await deps.cache?.getGame(key)) as GameAnalysis | null | undefined;
  if (cached) return cached;

  const fens = gamePositions(game);
  const positions: PositionEval[] = [];
  for (const fen of fens) {
    positions.push(await evaluatePosition(fen, deps, settings));
    onProgress?.({ done: positions.length, total: fens.length });
  }
  const analysis = finishAnalysis(game, positions, deps, settings);
  await deps.cache?.putGame(key, analysis);
  return analysis;
}
