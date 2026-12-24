# Contributing

Run `./setup.sh`, or install the requirements in the README under [Run it yourself](README.md#run-it-yourself) and run `bun install`.

## Commands

| Command | |
|---|---|
| `bun run dev` | Server plus Vite with hot reload (http://localhost:5173) |
| `bun test` | Unit tests (no Stockfish needed) |
| `bun run test:engine` | Tests against real Stockfish |
| `bun run test:browser` | Tests the website in a browser (run `bun run build` first, and `bunx playwright install chromium` once, or set `CHROMIUM=/usr/bin/chromium`) |
| `bun run typecheck` | Type-check every package |
| `bun run lint` | Lint with oxlint |
| `bun analyze game.pgn` | Analyze a PGN in the terminal |
| `bun run web-puzzles` | Make the website's smaller puzzle set from the full one |
| `bun run sync` | The website, with accounts and sync (http://localhost:4400; run `bun run build` first). Emails print to the terminal unless `RESEND_API_KEY` is set |
| `bun run build-book` | Rebuild the opening data |
| `bun run calibrate-accuracy` | Fit the accuracy formula to chess.com's numbers |

## Checks

Every pull request gets two checks (`.github/workflows/ci.yml`): `lint-and-test` runs the linter, type check, unit tests and build, and `browser-test` builds the server image and uses it in a browser. Merging to `main` deploys the website once both pass. The Stockfish tests only run locally, since results depend on the Stockfish version.

## Code layout

Code is split into `packages/core` (pure TypeScript chess logic, no I/O), `packages/server` (Stockfish, SQLite, chess.com API), `packages/web` (React UI) and `packages/sync` (the hosted server: website, accounts and sync; its start-up settings are listed in `packages/sync/src/main.ts`).

- [Architecture](docs/architecture.md): how the parts fit together, sync, accounts and hosting
- [How games are analyzed](docs/analysis.md): move labels, accuracy and search budgets
- [Decisions](docs/decisions.md): what was chosen and why
