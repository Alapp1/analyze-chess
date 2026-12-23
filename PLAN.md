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

### 1.6b Quick pass and easy positions (measured 2026-12-23)

A 70-move game took 77 s at a uniform 4M nodes. Two changes:

- **Quick pass for the game on screen:** an opened game is first analyzed at 250k nodes (`QUICK_SETTINGS`, about 0.1 s per position). When every position has a result, the review shows in full, with labels, accuracy and the graph, marked provisional ("Quick review shown · refining n/N"). The full analysis then refines it position by position, and the labels update as it goes. Background pre-analysis skips the quick pass. A background game opened halfway gets a quick pass only for the positions the full analysis hasn't reached. Quick results are never cached as a game result.
- **Easy positions in the full analysis** (`EngineSettings.easy`, `easyRulesFor(nodes)`, `analysisBudget`, `EarlyStop`):
  - Book positions (before a book move) and positions with a single legal move get a quarter of the budget.
  - Any other search stops at half its budget if its best move and score (±15 cp) have held since a quarter of it.
  - The rules are part of the cache key. Older uniform results (game and position) are still read, since they're at least as good.
- **How it was checked** (8 of your games, 522 positions; scripts kept out of the repo):
  - Each position was searched twice at a uniform 4M, recording snapshots at 250k, 500k, 1M and 2M along the first run.
  - Candidate rules were replayed against the snapshots and compared with the independent second run.
  - Two identical 4M runs already disagree on 19% of labels (mostly neighbouring bands like Best/Excellent, and Great), and their accuracy differs by 0.82 points on average (max 1.9).

  | Variant | Cost vs 4M | Labels same as the other 4M run | Accuracy Δ mean / max |
  |---|---|---|---|
  | 4M again (noise floor) | 100% | 81.0% | 0.82 / 1.94 |
  | Quick pass, 250k | 6% | 77.0% | 1.06 / 2.59 |
  | Easy rules (chosen) | 58% | 80.8% | 0.86 / 1.69 |
  | Easy rules stopping at 1M (rejected) | 40% | 80.3% | 0.80 / 2.78 |

  Against its own uninterrupted search, the chosen rule changed 11% of labels and moved accuracy by 0.37 on average (max 1.1), which is less than half the run-to-run noise. The 1M variant's changes were as large as a full rerun's, so it was rejected. Stopping on a decisive eval alone (|eval| ≥ 4–8) saved little (8–26%).
- **Real-engine check** (the actual scheduler and Stockfish, on 2 games not in the experiment):

  | Game | Quick review shown | Full pass, incl. quick | Uniform 4M | Labels same | Accuracy, new vs uniform |
  |---|---|---|---|---|---|
  | 64 plies | 4.0 s | 53.8 s | 70.8 s | 43/53 | 82.0/82.6 vs 80.4/81.1 |
  | 70 plies | 4.4 s | 60.4 s | 77.6 s | 53/59 | 86.3/94.0 vs 86.7/95.1 |

  The full pass saves about 22%, less than the replay's 42%. Stockfish reports progress only now and then (at the end of each depth), so a search stops at the first report after the half-budget mark, often well past it.
- **Restart mode (default since 2026-12-23):** each ordinary position first gets a search of exactly half the budget (2M). If its best move and score held from the 1M mark, that result is kept. Otherwise it's searched again with the full 4M, reusing the hash table. Measured on 4 more games (251 plies), each run with a fresh engine:

  | | Time vs uniform 4M | Labels same as uniform | Accuracy Δ mean / max | Eval Δ median / 90th pct / max (|eval| ≤ 3) |
  |---|---|---|---|---|
  | Watch (stop at the first report past 2M) | 75% | 81.1% | 1.09 / 2.94 | 8 / 29 / 76 cp |
  | **Restart** | **68%** | 79.3% | 0.93 / 1.82 | 7 / 24 / 98 cp |

  - Restart is about 9% faster than watch with the same quality, so it's the default.
  - Per game it ranged from 60% to 76% of uniform, and one game came out slower than watch.
  - The gain is smaller than hoped because the roughly 22% of positions that don't settle pay for 2M plus a second full search. The warm hash table saves only part of that.
  - These comparisons are against a separate uniform run, so they include the normal run-to-run noise. Book positions are included here, unlike the eval figures above, so the numbers are a bit higher.
  - Earlier measurements of the stop rule alone, against its own uninterrupted search: eval median 2 cp, 90% within 10 cp, max 40 cp.
