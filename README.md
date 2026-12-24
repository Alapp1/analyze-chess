<div align="center">

<img src="packages/web/public/logo.svg" alt="" height="96">

# Postblunder

Reviews of your chess.com games and endless puzzles, powered by Stockfish.<br>Free, no ads, open source.

**[Try it at postgambit.fly.dev](https://postgambit.fly.dev)** &nbsp;·&nbsp; [Run it yourself](#run-it-yourself)

[![CI](https://github.com/Alapp1/analyze-chess/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Alapp1/analyze-chess/actions/workflows/ci.yml)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)](LICENSE)
[![Engine: Stockfish](https://img.shields.io/badge/engine-Stockfish-6f4324)](https://stockfishchess.org)

<picture><source media="(prefers-color-scheme: light)" srcset="docs/images/review-light.png"><img src="docs/images/review-dark.png" alt="Game review of Paul Morphy’s Opera Game: 13.Rxd7 is labeled Brilliant, next to the engine line, move list and eval graph"></picture>

</div>

Use the website with or without an account, or [run it on your own computer](#run-it-yourself) for deeper analysis with your own Stockfish. Not affiliated with, endorsed by, or sponsored by Chess.com.

## Features

- **Game review:** your recent chess.com games, analyzed by Stockfish. Each move gets a label (Brilliant, Great, Best … Blunder), and the review has accuracy, an eval bar and graph, the engine's top lines, and opening names.
- **Players:** look up any chess.com player and review their games, follow players (a feed of their latest games), and see your record against recent opponents.
- **Explore:** a free board with live engine analysis. Play out any line and save it.
- **Puzzles:** Lichess puzzles (500,000 on the website, 6 million when you run it yourself) with a Glicko-2 rating, plus Climb, a scored run against the clock or without one.
- **Saved:** positions and lines from your games or Explore, with notes. Export them as PGN.
- **Accounts (optional):** sign in with email and password, Google or a passkey (with optional two-factor) to have your puzzles, saved lines, follows, settings and (on the website) game reviews on every device. Or use it as a guest; in the local app your data stays on your computer.

<details>
<summary><strong>Watch a review, move by move</strong></summary>
<br>
<img src="docs/images/review.gif" alt="Stepping through the end of the Opera Game in the review screen, up to checkmate">
</details>

| Puzzles | Explore | Openings |
|---|---|---|
| <picture><source media="(prefers-color-scheme: light)" srcset="docs/images/puzzles-light.png"><img src="docs/images/puzzles-dark.png" alt="A puzzle with Black to move, and the puzzle rating"></picture> | <picture><source media="(prefers-color-scheme: light)" srcset="docs/images/explore-light.png"><img src="docs/images/explore-dark.png" alt="The Sicilian Defense on the Explore board, with engine lines and master games"></picture> | <picture><source media="(prefers-color-scheme: light)" srcset="docs/images/openings-light.png"><img src="docs/images/openings-dark.png" alt="The openings browser, with popular openings and master games"></picture> |

## Run it yourself

The website runs a small Stockfish in your browser. The local app uses the full one on your computer, searches deeper, and analyzes your newest games in the background.

Requires [Bun](https://bun.sh), [Stockfish](https://stockfishchess.org) and `zstd`. On macOS (with [Homebrew](https://brew.sh)), Arch, Debian, Ubuntu and Fedora, the setup script finds what's missing, shows the commands that install it, and asks before running them:

```sh
./setup.sh             # --dry-run only shows what it would do
bun run app            # http://localhost:4321
```

On Windows, run it inside [WSL](https://learn.microsoft.com/windows/wsl/install).

### Or install by hand

**macOS:**

```sh
brew install oven-sh/bun/bun stockfish zstd
```

<details>
<summary><strong>Linux</strong> (Arch, Debian, Ubuntu, Fedora)</summary>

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

</details>

**Then, on any OS:**

```sh
bun install
bun run import-puzzles   # optional: downloads and imports the puzzle database (~1.2 GB on disk)
bun run build
bun run app              # http://localhost:4321
```

On first run, choose "Continue without an account" and enter your chess.com username. Data lives in `.data/` (SQLite): shared caches in `app.db`, your personal data in `profiles/`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development commands, checks and code layout.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE), and [CREDITS.md](CREDITS.md) for third-party software and data. Not affiliated with Chess.com.
