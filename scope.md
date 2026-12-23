# Scope

A personal, local chess app with two features: chess.com-style game analysis and endless puzzles.

## Decisions

- Local-first: runs on your machine as a local server plus a browser UI on `localhost`. Free, and as fast as native Stockfish allows.
- The point is zero friction: open the app and your recent chess.com games are already there. Click one and get a chess.com-style review. No downloading or uploading PGNs.
- No accounts in v1. Personal data is stored locally in SQLite, built so accounts and sync can be added later (see Architecture).
- A hosted website and an iOS app are possible later. The architecture keeps them cheap to add but doesn't build them now.
- TypeScript everywhere, on Bun.
- The architecture rules below apply from day one so a website, the iOS port and account sync stay cheap.

## Feature 1: Game analysis

**Finding games**
- Home screen: the default user's most recent games, newest first, one click to review.
- Look up any chess.com player by exact username (public API, no login).
- "Sign in" saves a default username locally. No password.
- Browse games by month. Filter by time control, color and result.
- Paste or upload a PGN as a fallback.

**Review screen**
- Board, eval bar, eval graph, labeled move list, best-move arrow.
- Top 3 engine lines for each position.
- Accuracy score for each player.
- Play your own moves from any position, with live eval.
- Finished analyses are cached in local SQLite, keyed by game and engine setting. Each game is analyzed once per engine setting.
- Pre-analysis: when the app opens, your newest games that haven't been analyzed are analyzed in the background, so the latest game is usually ready before you click it.

**Saved lines and positions**
- Save a position or a line you explored, with an optional name and note.
- Browse and reopen saved items.
- Stored locally in v1, synced once accounts exist.

**Move labels**

Evals are converted to expected points (0 to 1) for the player moving.
Loss = expected points after the best move, minus expected points after the move played.

| Label | Rule |
|---|---|
| Best | Engine's top move |
| Excellent | Loss up to 0.02 |
| Good | Loss 0.02 to 0.05 |
| Inaccuracy | Loss 0.05 to 0.10 |
| Mistake | Loss 0.10 to 0.20 |
| Blunder | Loss over 0.20 |
| Book | Position is in the opening dataset |
| Great | Best move, and the second-best move is much worse |
| Brilliant | Best or near-best move that is a sound piece sacrifice |
| Miss | Failed to punish the opponent's mistake |

Great, Brilliant and Miss are starting rules and need tuning against games chess.com has reviewed.

Starting formula for win probability (Lichess):

    win% = 50 + 50 * (2 / (1 + exp(-0.00368208 * centipawns)) - 1)

Chess.com also factors in player rating, so labels will be close but not identical.

## Feature 2: Puzzles

Source: the Lichess puzzle database (CC0, about 6.2M puzzles, CSV), imported into SQLite.

The FEN in each row is the position *before* the opponent's move. Play the first move, then the user solves from there. Accept any checkmate on a mating move, not only the listed one.

**Normal**
- Endless.
- Your puzzle rating changes after each attempt and sets the next puzzle's difficulty.
- Optional theme filter.

**Rush**
- 3 minute, 5 minute and survival modes.
- Starts easy and gets harder. Three strikes ends the run.
- High scores are saved. Missed puzzles can be reviewed afterward.

## Stack

| Piece | Choice |
|---|---|
| Language | TypeScript |
| Runtime, server, tests | Bun (Bun.serve, WebSockets, bun test) |
| Database | SQLite (bun:sqlite) |
| Frontend | React + Vite |
| Board | chessground |
| Chess rules, FEN, SAN, PGN | chessops |
| Engine | Native Stockfish over UCI. A browser (WASM) engine can be added behind the same interface if it's ever hosted. |

chessground, chessops and Stockfish are GPL, so the project is licensed GPL-3.0-or-later (`LICENSE`), with third-party credits and the Chess.com non-affiliation notice in `CREDITS.md`. Hosting it publicly counts as distribution: link to the public source. The App Store is a GPL grey area. Shipping the full source under the GPL with Stockfish credited keeps the risk low. Public names must not use Chess.com trademarks (including "Puzzle Rush"), and all visual assets must be original or openly licensed.

## Architecture

    packages/
      core/     labels, accuracy, puzzle rating, rush logic, interfaces
      server/   native Stockfish, SQLite (analyses, puzzles, user data), chess.com client, API, CLI
      web/      React UI

Rules that keep an iOS port possible:

1. `core` is pure TypeScript: no Bun or Node APIs, no I/O.
2. The engine, storage and game source each sit behind an interface.
3. The UI only talks to those interfaces, never directly to the server.
4. Personal data (puzzle progress, saved lines, settings) sits behind a `UserStore` interface. Every record gets a client-generated ID and timestamps. Puzzle attempts are an append-only log, and the rating is derived from it. That way, a later account login can upload and merge local data instead of migrating it.

## Build order

1. **Analysis core:** PGN in, labeled moves out, as a CLI.
2. **Games to review, end to end:** default user, recent-games home screen, background pre-analysis, and a basic review screen (board, labeled move list, accuracies) that streams in. Usable on real games from here on.
3. **Review polish:** eval bar and graph, best-move arrow, top 3 lines, play your own moves with live eval, month browser and filters, PGN paste.
4. **Puzzles:** import, normal mode, then rush.
5. **Saved lines and positions.**

## Done when

- Labels other than Great, Brilliant and Miss mostly match chess.com's on a set of reviewed games.
- Great, Brilliant and Miss look sensible on the same games.
- Any public chess.com game can be found and reviewed without leaving the app.
- Opening the app shows your recent chess.com games, and one click starts a review.
- Both puzzle modes work offline, and rating, high scores and saved lines persist.

## Not in v1

Bots, written coach explanations, accounts and sync, hosting, mobile, lessons, the C engine.

## Later

- Accounts and cross-device sync (magic-link email or Lichess OAuth)
- Hosted website (browser WASM engine, thin server, publish source under the GPL)
- Puzzles made from your own blunders
- Opening stats
- Lichess account support
- iOS app through Capacitor
- The C engine, plugged in over UCI
