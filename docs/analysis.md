# How games are analyzed

Bump `ANALYSIS_VERSION` in `core/src/analyze.ts` whenever labels or accuracy change, so saved results are recomputed.

## Expected points

An engine score becomes expected points for the player moving, from 0 (lost) to 1 (won), using Lichess's formula:

    win% = 50 + 50 * (2 / (1 + exp(-0.00368208 * centipawns)) - 1)

A move's **loss** is the expected points after the best move, minus those after the move played.

## Move labels

The first rule that fits wins. The numbers are in `DEFAULT_LABEL_CONFIG` (`core/src/labels.ts`).

| Label | Rule |
|---|---|
| Book | The position is in the opening data, and so was every one before it |
| Best | The only legal move |
| Brilliant | Loses at most 0.02 and gives up material worth at least 2 pawns. The player isn't worse afterwards, and wasn't already winning (0.97). Not a promotion or a recapture |
| Great | The engine's top move, at least 0.15 better than the second. The player wasn't already winning. Not a recapture |
| Miss | The opponent's last move lost at least 0.10, and this one loses at least 0.10 and gives back at least half of that |
| Best | The engine's top move, or one just as good |
| Excellent | Loses up to 0.02 |
| Good | Up to 0.05 |
| Inaccuracy | Up to 0.10 |
| Mistake | Up to 0.20 |
| Blunder | More than 0.20 |

Chess.com also takes the players' ratings into account, so our labels are close to theirs but not the same. For example, in Morphy's Opera Game we call 16.Qb8+ Best, not Brilliant, because White is already winning.

## Accuracy

Each move gets `103.1668 * exp(-k * win% lost) - 3.1669`, from 0 to 100. A game's accuracy is the average, with moves in sharper positions counting more. Forced moves don't count.

Chess.com's formula isn't public, so ours was fitted to it on 34 games (68 results) with `bun run calibrate-accuracy`:

| | Average difference from Chess.com | Bias |
|---|---|---|
| **Ours** (`k = 0.04`) | 5.9 | +0.7 |
| Lichess's formula | 8.1 | −4.5 |

Lichess's lets one blunder drag down the whole game. Tested only on games left out of the fitting, the two were too close to call, so run it again when there are more games.

## Search budget

Budgets are counted in nodes, not time, so a slower computer takes longer but gets comparable results. Each position is searched for its three best lines.

| | Local app | Website |
|---|---|---|
| Quick review, shown first | 250k | 100k |
| Full analysis | 4M | 1M |
| Live eval | 30M | 5M |

The full analysis saves time on easy positions:

- Book moves and positions with one legal move get a quarter of the budget.
- Other positions first get half. If the best move and score (±15 centipawns) held for the second half of that, the result is kept. If not, the position is searched again with the full budget.

## Measurements

All from December 2026.

**Easy positions** (251 plies): 68% of the time of a full search everywhere. Of the labels, 79% matched a separate full run. Two identical full runs only agree on 81%, because Stockfish isn't deterministic with several threads.

**Local app** (10 cores, 4M nodes): about 1.2 s a position with 9 threads. Eight engines with one thread each were slower: 17.0 s against 12.5 s for 40 positions at 1M nodes.

**Website engine** (Stockfish 19 Lite, 1.7 MB):

- Its win% differs from a much deeper search by 1.3 to 1.5 points on average, against 1.0 for the full engine at the same budget. The full network is a 94 MB download.
- With 8 engines instead of 1, a 60-ply game went from 6.4 s to 1.0 s for the quick review and from 47.4 s to 8.1 s in full. That was on an M1 Pro, under Bun rather than in a browser.

## Openings

`bun run build-book` makes `openings.json` and `theory.json` from the Lichess opening names. A game's opening is the most specific named position it reached, however it got there. For Chess.com games we show Chess.com's own name, read from the link in the PGN.

The Masters moves come from the Lichess explorer, one request at a time, cached for 30 days. "Main line" follows the most-played move until fewer than 300 master games are left, which is about where books stop.

## Puzzles

Puzzles come from the Lichess database. The first move of each is the opponent's. Any checkmate counts on a mating move.

The rating is Glicko-2, starting at 1500 with a deviation of 150. The usual 350 moved it by 100 to 200 points on the first puzzles. Climb puzzles aren't rated.