- The CLI (`bun analyze`) and `calibrate-accuracy` still use a uniform budget.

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

## 6b. Polish (2026-12-23)

- **Home screen:** `/` is an overview (latest games, puzzle rating and Rush bests, following, saved, Explore). The games list moved to `/games`. The app name in the top bar links home from every page, and Review has a home button.
- **Knight arrows:** chessground only draws straight arrows, so knight moves are drawn as an L (two-square leg, then one-square leg) in an SVG overlay with chessground's brush colors.
- **Icon buttons:** Refresh and Settings are icons. Selects use our own vertically centered chevron.
- **Puzzle rating:** new players start at RD 150, not Glicko's usual 350. At 350, the first puzzles moved the rating by 100–200 points (your first miss: 1500 to 1300). At 150, early moves are about ±30–60, settling to about ±20. The profile also counts Rush puzzles, which are never rated, and the record reads "2 of 3 rated solved (67%) · Rush: 31 of 34".
- **Rush:** the "Three strikes and you're out" line under each mode is gone.
- **Explore:** moves are in a numbered table like the review's (`lineRows`). An Openings section (open on an empty board) loads well-known openings from core `POPULAR_OPENINGS`, 26 lines in 4 groups. A test checks that every line is legal and that the opening book gives it the expected name.
- **Opening theory (full lines):** `build-book` now also writes `data/theory.json` (~620 KB). It holds all 3,865 named lines from the Lichess dataset with full SAN moves (the longest is 36 plies, the Marshall Attack, Spassky Variation), plus 8,192 theory moves. Each theory move is a from-position/to-position pair indexed into `openings.json`, with a count of how many named lines use it.
  - A move is labeled with the name of the position it lands on. If that position has no name, it gets the most general name of a line passing through it (fewest name parts, then shortest line).
  - Core `theory.ts` provides `createOpeningTheory` (the next theory moves for any position, looked up by position so transpositions count), `buildOpeningTree` (149 families, then variations, then sub-variations) and `searchOpeningLines` (see the chess.com-style names entry below).
  - In Explore and Study, a **Theory** card lists the named continuations from the board position, so you can click your way down a variation until the theory ends.
  - The Openings section is now a browser: search, the Popular list, and the full tree. Lines load at move 0.
  - The web app fetches the data once (`/api/openings/theory`) and does lookups itself.
- **Masters explorer (deep main lines):** the named-opening data stops where each name becomes fixed (the Italian is 3 moves), so deep main lines come from games.
  - `server/src/explorer.ts` queries the Lichess explorer's Masters database (no login; the lichess-games database now needs one). It sends one request at a time, pauses for 60 s after a 429 as Lichess asks, caches each position for 30 days in `http_cache`, and falls back to stale data when offline. Castling (e1h1) is converted to standard UCI.
  - Core `explorer.ts` defines `mainLine`, which follows the most-played move until it has fewer than 300 master games, capped at 60 plies. With lower cutoffs it ran into single games; at 300 the lines end near where books do (Najdorf about move 16, Italian about move 13).
  - Explore and Study show a Masters card: each move's share, game count, and a white/draw/black bar. Its **Main line** button replaces what follows the current move with the main line, leaving the board where it is so → steps through it.
