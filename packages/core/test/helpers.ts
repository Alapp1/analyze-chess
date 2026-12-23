import { Chess, makeUci } from 'chessops';
import type { AnalysisCache, Engine, EngineSettings, PositionEval, PvLine, Score } from '../src/ports.ts';
import { positionFromFen } from '../src/pgn.ts';

const K = 0.00368208;

/** White-POV centipawns that give White exactly `ep` expected points (inverse of the Lichess formula). */
export function cpForEp(ep: number): number {
  return -Math.log(1 / ep - 1) / K;
}

/** A score giving White `ep` expected points. */
export function whiteEp(ep: number): Score {
  return { cp: cpForEp(ep) };
}

export function line(uci: string, score: Score, depth = 20): PvLine {
  return { moves: [uci], score, depth };
}

export function ev(fen: string, ...lines: PvLine[]): PositionEval {
  return { fen, lines };
}

export const startPos = (): Chess => Chess.default();
export const fromFen = (fen: string): Chess => positionFromFen(fen);

/** Any legal move in `fen`, in UCI. */
export function firstLegalUci(fen: string): string {
  const pos = positionFromFen(fen);
  for (const [from, dests] of pos.allDests()) {
    for (const to of dests) return makeUci({ from, to });
  }
  throw new Error(`no legal moves: ${fen}`);
}

/** Engine double: returns scripted evals by FEN, otherwise 0.00 with the first legal move. Counts calls. */
export class FakeEngine implements Engine {
  readonly id: string;
  calls: { fen: string; settings: EngineSettings }[] = [];
  constructor(
    private scripted: Map<string, PositionEval> = new Map(),
    id = 'fake-1',
  ) {
    this.id = id;
  }
  async analyze(fen: string, settings: EngineSettings): Promise<PositionEval> {
    this.calls.push({ fen, settings });
    const s = this.scripted.get(fen);
    if (s) return s;
    const pos = positionFromFen(fen);
    for (const [from, dests] of pos.allDests()) {
      for (const to of dests) return ev(fen, line(makeUci({ from, to }), { cp: 0 }));
    }
    throw new Error(`FakeEngine asked to analyze a position with no legal moves: ${fen}`);
  }
  stop(): void {}
}

export class MemoryCache implements AnalysisCache {
  games = new Map<string, unknown>();
  positions = new Map<string, PositionEval>();
  async getGame(key: string) {
    return this.games.get(key) ?? null;
  }
  async putGame(key: string, a: unknown) {
    this.games.set(key, structuredClone(a));
  }
  async getPosition(key: string) {
    return this.positions.get(key) ?? null;
  }
  async putPosition(key: string, e: PositionEval) {
    this.positions.set(key, structuredClone(e));
  }
}
