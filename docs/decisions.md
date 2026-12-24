# Decisions

What was chosen and why, newest first. Add an entry when a choice would be hard to guess from the code. If one is reversed, say so in a new entry.

## 2026-12-24

- **New games can take about half an hour to appear**, because Chess.com's public API hands out saved copies that old. We don't try to get around its cache. On our side, your own current month is checked again after 20 seconds (`LATEST_FRESH_MS`), asking only whether it changed. Other players' games wait 5 minutes, since everyone shares one queue to Chess.com.
- **A native iPhone app**, because the website on the home screen was too unreliable. The screens are Swift, but the chess logic is the website's own code in JavaScriptCore, so labels and accuracy can't drift apart.
- **iOS 26 or later, iPhone only.** Every iPhone that runs it has the processor instructions our Stockfish build uses. Older ones would crash.
- **Stockfish's full network ships in the app** (about 100 MB), for the same strength as on a computer.
- **The website opens on signing in**, with creating an account one tab away and a way to continue without one. It used to ask which of the three first. The local app still asks, because it works offline and signing in leaves for the website.
- **Renamed from Postgambit to Postblunder.** The site is postblunder.com. The Fly app keeps its old name, because Fly can't rename one. Pages at postgambit.fly.dev lead to the new address, and its API still answers for local apps that haven't been updated.
- **Phone layout.** The board has the full width to itself, with the eval bar lying above it. On Openings the list comes first, and picking an opening scrolls down to the board.
- **Move counts never scroll.** They're rows beside the moves where all of them fit, otherwise a strip above. This depends on the space there, not on the window.
- **Sounds are generated** with Web Audio (`web/src/sound.ts`), so there are no files to license.
- **`setup.sh` is plain `sh`**, since Bun may not be installed yet. It shows every command and asks before running it.

## 2026-12-23

- **No Stockfish on our server.** The site runs on one shared CPU, and every visitor would share it. Their own computers are faster and cost nothing. Reconsider if phones turn out too slow.
- **Several one-thread engines in the browser**, not one with many threads. That would need page headers that Chess.com's profile pictures may not load under.
- **Fly.io with SQLite on one machine.** One server is enough, and costs little when idle.
- **Better Auth in our own database**, not a hosted login company.
- **Accounts are separate from Chess.com**, which has no public sign-in. The Chess.com username is a setting. We check that it exists, not that it's yours.
- **What Chess.com allows.** Their [API conditions](https://support.chess.com/en/articles/9650547-what-is-the-pubapi-and-how-do-i-use-it) rule out copying their board colors, pieces, sounds, move symbols, feature names or interface, and ask us to say clearly that we aren't affiliated. So:
  - "Rush" became **Climb**. Its format is still the same as Puzzle Rush's.
  - The move symbols are our own drawings. Best, Excellent, Good and Book still look close to theirs, which is a known risk. Changing them means editing `LabelGlyph` and `LABEL_META`.
  - The notice is in the footer of every page.
- **The eval graph is the center of the design.** White's share is always the light part. Pages use one width, and lines rather than boxes to separate things. Dark is the default, and motion is off for people who ask for less.
- **Stockfish tests don't run in CI.** Results depend on the version.

## 2026-12-22

- **Local first.** The app opens on your recent games, already analyzed, with no PGN files to move around.
- **GPL-3.0-or-later**, because chessground, chessops and Stockfish are GPL.
- **An iOS app has to wait for a license answer.** App Store terms are widely seen as conflicting with the GPL, and those libraries belong to other people. We'd need their permission, or replacements. Apple also requires Sign in with Apple next to Google.
