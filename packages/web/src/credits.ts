// Third-party credits shown on the About screen. Keep in step with CREDITS.md (a test checks the names).

export interface Credit {
  name: string;
  url: string;
  use: string;
  license: string;
}

export const SOFTWARE: Credit[] = [
  { name: 'Stockfish', url: 'https://github.com/official-stockfish/Stockfish', use: 'Chess engine. The local app runs your own copy as a separate program.', license: 'GPL-3.0' },
  { name: 'Stockfish.js', url: 'https://github.com/nmrugg/stockfish.js/tree/v19.0.1', use: 'Stockfish 19 Lite for the browser, used by the website', license: 'GPL-3.0' },
  { name: 'chessground', url: 'https://github.com/lichess-org/chessground', use: 'Board UI', license: 'GPL-3.0-or-later' },
  { name: 'chessops', url: 'https://github.com/niklasf/chessops', use: 'Chess rules, FEN, SAN, PGN', license: 'GPL-3.0-or-later' },
  { name: 'React', url: 'https://react.dev/', use: 'UI framework', license: 'MIT' },
  { name: 'Bun', url: 'https://bun.sh/', use: 'Runtime, server, tests', license: 'MIT' },
  { name: 'Vite', url: 'https://vite.dev/', use: 'Web build', license: 'MIT' },
  { name: 'Better Auth', url: 'https://www.better-auth.com/', use: 'Accounts, two-factor and passkeys (sync service)', license: 'MIT' },
  { name: 'SimpleWebAuthn', url: 'https://simplewebauthn.dev/', use: 'Passkeys, used by Better Auth', license: 'MIT' },
];

export const ARTWORK: Credit[] = [
  { name: 'cburnett', url: 'https://github.com/lichess-org/chessground', use: 'Pieces, by Colin M.L. Burnett', license: 'GPL-2.0-or-later, used under GPL-3.0' },
  { name: 'brown', url: 'https://github.com/lichess-org/chessground', use: 'Board theme, from chessground', license: 'GPL-3.0-or-later' },
];

export const DATA: Credit[] = [
  { name: 'Lichess puzzle database', url: 'https://database.lichess.org/#puzzles', use: 'Puzzles', license: 'CC0' },
  { name: 'lichess-org/chess-openings', url: 'https://github.com/lichess-org/chess-openings', use: 'Opening names, book positions and named lines', license: 'CC0' },
  { name: 'Lichess opening explorer', url: 'https://lichess.org/api#tag/Opening-Explorer', use: 'Masters games per position, and main lines (online, cached)', license: 'Lichess API' },
  { name: 'Chess.com Published-Data API', url: 'https://www.chess.com/news/view/published-data-api', use: 'Your games, and Chess.com accuracy scores where shown', license: 'Public API' },
];
