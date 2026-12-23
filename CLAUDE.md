# CLAUDE.md

## Git: read-only

Never run git or gh commands that change state. The user does all commits, staging, pushes and PRs.

- **Not allowed** (non-exhaustive): `git add`, `git commit`, `git push`, `git pull`, `git fetch`, `git merge`, `git rebase`, `git reset`, `git restore`, `git checkout`/`git switch`, `git stash`, `git tag`, `git branch -d/-m`, `git rm`/`git mv`, `git clean`, `git cherry-pick`, `git revert`, `git config` writes, `gh pr create/merge/close/comment/review`, `gh issue create/comment/close`, `gh repo` writes, `gh release create`, `gh api` with a non-GET method.
- **Allowed** (read-only): `git status`, `git diff`, `git log`, `git show`, `git blame`, `git branch` (listing), `git ls-files`, `git rev-parse`, `gh pr view/list/diff/checks`, `gh issue view/list`, `gh run view/list`, `gh api` GET requests.
- If a task seems to need a git write, stop and tell the user the exact command instead of running it.

## Project

- `scope.md` defines what we're building, and `PLAN.md` the implementation and test plan. Read both before starting work, and keep `PLAN.md` updated when decisions change.
- Bun monorepo: `packages/core` (pure TypeScript), `packages/server`, `packages/web`.
- `core` must have no Bun/Node APIs and no I/O. Engine, storage and game source go through the interfaces in `core/src/ports.ts`. `web` never imports `server`.
- Commands:
  - `bun test`: unit tests (fast, no Stockfish)
  - `bun run test:engine`: real-Stockfish tests (1 thread, for reproducibility)
  - `bun run typecheck`
  - `bun run build` then `bun run app`: build the web app and run it at http://localhost:4321
  - `bun run dev`: server plus Vite with hot reload at http://localhost:5173
  - `bun analyze <file.pgn> [--nodes 4e6] [--json]`: analyze a game
  - `bun run import-puzzles`: download and import the Lichess puzzle database into `.data/puzzles.db`
  - `bun run calibrate-accuracy [--analyze N]`: compare our accuracy with chess.com's on your games and search for the best-fitting formula settings
  - `bun run build-book`: regenerate `packages/server/data/openings.json` (opening names and book positions) from the Lichess openings
- Bump `ANALYSIS_VERSION` in `core/src/analyze.ts` whenever labeling or accuracy logic changes, so cached game results are recomputed.