- **Openings page (`/openings`, its own tab):** the opening browser on the left, the board in the middle, and moves, Masters (with Main line) and Theory on the right. Explore now has just the engine, moves and Masters, and the empty "move a piece" box is gone. All three screens share `Workbench` with a `mode`.
- **chess.com-style names and better search (2026-12-23):**
  - chess.com doesn't publish its opening database. Its deeper names are a named variation plus the moves after it ("Caro-Kann Defense: Exchange Variation, 3...cxd5 4.Nf3"), and every chess.com game PGN carries that name in its `ECOUrl` header.
  - Core `chesscom-openings.ts` reads those URLs back into names. Slugs lose apostrophes, accents and hyphens, so those are restored from the Lichess names ("Mieses-Kotrč", "Queen's", "Réti", "Alekhine's"). It also gives the ply the name describes when its moves match the game.
  - Game lists and the review use chess.com's name for chess.com games (`GameListItem.opening`, `GameView.opening`). The review switches to it once the board reaches that ply.
  - Everywhere else, `deepOpeningAt` gives a name in the same style: the latest Lichess name plus the book moves after it ("Sicilian Defense: Open, 3...cxd4").
  - ECO codes such as "B50" (Encyclopaedia of Chess Openings classification numbers) are no longer shown. They're in tooltips and still searchable.
  - `searchOpeningLines`:
    - Each word must start a word of the name. Hyphens, accents, apostrophes and "defence" are ignored.
    - Short names and nicknames are expanded (QGD, QGA, KID, KIA, QID, NID, BDG, Spanish, Petroff).
    - Small typos are forgiven when nothing matches exactly.
    - Move queries ("1.e4 c5 2.Nf3") find lines starting with those moves.
    - Results show one row per name and are ranked: phrase within a name part, then a part that starts with the word, then fewer words, then shorter lines.
- **Tables:** a "You played" column shows ♔ White / ♚ Black instead of the old opponent-colored dot. Results read Win / Loss / Draw. The home, feed and opponents tables got header rows.
- **Home (revised):** just two full-width boxes, Latest games and Following, sharing one column layout (fixed widths), with text flush to the box headings. The Puzzles and Explore boxes are gone (both are in the top bar). Each chess.com rating in the header links to `/games?tc=<time class>`, which opens the list already filtered. On player pages, clicking a rating filters their games below, and clicking it again clears the filter.
- **Default avatars:** a missing or broken picture shows the player's initial on a color derived from their name (`Avatar`).
- **Import PGN** is an icon button (arrow into a tray).
- **Eval bar:** shows a short label (`evalBarText`: "0.3", "12", "M4") so it fits the 22px bar. The full eval is on hover.
- **Home:** the header shows your avatar and chess.com ratings, which link to your player page. The puzzle box shows only the rating, plus Solve and Rush links. The Saved box is gone.

## 7. Accounts, players and following (planning, 2026-12-23)

**Accounts are our own, separate from chess.com.** Chess.com has no public sign-in for other apps, and an account here holds things chess.com doesn't have: puzzle rating, saved lines, followed players and settings. The chess.com username is a profile field. It's checked to exist but not proven to be yours.

**Where things live.** Analysis stays on your machine (native Stockfish, local cache). A small hosted **sync service** (`packages/sync`, Bun) holds accounts and personal records. The local server keeps working offline and syncs in the background when signed in. Analyses, the puzzle database and the opening book never sync, since they can be regenerated.

**First visit:** Welcome → "Create account" / "Sign in" / "Continue without an account" → "Your chess.com username" (checked against the public API, shows avatar and ratings to confirm) → Games. Signing in later uploads and merges the guest data: attempts are unioned (rating recomputed), and saved items and following are last-write-wins. That's what the sync-ready records were built for.

**Players and following:**
- **Record:** `FollowedPlayer { id (UUID), username (lowercase key), addedAt, updatedAt, deletedAt }`, sync-ready like saved items. Following someone twice brings back the same record.
- **Players tab (`/players`):**
  - A search box, since you type an exact username (the public API has no search). Suggestions come from people you follow, recent opponents and recent searches.
  - A **feed**: recent games by people you follow, newest first, with "new since your last visit" markers. Each row shows who, the opponent, the result, the time class and the opening.
  - **Following**: avatar, name, rapid/blitz/bullet ratings and their latest result.
  - **Recent opponents** from your games: games played, your score against them, and a Follow button.
