# Implementation & Test Plan

Companion to `scope.md`. Phase 1 is planned in detail; later phases are outlined and get detailed when we reach them.

## 0. Setup

- Not installed yet: `bun`, `stockfish`. Run `brew install oven-sh/bun/bun stockfish`.
- `git init`, Bun workspace with `packages/core`, `packages/server`, `packages/web`, plus a root `tsconfig.base.json`.
- Deps: `chessops` (core), `chessground` + `react` + `vite` (web). Nothing else until a phase needs it.
- Scripts: `bun test` (unit, fast, no Stockfish), `bun test:engine` (needs Stockfish), `bun typecheck`.

### Enforcing the iOS rules

| Rule | How it's enforced |
|---|---|
| `core` has no Bun/Node APIs or I/O | `core/tsconfig.json` sets `"types": []` and `"lib": ["ES2022"]`, so `Bun`, `process`, `fs` and the DOM fail typecheck. There's also a test that scans `core/src` for imports of `bun:*`, `node:*`, `fs` and `path`. |
| Engine, storage and game source sit behind interfaces | The interfaces live in `core/src/ports.ts`. The server implements them; the web side gets client implementations. |
| UI only talks to interfaces | `web` may import `core` but never `server`, checked by the same import-scanning test. |

## 1. Analysis core (PGN in, labeled moves out, as a CLI)

**Status (2026-12-22): built.** 98 unit tests plus 8 Stockfish tests pass, and the CLI works on real games. Not done yet: the calibration report (1.7, golden corpus), which is waiting on hand-transcribed chess.com labels.

Found while testing:
- Castling is stored as standard UCI (`e1g1`). chessops writes king-takes-rook (`e1h1`) internally, so `standardUci`/`parseLegalUci` in `pgn.ts` convert in both directions.
- In Morphy's Opera Game, 16. Qb8+ (queen sac into mate) is labeled Best, not Brilliant, because the position is already "completely winning" (`alreadyWinning` 0.97). Chess.com may call it Brilliant. Revisit during calibration.

### 1.1 Ports (`core/src/ports.ts`)

```ts
type Score = { cp: number } | { mate: number };          // always from White's POV once normalized
interface PvLine { moves: string[] /* UCI */; score: Score; depth: number }
interface PositionEval { fen: string; lines: PvLine[] }  // lines[0] = best, up to multiPv
interface EngineSettings { nodes: number; multiPv: number } // nodes, not time, so runs are reproducible
interface Engine {
  analyze(fen: string, s: EngineSettings, onInfo?: (e: PositionEval) => void): Promise<PositionEval>;
  stop(): void;
}
interface AnalysisCache { get(key: string): Promise<GameAnalysis | null>; put(key: string, a: GameAnalysis): Promise<void> }

// Personal data. v1: local server + SQLite (survives clearing browser data). Later: the same API, synced to a hosted account.
interface Rec { id: string /* client UUID */; createdAt: number; updatedAt: number; deletedAt?: number }
interface UserStore {
  getSettings(): Promise<Settings>; putSettings(s: Settings): Promise<void>;
  appendAttempt(a: PuzzleAttempt & Rec): Promise<void>; listAttempts(since?: number): Promise<(PuzzleAttempt & Rec)[]>;
  putSaved(x: SavedItem & Rec): Promise<void>; listSaved(): Promise<(SavedItem & Rec)[]>;
  putRushRun(r: RushRun & Rec): Promise<void>; listRushRuns(): Promise<(RushRun & Rec)[]>;
}
```

The sync-ready rules: client UUIDs, never hard-delete (`deletedAt` tombstones), attempts append-only, and puzzle rating recomputed from the attempt log. Merging two devices is then a union of attempts plus last-write-wins on saved items.

Cache key = hash(normalized move list + start FEN) + engine id/version + settings.

### 1.2 Core modules

