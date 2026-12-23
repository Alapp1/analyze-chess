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
  /**
   * Game analysis only: spend less on easy positions (see `analysisBudget` in analyze.ts). Part of
   * the cache key, so results under different rules never mix. The engine itself ignores it.
   */
  easy?: EasyRules;
}

/** When a game position counts as easy, and how much search it gets then. */
export interface EasyRules {
  /** Budget for opening-book positions and positions with a single legal move. */
  nodes: number;
  /** A search may stop once it has used this many nodes... */
  stopAfter: number;
  /** ...if its best move and score (within this many centipawns) haven't changed since `stopAfter / 2`. */
  stableCp: number;
  /**
   * How the stop happens. `watch`: one search, stopped at the first progress report past
   * `stopAfter` (Stockfish reports mostly at the end of each depth, so often well past it).
   * `restart`: a search limited to exactly `stopAfter`; if it hasn't settled, a second search
   * with the full budget (reusing the hash table).
   */
  mode?: 'watch' | 'restart';
}

export interface Engine {
  /** Identifies the engine build, e.g. "Stockfish 19". Part of every cache key. */
  readonly id: string;
  /** `onInfo` gets the lines so far and how many nodes the search has used. */
  analyze(fen: string, settings: EngineSettings, onInfo?: (partial: PositionEval, nodes: number) => void): Promise<PositionEval>;
  /** Stops the current search; its pending `analyze` resolves with the best result so far. */
  stop(): void;
}

export interface AnalysisCache {
  getGame(key: string): Promise<unknown | null>;
  putGame(key: string, analysis: unknown): Promise<void>;
  getPosition(key: string): Promise<PositionEval | null>;
  putPosition(key: string, evaluation: PositionEval): Promise<void>;
}
