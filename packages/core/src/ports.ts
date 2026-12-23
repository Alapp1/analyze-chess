// Interfaces between pure core logic and the outside world (engine, storage).
// Implementations live in `server` (and later `web`); core only depends on these.

export type Color = 'white' | 'black';

/** Engine score, always from White's point of view once normalized. `mate > 0` means White mates. */
export type Score = { cp: number } | { mate: number };

export interface PvLine {
  /** Principal variation in UCI notation; `moves[0]` is the line's first move. */
  moves: string[];
  score: Score;
  depth: number;
}

export type Terminal = 'checkmate' | 'stalemate' | 'insufficient';

export interface PositionEval {
  fen: string;
  /** Best line first. Empty when the position is terminal. */
  lines: PvLine[];
  /** Set when the game is over in this position; no engine search is done. */
  terminal?: Terminal;
}

export interface EngineSettings {
  /** Node budget per position. Nodes rather than time, so the cost of a search is predictable. */
  nodes: number;
  multiPv: number;
}

export interface Engine {
  /** Identifies the engine build, e.g. "Stockfish 19". Part of every cache key. */
  readonly id: string;
  analyze(fen: string, settings: EngineSettings, onInfo?: (partial: PositionEval) => void): Promise<PositionEval>;
  /** Stops the current search; its pending `analyze` resolves with the best result so far. */
  stop(): void;
}

export interface AnalysisCache {
  getGame(key: string): Promise<unknown | null>;
  putGame(key: string, analysis: unknown): Promise<void>;
  getPosition(key: string): Promise<PositionEval | null>;
  putPosition(key: string, evaluation: PositionEval): Promise<void>;
}
