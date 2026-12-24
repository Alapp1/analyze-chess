// The chess side of the iPhone app, run by JavaScriptCore. It's the website's own code (labels,
// accuracy, the analysis scheduler, puzzle rules, texts), with Swift in place of the browser:
// native Stockfish, the network, and a database. `bun run ios:core` bundles it into the app.
import './host.ts';
import { createOpeningBook, UciEngine, type Engine, type EngineSettings, type GameListItem, type GameSummary, type OpeningBook, type PositionEval } from '../../packages/core/src/index.ts';
import { HttpPlayersService, HttpPuzzleService, HttpReviewService, HttpSessionService } from '../../packages/web/src/api.ts';
import { formatAccuracy, formatMonth, gameRow, guestDataText } from '../../packages/web/src/viewmodel.ts';
import { BrowserReviewService } from '../../packages/web/src/website/review.ts';
import type { Accuracy, BrowserStorage } from '../../packages/web/src/website/storage.ts';
import { PuzzleController } from './puzzle.ts';
import { ReviewController } from './review.ts';

/** Part of every cache key: change it with the Stockfish version in setup.sh. */
const ENGINE_ID = 'Stockfish 19 (iPhone)';

const storage: BrowserStorage = {
  getGame: async (key) => read('game', key),
  putGame: async (key, analysis) => write('game', key, analysis),
  getPosition: async (key) => read<PositionEval>('position', key),
  putPosition: async (key, evaluation) => write('position', key, evaluation),
  getAccuracy: async (id) => read<Accuracy>('accuracy', id),
  putAccuracy: async (id, accuracy) => write('accuracy', id, accuracy),
  getImported: async (id) => read<GameSummary>('imported', id),
  putImported: async (summary) => write('imported', summary.id, summary),
};
function read<T>(store: string, key: string): T | null {
  const text = host.get(store, key);
  return text ? (JSON.parse(text) as T) : null;
}
const write = (store: string, key: string, value: unknown) => host.put(store, key, JSON.stringify(value));

/** Native Stockfish, started by the first search. */
class NativeEngine implements Engine {
  readonly id = ENGINE_ID;
  readonly uci = new UciEngine(ENGINE_ID, (command) => host.engine(command));
  private started: Promise<unknown> | null = null;
  private stopped = false;

  constructor(private options: Record<string, number>) {}

  async analyze(fen: string, settings: EngineSettings, onInfo?: (partial: PositionEval, nodes: number) => void): Promise<PositionEval> {
    this.stopped = false;
    this.started ??= this.uci.handshake(this.options);
    await this.started;
    if (this.stopped) return { fen, lines: [] };
    return this.uci.analyze(fen, settings, onInfo);
  }

  stop(): void {
    this.stopped = true;
    this.uci.stop();
  }
}

let engine: NativeEngine;
let reviews: BrowserReviewService;
const sessions = new HttpSessionService();
const players = new HttpPlayersService();
const puzzles = new HttpPuzzleService();
const http = new HttpReviewService();

let username = '';
let review: ReviewController | null = null;
let puzzle: PuzzleController | null = null;
let book: OpeningBook | null = null;

const row = (item: GameListItem) => {
  const r = gameRow(item, username, Date.now());
  return {
    id: r.id,
    opponent: r.opponent.name,
    opponentRating: r.opponent.rating,
    color: r.myColor,
    outcome: r.outcome,
    detail: `${r.when} · ${r.timeClass}`,
    accuracy: r.accuracy ? formatAccuracy(r.accuracy.me) : null,
    status: r.status,
  };
};

async function me() {
  const session = await sessions.session();
  const settings = session.profile ? await http.getSettings() : null;
  username = settings?.username ?? '';
  return {
    kind: session.profile?.kind ?? null,
    email: session.account?.email ?? null,
    username: username || null,
    guestData: session.guestData ? guestDataText(session.guestData) : null,
  };
}

/** Another person, or none: nothing on the screens belongs to them. */
function forget() {
  review?.close();
  review = puzzle = null;
}

const methods: Record<string, (...args: never[]) => unknown> = {
  me,
  guest: async () => {
    await sessions.continueAsGuest();
    return me();
  },
  signedIn: () => {
    forget();
    return me();
  },
  signOut: async () => {
    forget();
    await sessions.signOut();
  },
  importGuest: async () => {
    await sessions.importGuestData();
    puzzle = null;
    return me();
  },
  findPlayer: async (name: string) => {
    const p = await players.profile(name);
    return { username: p.username, name: p.name ?? null };
  },
  saveUsername: async (name: string) => {
    await http.saveSettings({ username: name });
    return me();
  },

  recentGames: async () => (await reviews.recentGames()).map(row),
  months: async () => (await reviews.months()).map((id) => ({ id, name: formatMonth(id) })),
  monthGames: async (month: string) => (await reviews.monthGames(month)).map(row),
  importPgn: (pgn: string) => reviews.importPgn(pgn),

  openReview: async (id: string) => {
    review?.close();
    const opened = new ReviewController(reviews, id, username, (state) => host.emit('review', JSON.stringify(state)));
    review = opened;
    book ??= createOpeningBook(await reviews.openingBook());
    if (review !== opened) return;
    opened.book = book;
    await opened.open();
  },
  closeReview: (id: string) => {
    if (review?.id !== id) return; // another game is open already
    review.close();
    review = null;
  },
  go: (ply: number) => review?.go(ply),
  step: (delta: 1 | -1) => review?.step(delta),
  keyMove: (direction: 1 | -1) => review?.keyMove(direction),
  playInReview: (uci: string) => review?.play(uci),

  openPuzzles: () => {
    puzzle ??= new PuzzleController(puzzles, (state) => host.emit('puzzle', JSON.stringify(state)));
    return puzzle.open();
  },
  nextPuzzle: (theme?: string) => puzzle?.next(theme),
  retryPuzzle: () => puzzle?.retry(),
  playInPuzzle: (uci: string) => puzzle?.play(uci),
  hint: () => puzzle?.showHint(),
  solution: () => puzzle?.showSolution(),
};

Object.assign(globalThis, {
  /** Called once, before anything else. */
  start(threads: number, hashMb: number) {
    engine = new NativeEngine({ Threads: threads, Hash: hashMb });
    reviews = new BrowserReviewService(http, engine, storage);
  },
  engineSaid: (line: string) => engine.uci.receive(line),
  engineFailed: (message: string) => engine.uci.fail(new Error(message)),
  /** Runs a method; `done` gets its result as JSON, or null and what went wrong. */
  call(name: string, args: string, done: (json: string | null, error: string | null) => void) {
    (async () => methods[name]!(...(JSON.parse(args) as never[])))().then(
      (value) => done(JSON.stringify(value ?? null), null),
      (err: unknown) => done(null, err instanceof Error ? err.message : String(err)),
    );
  },
});
