# chess-analyze

A local chess app: chess.com-style game reviews and endless puzzles, powered by Stockfish on your own machine.

- **Game review:** your recent chess.com games, analyzed in the background. Each move gets a label (Brilliant, Great, Best … Blunder), and the review has accuracy, an eval bar and graph, the engine's top lines, and opening names.
- **Explore:** a free board with live engine analysis. Play out any line and save it.
- **Puzzles:** 6 million Lichess puzzles with a Glicko-2 rating, plus Rush (3 min, 5 min, survival).
- **Saved:** positions and lines from your games or Explore, with notes.

## Setup

Requires [Bun](https://bun.sh), [Stockfish](https://stockfishchess.org) and `zstd` (macOS: `brew install oven-sh/bun/bun stockfish zstd`).

```sh
bun install
bun run import-puzzles   # optional: downloads and imports the puzzle database (~1.2 GB on disk)
bun run build
bun run app              # http://localhost:4321
```

On first run, enter your chess.com username. Data lives in `.data/` (SQLite).

## Development

| Command | |
|---|---|
| `bun run dev` | Server plus Vite with hot reload (http://localhost:5173) |
| `bun test` | Unit tests (no Stockfish needed) |
| `bun run test:engine` | Tests against real Stockfish |
| `bun run typecheck` | Type-check every package |
| `bun analyze game.pgn` | Analyze a PGN in the terminal |
| `bun run build-book` | Rebuild the opening data |
| `bun run calibrate-accuracy` | Fit the accuracy formula to chess.com's numbers |

Code is split into `packages/core` (pure TypeScript chess logic, no I/O), `packages/server` (Stockfish, SQLite, chess.com API) and `packages/web` (React UI). `scope.md` describes the goals and `PLAN.md` the design.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE), and [CREDITS.md](CREDITS.md) for third-party software and data. Not affiliated with Chess.com.
