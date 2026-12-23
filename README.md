# chess-analyze

A local chess app: chess.com-style game reviews and endless puzzles, powered by Stockfish on your own machine.

- **Game review:** your recent chess.com games, analyzed in the background. Each move gets a label (Brilliant, Great, Best … Blunder), and the review has accuracy, an eval bar and graph, the engine's top lines, and opening names.
- **Players:** look up any chess.com player and review their games, follow players (a feed of their latest games), and see your record against recent opponents.
- **Explore:** a free board with live engine analysis. Play out any line and save it.
- **Puzzles:** 6 million Lichess puzzles with a Glicko-2 rating, plus Rush (3 min, 5 min, survival).
- **Saved:** positions and lines from your games or Explore, with notes.
- **Accounts (optional):** sign in with email and password, Google or a passkey (with optional two-factor) to sync puzzles, saved lines, follows and settings across devices. Or use it as a guest; your data stays on your computer.

## Setup

Requires [Bun](https://bun.sh), [Stockfish](https://stockfishchess.org) and `zstd` (macOS: `brew install oven-sh/bun/bun stockfish zstd`).

```sh
bun install
bun run import-puzzles   # optional: downloads and imports the puzzle database (~1.2 GB on disk)
bun run build
bun run app              # http://localhost:4321
```

On first run, choose "Continue without an account" and enter your chess.com username. Data lives in `.data/` (SQLite): shared caches in `app.db`, your personal data in `profiles/`.

## Development

| Command | |
|---|---|
| `bun run dev` | Server plus Vite with hot reload (http://localhost:5173) |
| `bun test` | Unit tests (no Stockfish needed) |
| `bun run test:engine` | Tests against real Stockfish |
| `bun run typecheck` | Type-check every package |
| `bun analyze game.pgn` | Analyze a PGN in the terminal |
| `bun run sync` | Accounts and sync service (http://localhost:4400) |
| `bun run build-book` | Rebuild the opening data |
| `bun run calibrate-accuracy` | Fit the accuracy formula to chess.com's numbers |

Code is split into `packages/core` (pure TypeScript chess logic, no I/O), `packages/server` (Stockfish, SQLite, chess.com API), `packages/web` (React UI) and `packages/sync` (accounts and sync, to be hosted). `scope.md` describes the goals and `PLAN.md` the design.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE), and [CREDITS.md](CREDITS.md) for third-party software and data. Not affiliated with Chess.com.
