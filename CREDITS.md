# Credits

Copyright (C) 2026 the Postblunder contributors.

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It is distributed WITHOUT ANY WARRANTY. See [LICENSE](LICENSE) for the full text.

This project is not affiliated with, endorsed by, or sponsored by Chess.com. "Chess.com" is a trademark of its owner. Game data comes from the [Chess.com Published-Data API](https://www.chess.com/news/view/published-data-api), and accuracy scores shown as Chess.com's come from that API.

## Software

| Project | Use | License |
|---|---|---|
| [Stockfish](https://stockfishchess.org/) ([source](https://github.com/official-stockfish/Stockfish)) | Chess engine. The local app runs your own copy as a separate program over UCI. | GPL-3.0 |
| [Stockfish.js](https://github.com/nmrugg/stockfish.js) ([source of this version](https://github.com/nmrugg/stockfish.js/tree/v19.0.1)) | Stockfish 19 Lite for the browser, used by the website. Bundled unmodified in `packages/web/public/engine`, from npm `stockfish` 19.0.1. Copyright Chess.com, LLC and the Stockfish authors. | GPL-3.0 |
| [chessground](https://github.com/lichess-org/chessground) | Board UI | GPL-3.0-or-later |
| [chessops](https://github.com/niklasf/chessops) | Chess rules, FEN, SAN, PGN | GPL-3.0-or-later |
| [React](https://react.dev/) | UI framework | MIT |
| [Bun](https://bun.sh/) | Runtime, server, tests | MIT |
| [Vite](https://vite.dev/) | Web build | MIT |
| [Better Auth](https://www.better-auth.com/) | Accounts: email and password, Google sign-in, two-factor, passkeys (sync service) | MIT |
| [SimpleWebAuthn](https://simplewebauthn.dev/) | Passkeys (WebAuthn), used by Better Auth | MIT |
| [Kysely](https://kysely.dev/) | SQL query builder, used by Better Auth | MIT |
| [uqr](https://github.com/unjs/uqr) | QR codes for setting up two-factor authentication | MIT |

## Artwork

- Pieces: the "cburnett" set by Colin M.L. Burnett, as packaged with chessground. GPL-2.0-or-later, used here under GPL-3.0.
- Board: chessground's "brown" theme. GPL-3.0-or-later.

## Data

- Puzzles: the [Lichess puzzle database](https://database.lichess.org/#puzzles). CC0.
- Opening names, book positions and named lines: [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings). CC0.
- Opening explorer: the [Lichess opening explorer](https://lichess.org/analysis#explorer) Masters database (over-the-board master games), queried live through the [Lichess API](https://lichess.org/api#tag/Opening-Explorer). Results are cached locally.
- Win-probability and accuracy formulas follow [Lichess's published method](https://lichess.org/page/accuracy).
