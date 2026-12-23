# Postgambit

A local chess app: reviews of your chess.com games and endless puzzles, powered by Stockfish on your own machine. Not affiliated with, endorsed by, or sponsored by Chess.com.

- **Game review:** your recent chess.com games, analyzed in the background. Each move gets a label (Brilliant, Great, Best … Blunder), and the review has accuracy, an eval bar and graph, the engine's top lines, and opening names.
- **Players:** look up any chess.com player and review their games, follow players (a feed of their latest games), and see your record against recent opponents.
- **Explore:** a free board with live engine analysis. Play out any line and save it.
- **Puzzles:** 6 million Lichess puzzles with a Glicko-2 rating, plus Climb, a scored run against the clock or without one.
- **Saved:** positions and lines from your games or Explore, with notes.
- **Accounts (optional):** sign in with email and password, Google or a passkey (with optional two-factor) to sync puzzles, saved lines, follows and settings across devices. Or use it as a guest; in the local app your data stays on your computer.
- **Website:** the same app hosted for anyone, with Stockfish running in each visitor's browser.

## Setup

Requires [Bun](https://bun.sh), [Stockfish](https://stockfishchess.org) and `zstd`.

**macOS:**

```sh
brew install oven-sh/bun/bun stockfish zstd
```

**Linux (Arch):** Bun and zstd are in the official repos. Stockfish is in the [AUR](https://aur.archlinux.org/packages/stockfish), so install it with an AUR helper such as `paru` or `yay` (it builds from source).

```sh
sudo pacman -S bun zstd
paru -S stockfish
```

**Linux (Debian / Ubuntu / Fedora):** install Stockfish and zstd from your package manager, then Bun with its install script.

```sh
sudo apt install stockfish zstd         # Debian / Ubuntu
sudo dnf install stockfish zstd         # Fedora

curl -fsSL https://bun.sh/install | bash   # then open a new shell
```

The app runs the `stockfish` on your `PATH`. Debian and Ubuntu install it to `/usr/games`. If `which stockfish` finds nothing, add that folder to your `PATH`. These distro packages can be several Stockfish versions behind; move labels were calibrated with Stockfish 19. For the latest, download the Linux build from [stockfishchess.org](https://stockfishchess.org/download/), unpack it, and put the binary on your `PATH` as `stockfish` (for example `~/.local/bin/stockfish`).

**Then, on any OS:**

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
| `bun run web-puzzles` | Make the website's smaller puzzle set from the full one |
| `bun run sync` | The website, with accounts and sync (http://localhost:4400; run `bun run build` first). Emails print to the terminal unless `RESEND_API_KEY` is set |
| `bun run build-book` | Rebuild the opening data |
| `bun run calibrate-accuracy` | Fit the accuracy formula to chess.com's numbers |

Code is split into `packages/core` (pure TypeScript chess logic, no I/O), `packages/server` (Stockfish, SQLite, chess.com API), `packages/web` (React UI) and `packages/sync` (the hosted server: website, accounts and sync, see `DEPLOY.md`). `scope.md` describes the goals and `PLAN.md` the design.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE), and [CREDITS.md](CREDITS.md) for third-party software and data. Not affiliated with Chess.com.