| Module | Responsibility |
|---|---|
| `pgn.ts` | Parse PGN with chessops into `{ headers, startFen, moves: {san, uci, fenBefore, fenAfter}[] }`. Handles setup FEN, variations stripped, comments ignored. |
| `winprob.ts` | `expectedPoints(score, pov)`: Lichess formula for cp, mate for the mover = 1, mated = 0. Normalizes UCI side-to-move scores to White POV. |
| `labels.ts` | `labelMoves(parsed, evals, book, config) → LabeledMove[]`. Pure function. All thresholds sit in a `LabelConfig` object so they can be tuned. |
| `material.ts` | Material count and static exchange evaluation (SEE) on chessops boards. Used by Brilliant. |
| `accuracy.ts` | Per-move and per-game accuracy. |
| `book.ts` | `isBook(fen)` against a set of EPDs (FEN without move counters). |
| `analyze.ts` | Orchestrator: positions → `Engine.analyze` (checking the cache first) → `labelMoves` → `GameAnalysis`. Runs in core because it only touches ports. |

### 1.3 Label rules (precise starting definitions)

For a move by player P from position X to Y:
- `epBest` = EP for P of `eval(X).lines[0]`
- `epPlayed` = EP for P of `eval(Y).lines[0]`
- `loss = max(0, epBest − epPlayed)`. It's clamped because search noise can make the played move score above "best".

Order of evaluation (first match wins):

