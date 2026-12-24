# CLAUDE.md

## Git: read-only

Never run git or gh commands that change state. The user does all commits, staging, pushes and PRs.

- **Not allowed** (non-exhaustive): `git add`, `git commit`, `git push`, `git pull`, `git fetch`, `git merge`, `git rebase`, `git reset`, `git restore`, `git checkout`/`git switch`, `git stash`, `git tag`, `git branch -d/-m`, `git rm`/`git mv`, `git clean`, `git cherry-pick`, `git revert`, `git config` writes, `gh pr create/merge/close/comment/review`, `gh issue create/comment/close`, `gh repo` writes, `gh release create`, `gh api` with a non-GET method.
- **Allowed** (read-only): `git status`, `git diff`, `git log`, `git show`, `git blame`, `git branch` (listing), `git ls-files`, `git rev-parse`, `gh pr view/list/diff/checks`, `gh issue view/list`, `gh run view/list`, `gh api` GET requests.
- If a task seems to need a git write, stop and tell the user the exact command instead of running it.

## Project

- Read the page in `docs/` that covers what you're changing, and update it if it's no longer true:
  - `docs/architecture.md`: packages and their rules, the scheduler, sync, accounts, hosting
  - `docs/analysis.md`: move labels, accuracy, search budgets, openings, puzzles
  - `docs/decisions.md`: what was chosen and why. Add an entry for choices the code doesn't explain
- Keep plans, status notes and to-do lists out of the repo. Private notes go in `.claude/`, which git ignores (deploy steps are in `.claude/deploy.md`).
- Bun monorepo: `packages/core` (pure TypeScript), `packages/server` (the local app), `packages/web`, `packages/sync` (the hosted accounts and sync service). `ios` is the iPhone app (not a Bun package).
- `core` must have no Bun/Node APIs and no I/O. Engine, storage and game source go through the interfaces in `core/src/ports.ts`. `web` never imports `server`.
- Commands:
  - `bun test`: unit tests (fast, no Stockfish)
  - `bun run test:engine`: real-Stockfish tests (1 thread, for reproducibility)
  - `bun run typecheck`
  - `bun run build` then `bun run app`: build the web app and run it at http://localhost:4321
  - `bun run sync`: the sync service and account pages at http://localhost:4400 (dev mailer prints emails to the console; set `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` for Google sign-in). The local app uses the live website unless `SYNC_URL` says otherwise (http://localhost:4400 for this one).
  - `bun run ios`: prepare the iPhone app (Stockfish and `core.js`), then build `ios/Postblunder.xcodeproj` in Xcode
  - `bun run dev`: server plus Vite with hot reload at http://localhost:5173
  - `bun analyze <file.pgn> [--nodes 4e6] [--json]`: analyze a game
  - `bun run import-puzzles`: download and import the Lichess puzzle database into `.data/puzzles.db`
  - `bun run calibrate-accuracy [--analyze N]`: compare our accuracy with chess.com's on your games and search for the best-fitting formula settings
  - `bun run build-book`: regenerate `packages/server/data/openings.json` (opening names and book positions) and `theory.json` (every named line with its moves, and the theory moves per position) from the Lichess openings
- Bump `ANALYSIS_VERSION` in `core/src/analyze.ts` whenever labeling or accuracy logic changes, so cached game results are recomputed.

## Visual design
Before building new UI, state the direction in 3 lines: who uses it, the one
primary action, and the visual idea. Then follow it.

Avoid:
- Purple/indigo gradients, gradient text, glows, glassmorphism
- Cream background + serif headings + terracotta accent
- Centered hero, then a row of three icon cards
- Wrapping everything in rounded, shadowed cards, or nesting cards
- Tiny uppercase labels above every heading, pill badges everywhere
- Emoji as icons, or an icon next to every heading
- Fade-in or hover-lift animation on everything
- Filler copy ("Seamlessly elevate your workflow") and invented stats or testimonials

Instead:
- Build hierarchy with size, weight and spacing before boxes and color
- Vary spacing: tight within groups, loose between them
- Use realistic content, including long names and empty states
