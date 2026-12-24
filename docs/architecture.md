# Architecture

One web app with two servers behind it, and an iPhone app:

- **The local app** (`packages/server`) is for one person. It runs the full Stockfish on their computer and analyzes their newest games in the background.
- **The website** (`packages/sync`) is for many people. Stockfish runs in the visitor's browser, and the server handles accounts, sync and puzzles.
- **The iPhone app** (`ios`) has native screens and native Stockfish, and uses the website's server.

## Packages

| Package | What it holds |
|---|---|
| `core` | Chess logic: PGN, move labels, accuracy, the analysis scheduler, puzzles, sync rules. Pure TypeScript |
| `server` | The local app: native Stockfish, SQLite, the Chess.com and Lichess clients, the API |
| `web` | The React interface, used by both |
| `sync` | The website's server: accounts, sync, guests, limits, and the account pages (`sync/web`) |

Three rules keep these apart. They're what lets the same code run in a browser, and later on a phone:

1. `core` has no Bun or Node APIs and does no I/O. Its `tsconfig.json` leaves out those types, and `tests/architecture.test.ts` checks its imports.
2. The engine, storage and game source are interfaces in `core/src/ports.ts`.
3. `web` never imports `server`. The same test checks it.

## The iPhone app

`ios/Postblunder` is SwiftUI. The chess logic isn't written twice: `ios/bridge` bundles the website's TypeScript into `core.js`, which runs in iOS's own JavaScriptCore.

- **`bridge/main.ts`** lists what Swift can ask for. `review.ts` and `puzzle.ts` hold those screens' state and send all of it to Swift after every change. Swift only draws it and reports taps.
- **`Core.swift`** gives the bundle what a browser would: the network, storage (SQLite) and timers. It also passes UCI text to and from Stockfish.
- **`Engine/engine.cpp`** runs Stockfish's unchanged UCI loop on a thread, because an iPhone app can't start another program.
- **Signing in** opens the website's `/app-login` page and comes back through `postblunder://auth/callback` with a code (`sync/src/app-auth.ts`). A guest gets the same cookie a browser would.

`bun run ios` downloads and builds Stockfish (once) and bundles `core.js`, all into `ios/build`. Run it again after changing `core`, `web` or `ios/bridge`, then build `ios/Postblunder.xcodeproj` in Xcode. `ios/test` tests the bridge without Swift.

Reviews made on the phone stay on the phone. They're from a different Stockfish build than the website's, so neither shows the other's.

## Analysis scheduler

`core/src/scheduler.ts` decides which position is searched next:

1. The position on screen (live eval)
2. The open game
3. The newest games, in the background (local app only)

Something more urgent interrupts the rest, and finished positions are cached, so no work is repeated. An unfinished search that gets interrupted is thrown away and redone later.

The scheduler can use several engines, giving each its own position. The website runs one per core except two, at most 8, and at most 3 on touch devices. The local app uses a single engine with many threads, which was faster there. See [analysis.md](analysis.md) for budgets and measurements.

## Personal data and sync

Every personal record (puzzle attempt, Climb run, saved item, follow, settings) has an ID made on the device, an updated time, and a deleted time instead of being removed. That makes merging two devices simple:

- Puzzle attempts are only ever added. The puzzle rating is recomputed from them, in time order.
- For everything else the latest change wins. Ties are settled the same way on every device.

Code and stored records call Climb "rush", its old name.

**Local app.** `.data/app.db` holds shared caches. Each profile has its own database in `.data/profiles/`, so signing in or out never mixes data. Each change is noted in `sync_outbox` and sent about 2 seconds later. Analyses don't sync, since they can be redone.

**Website.** The same API reads and writes the account's records directly (`RecordStore`), so there's nothing to sync. Finished analyses, pasted games and an unfinished Climb run are also kept for accounts (`sync/src/kept.ts`), up to 20 MB each. Guests get a random cookie and their own records, deleted after 90 days without a visit.

## Accounts

Built on [Better Auth](https://better-auth.com), in our own SQLite database (`sync/src/auth.ts`).

- **Ways to sign in:** email and password (the address must be confirmed), Google, or a passkey.
- **Two-factor** only guards signing in with a password, so it's offered only to accounts that have one. The same goes for changing the password.
- **Google** joins an existing account with the same email only if that address was confirmed. Otherwise someone could register another person's address first.
- **A taken address** looks the same as a new one on the sign-up page, and the email explains. The page would otherwise tell strangers who has an account.
- **Passkeys are bound to the web address.** They stop working if it changes, and Google needs the new redirect address too.

**Signing in from the local app** happens on the website, because passkeys only work there. The app opens `/app-login` with a PKCE challenge. The site sends back a code that works once, for two minutes, and the local server swaps it for its own 90-day session. Only addresses on the same computer are accepted.

**Setting up Google sign-in:** in the Google Cloud console, create an OAuth client of type "Web application" with the redirect address `http://localhost:4400/api/auth/callback/google` (and `https://postblunder.com/api/auth/callback/google` for the live site). Put `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`.

## Hosting

The website, https://postblunder.com, is one Fly.io machine with SQLite on a volume. It stops when nobody is using it and starts on the next request. The settings are in `fly.toml` and `packages/sync/Dockerfile`, and the environment variables are listed at the top of `packages/sync/src/main.ts`.

Merging to `main` deploys once both checks pass (`.github/workflows/ci.yml`), then checks that the live site answers.

- **Address:** the domain's DNS is at Cloudflare, set to "DNS only" so Fly can handle the certificate. The Fly app is still called `postgambit`, the project's old name. Pages at postgambit.fly.dev and www.postblunder.com lead to the main address (`oldHosts` in `sync/src/main.ts`), and `SYNC_BASE_URL` in `fly.toml` sets that address.
- **Email:** sent with Resend from `accounts@postblunder.com`.
- **Trying changes first:** there's no staging server. `bun run sync` runs the website locally with its own database, and every pull request tests the real server image in a browser.
- **Backups:** Fly's daily volume snapshots, kept for 7 days. Litestream is set up for continuous backups but needs storage, so `SNAPSHOTS_ONLY` turns it off for now. The privacy policy says how long backups last, so change both together.
- **Puzzles:** the website has about 507,000 of the 6.2 million, picked by `bun run web-puzzles` and built into the image from a GitHub release.
- **Limits:** 300 requests at once and then 5 a second per address, and 20 new guests an hour per address. Requests to Chess.com and Lichess go through one shared queue.