- **Player page (`/player/:username`):** profile header (avatar, title, ratings, joined date, Follow button), their games by month using the Games table, and a **head to head** section with your games against them. A game opens in Review from that player's side.
- **Analysis:** others' games are analyzed when you open them. The feed's 5 newest games are also pre-analyzed (queued behind your own) so the home page can show accuracy. Until then it shows chess.com's accuracy when the game was reviewed there, else the status.
- **Fetching:** the profile, stats and latest month archive for each followed player, one request at a time (chess.com rate-limits parallel requests). Responses go through `HttpCache` (ETag), refreshed when the tab opens and at most every 5 minutes.

**Sync service:**
- Auth (decided 2026-12-23): **email + password, Google sign-in, two-factor (TOTP app plus backup codes) and passkeys**, plus Sign in with Apple when the iOS app ships (App Store rule 4.8). Built on Better Auth with our own database, not a hosted auth company.
- Records: `settings`, `puzzle_attempt`, `rush_run`, `saved_item`, `followed_player`, each with a client UUID, `updatedAt` and `deletedAt`.
- API: `POST /sync {since, changes}` returns the server changes since a cursor, and `mergeRecords` decides conflicts on both sides.

**Local storage:** the shared caches (analysis, HTTP, puzzles) stay in `app.db`. Personal data moves to one database per profile (`.data/profiles/<id>.db`, with a `guest` profile), so switching or signing out never mixes data.

**Step 1 status (2026-12-23): built.** 329 tests pass (plus 10 Stockfish tests). Checked against the real chess.com API: profiles, another player's games, recent opponents (118 from your last 100 games) and head to head.
- Core `players.ts`: `FollowedPlayer` (id `follow:<lowercase username>`), `opponentStats`, `mergeFeed`, `headToHeadGames`, `followRecord`/`unfollowRecord`, and the `PlayersService` and `PlayerSource` ports.
- Server: `ChessComSource.profile` (profile plus stats). The API lowercases usernames, so the spelling comes from the profile URL. Network requests now go through a one-at-a-time queue, and a queued duplicate is served from the cache. `LocalPlayersService` lives in `players-service.ts`, with the `followed_player` table. The feed's seen time is device-local (`settings` key `meta:feedSeenAt`). The games routes take `?user=`, and pre-analysis only runs for your own games.
- Web: a Players tab (search with suggestions and recent searches, feed with "new" markers, following, recent opponents) and a player page (`/player/:u`: profile, head to head with your record, their games by month). Their games open as `/game/:id?as=<user>`. `GameTable` is shared by Games, the player page and head to head.

**Step 2 status (2026-12-23): built.** 335 tests pass (plus 10 Stockfish tests).
- **Data layout:** `.data/app.db` holds the shared caches (analyses, chess.com responses, game summaries) and which profile is active (`app_meta`). Each profile's personal data (settings, puzzle attempts, rush runs, saved items, follows) is in `.data/profiles/<id>.db`. `AppStore` takes the profile database and the shared one, and `switchProfile` swaps the profile without rebuilding services.
- **Migration:** on startup, `migrateToProfiles` moves the old personal tables from `app.db` into `profiles/guest.db` and makes the guest profile active, so existing users skip the welcome screen. The old tables are renamed `legacy_*`, not dropped. It never overwrites an existing `guest.db`. It was checked on a copy of the real database.
- **Session:** core `session.ts` (`Profile`, `Session`, `SessionService`). The server's `ProfileManager` handles `GET /api/session` and `POST /api/session/guest`. With no profile chosen, personal data goes to a throwaway in-memory database.
- **Web:** the welcome screen has Create account and Sign in (disabled, marked coming soon) and Continue without an account. The username step looks the player up and asks "Is this you?" with their avatar and ratings. Changing the username in Settings asks the same question. Settings shows the profile.