1. **Book**: `Y` is in the opening set, and every earlier move was Book too, so we never return to book after leaving it.
2. **Brilliant**: `loss ≤ 0.02`, and SEE shows P has left material en prise worth at least a minor piece net (a pawn doesn't count), and `epPlayed ≥ 0.5`, and `epBest < 0.97` (not already completely winning). Promotions and recaptures are excluded.
3. **Great**: the played move equals `lines[0]`, `lines[1]` exists, `epBest − ep(lines[1]) ≥ 0.15`, and `epBest < 0.97`.
4. **Best**: the played move equals `lines[0]`, or `loss == 0` (equal-eval alternatives).
5. **Miss**: the opponent's previous move had `loss ≥ 0.10`, and this move has `loss ≥ 0.10` and gives back at least half of what the opponent's mistake handed over.
6. **Excellent / Good / Inaccuracy / Mistake / Blunder**: half-open bands `(0, .02]`, `(.02, .05]`, `(.05, .10]`, `(.10, .20]`, `> .20`.

Forced move (only one legal move): label it Best and leave it out of accuracy.

### 1.4 Accuracy

The scope doesn't specify a formula. Chess.com's CAPS is proprietary, so start with Lichess's published one:
- Per move: `acc = 103.1668 · exp(−0.04354 · (win%Before − win%After)) − 3.1669`, clamped to `[0, 100]`.
- Per game: the mean of a volatility-weighted mean and a harmonic mean of per-move accuracies.

**Calibrated (2026-12-23).** `bun run calibrate-accuracy [--analyze N]` grid-searches k, a per-move bonus, the aggregation (lichess / weighted / mean) and whether book moves count. It tunes on half the games and checks on the other half. On 34 games (68 player results) with chess.com accuracy, the winner is `k = 0.04`, bonus 0, volatility-weighted mean only, book moves counted: mean absolute error vs chess.com 5.9, against 8.1 for the Lichess settings, and bias +0.7 against −4.5. The held-out half alone doesn't separate them (6.6 vs 6.1), so re-run as more games come in. This is now `DEFAULT_ACCURACY` (`CALIBRATED_ACCURACY`). `LICHESS_ACCURACY` is kept for reference and tests. Forced moves still don't count.

### 1.5 Server pieces for Phase 1

- `server/engine/stockfish.ts`: spawns `stockfish` and speaks UCI (`uci`, `isready`, `setoption MultiPV/Threads/Hash` (Threads = cores − 1 for the app, 1 for reproducible tests), `position fen`, `go nodes N`). Parses `info ... multipv k score cp|mate ... pv ...` and resolves on `bestmove`. Uses one long-lived process with a serial job queue.
- `server/cache/sqlite.ts`: `AnalysisCache` on `bun:sqlite`.
- `server/cli/analyze.ts`: `bun analyze <file.pgn> [--nodes 4e6] [--multipv 3] [--json]`. Prints a table (ply, SAN, label, eval, best move) and both accuracies.
- Opening data: the Lichess `chess-openings` TSVs (CC0), converted at build time to `server/data/openings.json`: every position along each line is book, and each line's final position carries its ECO code and name.

### 1.6 Engine budget (benchmarked 2026-12-22)

Stockfish 19 on this machine (10 cores), MultiPV 3, hash cleared before each position:

| Threads | Nodes | Time per position | Depth | 40-move game |
|---|---|---|---|---|
| 9 | 1M | 0.29 s | 13–15 | ~23 s |
| 9 | 2M | 0.58 s | 14–17 | ~46 s |
| **9** | **4M** | **1.2 s** | **15–22** | **~95 s** |
| 9 | 8M | 2.3 s | 18–25 | ~3 min |
| 1 | 1M | 2.7 s | 16–21 | ~3.6 min |

- **Default: 9 threads, 4M nodes.** Pre-analysis hides the wait, and a real game should be faster than these numbers because consecutive positions share the hash table.
- **"Quick" setting: 1M nodes** for when you want a game right away. Because the cache is keyed by engine settings, a game can be re-run at a deeper setting later.
- **Reproducibility:** multithreaded search isn't deterministic, which is fine since each game is analyzed once and cached. Engine tests and calibration runs use 1 thread.

### 1.7 Phase 1 tests

**Unit tests (core, no Stockfish, run on every `bun test`)**
- `winprob`: values at 0, ±100, ±300 and ±1000 cp; symmetry (`ep(x) + ep(−x) = 1`); mate gives 1 or 0; POV flipping for Black.
- `labels`, table-driven with a `FakeEngine`/canned `PositionEval`s:
  - each band, with values on both sides of every threshold (0.02, 0.0200001, 0.05, ...)
  - negative loss clamps to Best/Excellent
  - Book stops after the first non-book move
  - Great fires when the gap is 0.15 and not at 0.14, and not when the position is already winning
  - Miss fires only after an opponent mistake
  - forced move
  - a mate-in-N position where the played move keeps the mate but slower should not be a Blunder
- `material`/SEE: hand-picked FENs (a hanging queen, a defended piece, an x-ray, a pawn sac that shouldn't count).
- Brilliant: 3–5 famous sacrifice positions with canned evals, plus negative cases (an unsound sac, a trade that only looks like a sac).
- `pgn`: standard game, game with a setup FEN, comments/NAGs/variations, malformed PGN gives a clean error.
- `accuracy`: a perfect game scores ~100, and known per-move values match.
- `analyze`: with a `FakeEngine` and an in-memory cache, the second run makes zero engine calls, and changing settings causes a re-analysis.
- Architecture test: the import scan from section 0.

**Engine tests (`bun test:engine`, skipped if `stockfish` isn't on PATH)**
- Finds mate in 1 (`score mate 1`). MultiPV 3 returns 3 distinct lines. Scores from Black-to-move positions normalize correctly. `stop()` mid-search resolves. Two back-to-back jobs don't mix output.
- A full short game through the CLI produces the expected JSON shape.

**Golden corpus (a report, not pass/fail at first)**
- `fixtures/reviewed/*.json`: a PGN plus chess.com's label per move. **Chess.com has no API for review labels, so these have to be transcribed by hand from the Game Review screen.** Plan on 10–20 games across rating levels.
- `bun run calibrate` prints a confusion matrix of our labels against chess.com's, an exact-match rate per label, and a "within one band" rate. Thresholds in `LabelConfig` get tuned against this.
- Once tuned, lock in a floor (for example ≥75% exact match for Best through Blunder) as a regression test.

## 2. Games to review, end to end

**Status (2026-12-22): built.** 154 tests pass. It works against a real account: 30 games listed, the newest 5 pre-analyzed from server start, and the review screen streams results.

As built:
- Analysis keeps moving between games one position at a time rather than calling `Engine.stop()`, so a newly opened game takes over within one position's search (~1 s). Live eval in step 3 will need `stop()` to take over faster.
- Pre-analysis covers only the newest N games (default 5). Older games are analyzed when opened.
- chess.com includes its own accuracy for games reviewed there (`sourceAccuracy`). The home list and review screen show it next to ours.
- When chess.com is unreachable, cached data is used, so the home screen still works offline.

Calibration notes from the first real game (vs kellylynnbrennan, 2026-12-17):
- Accuracy: ours 75.8 vs chess.com 77.3 for the side with no huge blunders, but 43.2 vs 65.8 for the side with a 0.76 blunder. Lichess's harmonic mean punishes single blunders far more than CAPS does.
- 12. Qxh5 (taking a knight that was just blundered) was labeled Great. Chess.com likely says Best. Consider excluding "captures a piece the opponent just hung" from Great.


Goal: open the app, see your recent games, click one, and watch the review fill in. Pre-analysis usually makes it instant.

- **Game source:** `GameSource` port with a `ChessComSource` implementation: `/pub/player/{u}/games/archives`, then `/pub/player/{u}/games/{YYYY}/{MM}`. Sends a generic User-Agent, handles 404s and 429s, caches finished months forever and the current month for a few minutes.
- **Default user:** first run asks for a chess.com username and stores it in the SQLite `settings` table.
- **Home screen:** fetches the current month (plus the previous one if it's early in the month) and lists games newest first: opponent, ratings, time control, result, and accuracies once analyzed. A status shows "analyzing 2 of 5".
- **Server:** `Bun.serve` on `127.0.0.1` only. REST for games and analyses, and a WebSocket that pushes progress (per-move results, queue status).
- **Basic review screen:** chessground board, a move list with labels, both accuracies, arrow keys to step through moves. Results stream in move by move.
- **Web:** `RemoteAnalysisService`, `RemoteGameSource` and `HttpUserStore` implement the core ports over HTTP/WS.

**Engine scheduler (`core/src/scheduler.ts`, pure, takes an `Engine` and a clock)**

One Stockfish process, one job at a time, three priorities:
1. Live eval of the position on screen (phase 3)
2. The game you have open
3. Pre-analysis of your newest games

Rules:
- A higher-priority job preempts a lower one. The lower job resumes from where it stopped.
- Per-position evals are cached (key: FEN + engine settings), so preemption never redoes work. A finished game also gets a game-level cache entry with labels and accuracies.
- Opening a game that is queued or half pre-analyzed promotes it to priority 2 and keeps its progress.
- Pre-analysis runs when the home screen loads and when the server starts. It covers the newest N unanalyzed games (setting, default 5), newest first. Cached games are skipped and duplicates are dropped.
- An optional setting re-checks for new games every N minutes while the app is running.

**Tests**
- Scheduler, with a fake engine and fake clock:
  - priority order
  - preempt and resume with no position analyzed twice
  - promotion keeps progress
  - cached games skipped, queue capped at N, duplicate enqueues ignored
  - errors in one job don't stall the queue
- Chess.com client: recorded JSON fixtures (no network), unknown user, empty month, month boundary, 429 retry. One opt-in live smoke test.
- API: in-process `Bun.serve` on a random port, an in-memory SQLite DB and a fake engine. List games, open one, receive streamed progress over the WebSocket, then reopen it and get it from the cache.
- View-model functions (move list grouping, game list rows) get `bun test`. One optional Playwright smoke test: open the app, click a game, see labels.

## 3. Review polish

**Status (2026-12-22): built.** 207 tests plus 10 Stockfish tests pass. Months, month games, PGN import and live eval were checked against the real account and engine.

As built:
- **Live eval** is priority 1 in the scheduler. It stops a running game search immediately (`Engine.stop()`), throws the shallow result away (never cached), and redoes that position later. Budget: 30M nodes and 3 lines (`LIVE_SETTINGS`), about depth 26 in 9 s on this machine. A new position replaces the previous search. Over the WebSocket, partial updates are throttled to about 10 per second.
- `StockfishEngine.stop()` also works during a job's setup, before `go` is sent: the stop is held and sent right after `go`.
- **Exploration:** move a piece on the review board to branch off. Playing the game's own next move just steps forward. ← → step within the branch, and stepping back past its start, or pressing Esc, returns to the game. Clicking an engine line plays its first move. Promotions are auto-queen for now.
- **Arrows:** green = the better move, on moves labeled Excellent or worse. Blue = the engine's best move while exploring.
- **Eval bar, graph and engine lines** use the stored game evaluations, or live eval while exploring. Progress events now carry each new position's evaluation, so the bar and graph fill in during analysis.
- **Games list:** Recent or any month, filtered by time class, color and result (`filterGames` in core). PGN paste or upload; imported game ids come from the moves, so importing twice gives the same game.

Not done: a shared `Engine` contract suite reusable for a future WASM engine. The native engine tests cover the same ground for now.

## 4. Puzzles

**Status (2026-12-23): built.** 251 tests pass (plus 10 Stockfish tests), including every fixture puzzle (30 real Lichess puzzles) solved through the core puzzle logic.

As built:
- **Import:** `bun run import-puzzles` downloads `lichess_db_puzzle.csv.zst` if needed, streams it through `zstd -dc`, and builds `.data/puzzles.db`. It's a separate file from the main database, built in a temp file and swapped in. Puzzles with negative popularity are skipped.
- **Picking:** each puzzle has a rating bucket (50 points) and a random number, indexed together. A pick reads forward from a random point in a random bucket within ±50, widening up to ±3500. That's fast without `ORDER BY random()`. Themes are bit flags in two 52-bit columns, filtered in SQL.
- **Rules (core `puzzle.ts`):** the setup move is played automatically. Any checkmate is accepted on a mating move. Both castling notations match. "Show solution" replays from before the mistake.
- **Rating:** Glicko-2 (`glicko2.ts`, tested against Glickman's worked example), τ = 0.75, RD between 45 and 350, starting at 1500. Each normal-mode attempt is its own rating period, and the rating is always recomputed from the attempt log, in time order, so merging logs from two devices is safe. Rush attempts are logged but unrated.
- **Normal mode** never repeats a puzzle. There's an optional theme filter, which hides length and evaluation tags.
- **Rush (core `rush.ts`):** a pure state machine with the clock passed in. 3 min, 5 min or survival; three strikes ends a run. Difficulty is 600 + 60 per puzzle up to 1200, then +40 up to 1800, then +25, capped at 3000. The next puzzle is prefetched. Best score per mode and recent runs are stored, and missed puzzles can be reviewed unrated at `/puzzles/review/:id`.
- **Storage:** attempts and rush runs go in the main database with client-generated UUIDs (`INSERT OR IGNORE`, so retries never double count).

Not done: hints, and a "retry this puzzle" button.

## 5. Saved lines and positions

**Status (2026-12-23): built.** 280 tests pass (plus 10 Stockfish tests).

As built:
- **Model (core `saved.ts`):** `SavedItem` has a client UUID, `createdAt`, `updatedAt`, and `deletedAt` set instead of deleting. It also has a kind (position or line), start FEN, moves in standard UCI, name, note, and an optional source game and ply. `normalizeSaved` replays the moves to validate them. `mergeRecords` is last-write-wins: ties go to a deletion, then to a fixed ordering, so every device resolves the same way. It's idempotent and tested, ready for sync.
- **Server:** stored in the `saved_item` table, deleted items included (sync needs them). `PUT /api/saved/:id` creates or updates with the client's id, so retries are safe. Saving over a deleted id brings it back.
- **Review screen:** "☆ Save position" saves the position on the board, and "Save line" while exploring saves the whole branch from where it started. Both record the game and ply as the source.
- **Saved tab:** cards with a mini board of the final position, the line, the note, a link back to the game at that move (`/game/:id?ply=N`), search and delete.
- **Study page (`/saved/:id`):** step through the line, keep playing moves with live eval and the engine's best-move arrow, then "Save changes", "Save as new" or "Revert". Press F to flip the board.

## 6. Explore and opening names (post-v1)

**Status (2026-12-23): built.** 291 tests pass (plus 10 Stockfish tests).

- **Explore tab (`/explore`):** a free board from the starting position. "Set up position" takes a FEN, and `/explore?fen=` works too. It has the flip button (or F), live eval with the best-move arrow, the top 3 lines, and stepping through moves. "Save line" or "Save position" creates a saved item and opens it in Study. Explore and Study are the same screen (`Workbench` in `pages/Study.tsx`).
- **Openings (core `openings.ts`):** `openings.json` holds 3,865 named positions plus 4,117 more book-only positions, from the Lichess chess-openings data. A game's or line's opening is the most specific named position it reached, matched by position, so transpositions count. It's shown in the review screen's top bar (following the move you're on, explored moves included), in the games list, and in Explore and Study. The web app fetches the book once (730 KB) and does the lookups itself, so it works offline and on a future iOS app. Opening stats can build on `GameListItem.opening`.

## Open questions

1. **Golden corpus:** are you willing to hand-transcribe chess.com labels for ~10–20 games? Without that, the first "Done when" criterion can't be measured.
2. ~~**Accuracy formula:** is Lichess's formula acceptable as a stand-in for CAPS?~~ Resolved: calibrated against chess.com (§1.4).
