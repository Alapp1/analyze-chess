// Opening explorer: what strong players actually played from a position (Lichess's Masters
// database of over-the-board games). Unlike the named-opening data, it goes as deep as games do,
// so following the most-played move gives the book main line.

export interface ExplorerMove {
  uci: string;
  san: string;
  white: number;
  draws: number;
  black: number;
  averageRating: number;
  opening?: { eco: string; name: string } | null;
}

export interface ExplorerResult {
  white: number;
  draws: number;
  black: number;
  /** Most-played first. */
  moves: ExplorerMove[];
  opening?: { eco: string; name: string } | null;
}

export interface OpeningExplorer {
  masters(fen: string): Promise<ExplorerResult>;
}

/** What the UI talks to: explorer lookups plus the main line (computed where the cache is). */
export interface ExplorerService extends OpeningExplorer {
  /** The main line from `fen` in standard UCI (empty if masters haven't played on from here). */
  mainLine(fen: string): Promise<string[]>;
}

export const gamesOf = (m: Pick<ExplorerMove, 'white' | 'draws' | 'black'>) => m.white + m.draws + m.black;

export const MAIN_LINE_MAX_PLIES = 60;
/**
 * Stop the main line when its next move has fewer master games than this. Lower values run past
 * book into a handful of individual games (odd moves like ...Qb8-a7 in the Italian); at 300,
 * lines end around where opening books do (Najdorf ~move 16, Italian ~move 13).
 */
export const MAIN_LINE_MIN_GAMES = 300;

/**
 * The main line from `fen`: the most-played move, then the most-played reply, and so on, until
 * masters stop agreeing on enough games. Returns standard UCI moves.
 */
export async function mainLine(
  explorer: OpeningExplorer,
  fen: string,
  play: (fen: string, uci: string) => string,
  maxPlies = MAIN_LINE_MAX_PLIES,
  minGames = MAIN_LINE_MIN_GAMES,
): Promise<string[]> {
  const moves: string[] = [];
  let cur = fen;
  while (moves.length < maxPlies) {
    const top = (await explorer.masters(cur)).moves[0];
    if (!top || gamesOf(top) < minGames) break;
    moves.push(top.uci);
    cur = play(cur, top.uci);
  }
  return moves;
}