**Step 3 status (2026-12-23): built (server side).** 376 tests pass (plus 10 Stockfish tests).
- `packages/sync`, run with `bun run sync` (dev: http://localhost:4400, database `.data/sync.db`). It uses Better Auth 1.7 with the passkey plugin, on bun:sqlite. Its tables are created and updated on every start (`migrateAuth`).
- **Email + password:** at least 10 characters, and the email must be verified before signing in. Password reset is by email link and signs out every session.
- **Two-factor:** TOTP with backup codes. Accounts without a password (Google or passkey only) can turn it on too.
- **Passkeys:** bound to the service's hostname.
- **Google:** enabled when `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` are set. Google sign-in joins an existing account only if that account's email was verified, which blocks pre-registering someone else's email.
- **Device tokens:** devices use bearer tokens, returned in the `set-auth-token` header.
- **Rate limiting:** per client address. `main.ts` sets `x-client-ip` from the connection, or from `Fly-Client-IP` on Fly, and overwrites any value a client sent.
- **Sync:** core `sync.ts` defines the protocol and the conflict rule (`incomingWins`, `mergeChanges`). The server's `SyncStore` keeps one table of envelopes per user with per-user sequence numbers, accepts up to 500 changes per request, stores at most 200,000 records per user, and pages its responses. If a cursor is past the end (for example after a server restore), the response comes back with a lower cursor, and the device should then re-send everything.
- **Tests:** two simulated devices converge after conflicting offline edits; deletions win when they're later; puzzle attempts from both devices are kept; a new device catches up in pages. The account flows are tested over HTTP: sign-up, verification, bearer tokens, reset, TOTP, backup codes used once, passkey options, the Google redirect and rate limits.
- **Not yet:** a real email provider (the dev mailer prints to the console), a Google OAuth client, and the sign-in pages.

**How devices will sign in (step 4).** Passkeys are bound to the service's domain, so sign-in happens on the hosted site's pages, never inside the local app at localhost. The local app opens `https://<service>/app-login?redirect_uri=http://127.0.0.1:<port>/auth/callback&code_challenge=…` in the browser. After sign-in there, the site redirects back with a one-time code, and the local server exchanges the code plus its PKCE verifier for a bearer token, which it stores in the profile database. iOS later does the same through `ASWebAuthenticationSession`. Only loopback redirect URIs (plus the iOS app's scheme later) are allowed.

**Step 4 status (2026-12-23): built.** 466 tests pass (plus 10 Stockfish tests). The full flow was also checked end to end with the real processes (sync service plus local app), using curl as the browser: sign up, email confirmation, approving the app, the callback, importing guest data, a record arriving on the server, and signing out.
- **Hosted account pages** (`packages/sync/web`, React, bundled by Bun from `index.html` and served at `/`, `/account`, `/app-login` and `/reset-password`):
  - Sign in and create account (email, Google when configured, passkey), the 2FA step (TOTP, or a backup code, plus "trust this browser"), forgot password and reset.
  - The connect-this-computer page.
  - Security settings: add or remove passkeys; 2FA setup with a QR code (`uqr`), the manual key, and backup codes shown once; change password, which signs out other sessions.
  - `GET /api/config` tells the pages whether Google is on.
- **Device handoff** (`sync/src/app-auth.ts`): `POST /api/app-auth/code` needs a cookie session and the same origin, and only accepts loopback `redirect_uri`s and an S256 challenge. Codes are stored hashed, last 2 minutes and work once (a wrong verifier burns the code). `POST /api/app-auth/token` creates a separate 90-day device session, so signing out of the browser leaves the app signed in.
- **Server fix:** when a pushed change loses to a newer stored copy, `/api/sync` now returns the winner, even if it's older than the device's cursor. Without this, the device kept its losing version.
- **Local app:**
  - `ProfileManager` keeps a profile list in `app.db`, with account profiles stored at `profiles/acct-<userId>.db` and their token and account info in their own meta.
  - `signIn(returnTo)` builds the hosted URL. The PKCE verifier and state are kept in memory for 10 minutes, and `returnTo` must be a loopback origin.
  - `GET /auth/callback` exchanges the code, switches to the account, waits for the first sync (up to 8 s, so the account's username is already there) and redirects to `/settings?account=connected`. Errors show an escaped HTML message.
  - `signOut` revokes the token and switches to guest; the account's cached data stays. A token revoked elsewhere shows as "signed out" and stops syncing.
  - `importGuestData` merges guest records with the same rule as sync and queues them. It's idempotent: the prompt only counts guest records not already in the account.
- **Change tracking:** every personal write notes the record in `sync_outbox`. Re-noting gives it a new seq, so an edit made during a sync isn't cleared. Incoming changes go through `applyIncoming`, which uses core `parseIncoming` validation and `incomingWins` and doesn't touch the outbox.
- **`SyncClient`:** syncs 2 s after a change, every 5 minutes, and on demand. It sends batches of 500 and keeps going until both sides are done. If the server's cursor goes backwards (a restore), it re-sends everything.
- **Settings → Account:** sign in, or the email with sync status, Sync now, "Security settings ↗" (the hosted page), Sign out, and "Bring it over" when the guest profile has data. The welcome screen's Create account and Sign in buttons now work.
- **Config:** the local app's `SYNC_URL` defaults to http://localhost:4400 (`bun run sync`).
- **Still needed before real users:** an email provider (the dev mailer prints to the console), the Google OAuth client (below), and hosting (step 5).

**Setting up Google sign-in:**
1. In the Google Cloud console, create a project.
2. Configure the OAuth consent screen: External. While in testing, add yourself as a test user.
3. Under Credentials, create an OAuth client ID of type Web application.
4. Add the authorized redirect URIs: `http://localhost:4400/api/auth/callback/google`, and later `https://<host>/api/auth/callback/google`.
5. Run the service with `GOOGLE_CLIENT_ID=… GOOGLE_CLIENT_SECRET=… bun run sync`.

**Build order:**
1. **Players** (no account needed): games by any username, the player page, search, following plus recent opponents. This is the API's `/api/players/:u/...` routes. Review takes the player's perspective from the game.
2. **Onboarding:** the welcome screen with "Continue without an account" working, the username step and profile databases.
3. **Sync service:** accounts, the sync endpoint, a test client, and merge tests including two devices with conflicting edits.
4. **Local ↔ sync:** the hosted sign-in pages (sign up, sign in, 2FA, passkeys, Google, reset, and security settings to add a passkey or 2FA), the app sign-in handoff above, background sync, merging guest data, and the account in Settings.
5. **Hosting:** deploy the sync service.

**Hosting (decided 2026-12-23): Fly.io.** One Bun server with SQLite on a volume, backed up by Litestream. It serves the website, auth, sync and puzzles.

**One server, two modes.** The same `packages/server` runs as:
- **Local** (your Mac): single user, native Stockfish, background pre-analysis. Its personal data is a local copy that syncs with the hosted server.
- **Hosted:** many users, no Stockfish. Personal routes are scoped to the signed-in account, and the hosted database *is* the website's data, so the website needs no sync of its own. Analysis runs in the browser (Stockfish WASM) while a review is open. The resulting game analyses can be stored per account, so a game reviewed on one device opens instantly on another.
- **iOS (later):** keeps its own copy for offline use and syncs like the local app.

## Open questions

1. **Golden corpus:** are you willing to hand-transcribe chess.com labels for ~10–20 games? Without that, the first "Done when" criterion can't be measured.
2. ~~**Accuracy formula:** is Lichess's formula acceptable as a stand-in for CAPS?~~ Resolved: calibrated against chess.com (§1.4).
