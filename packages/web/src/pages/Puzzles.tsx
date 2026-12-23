import type { Puzzle, PuzzleProfile } from '@app/core';
import { useCallback, useEffect, useState } from 'react';
import { Nav } from '../components/Nav.tsx';
import { PuzzleBoard, usePuzzle } from '../components/PuzzleBoard.tsx';
import { PuzzleExplorer } from '../components/PuzzleExplorer.tsx';
import { PuzzlesMissing } from '../components/PuzzlesMissing.tsx';
import { filterableThemes, puzzlePrompt, ratingDelta, themeName } from '../puzzle-viewmodel.ts';
import { useOnReturn } from '../returns.ts';
import { Link } from '../router.tsx';
import { puzzleRecordText } from '../viewmodel.ts';
import { usePuzzleService } from '../service.ts';

/**
 * Endless rated puzzles. With `reviewId`, shows that one puzzle unrated (trying one from a run again).
 */
export function Puzzles({ reviewId }: { reviewId?: string }) {
  const service = usePuzzleService();
  const [count, setCount] = useState<number | null>(null);
  const [profile, setProfile] = useState<PuzzleProfile | null>(null);
  const [themes, setThemes] = useState<string[]>([]);
  const [theme, setTheme] = useState('');
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [delta, setDelta] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState<boolean | null>(null);
  const [hintShown, setHintShown] = useState(false);
  /** Practice replay of a finished puzzle: never rated. */
  const [retrying, setRetrying] = useState(false);
  const [exploring, setExploring] = useState(false);

  useEffect(() => {
    service.puzzleStatus().then((s) => setCount(s.count), (e: unknown) => setError(String(e)));
    service.profile().then(setProfile, () => {});
    service.themes().then((t) => setThemes(filterableThemes(t)), () => {});
  }, [service]);

  // Puzzles solved elsewhere change the rating; the puzzle on the board stays.
  useOnReturn(() => void service.profile().then(setProfile, () => {}));

  const next = useCallback(
    async (rating: number) => {
      setError(null);
      setFinished(null);
      setDelta(null);
      setHintShown(false);
      setRetrying(false);
      setExploring(false);
      try {
        setPuzzle(reviewId ? await service.getPuzzle(reviewId) : await service.nextPuzzle({ rating, theme: theme || undefined, mode: 'normal' }));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [service, theme, reviewId],
  );

  const ready = !!count && !!profile;
  useEffect(() => {
    if (ready) void next(profile.rating);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a new rating after each answer must not load the next puzzle; `next` changes with the theme and the reviewed puzzle
  }, [ready, next]);

  const onFinish = useCallback(
    (solved: boolean) => {
      setFinished(solved);
      if (reviewId || retrying || !puzzle) return;
      const before = profile?.rating ?? 1500;
      // Using a hint counts as a miss, so hints can't inflate the rating.
      service.recordAttempt({ puzzleId: puzzle.id, mode: 'normal', solved: solved && !hintShown }).then((p) => {
        setProfile(p);
        setDelta(ratingDelta(before, p.rating));
      }, (e: unknown) => setError(String(e)));
    },
    [service, puzzle, profile, reviewId, retrying, hintShown],
  );

  const controller = usePuzzle(puzzle, onFinish);

  if (count === 0) {
    return (
      <main className="puzzles">
        <Nav active="puzzles" />
        <PuzzlesMissing />
      </main>
    );
  }

  const done = finished !== null;
  if (exploring && puzzle) {
    return (
      <main className="puzzles">
        <Nav active="puzzles" />
        <PuzzleExplorer key={puzzle.id} puzzle={puzzle}>
          <div className="card prompt">
            <p>Exploring this puzzle</p>
            <div className="actions">
              <button onClick={() => setExploring(false)}>Back to puzzle</button>
              {!reviewId && (
                <button className="primary" onClick={() => void next(profile?.rating ?? 1500)}>
                  Next puzzle
                </button>
              )}
            </div>
          </div>
        </PuzzleExplorer>
      </main>
    );
  }
  return (
    <main className="puzzles">
      <Nav active="puzzles" />
      <div className="puzzle-grid">
        <section className="board-col">
          <PuzzleBoard controller={controller} arrows={hintShown && controller.hintSquare ? [{ from: controller.hintSquare, brush: 'green' }] : []} />
        </section>

        <section className="side">
          {reviewId ? (
            <div className="card">
              <div className="muted small">Trying a puzzle again (unrated)</div>
              <Link to="/climb" className="button">
                Back to Climb
              </Link>
            </div>
          ) : (
            <div className="card rating">
              <div className="muted small">Puzzle rating</div>
              <div className="big">
                {profile ? Math.round(profile.rating) : '…'}
                {delta && <span className={`delta ${delta.startsWith('+') ? 'up' : delta.startsWith('−') ? 'down' : ''}`}>{delta}</span>}
              </div>
              {profile && (
                <div className="muted small">{puzzleRecordText(profile)}</div>
              )}
            </div>
          )}

          <div className={`card prompt feedback-${controller.feedback}`}>
            <p>{puzzlePrompt(controller.feedback, controller.player)}</p>
            {retrying && <div className="muted small">Practice replay (unrated)</div>}
            {finished === true && hintShown && !retrying && !reviewId && <div className="muted small">Solved with a hint: counted as a miss for your rating.</div>}
            {!done && controller.feedback === 'your-move' && !hintShown && (
              <div className="actions">
                <button onClick={() => setHintShown(true)} title={reviewId || retrying ? 'Show which piece to move' : 'Show which piece to move. Counts as a miss for your rating.'}>
                  Hint
                </button>
              </div>
            )}
            {done && (
              <div className="actions">
                {!finished && !controller.showingSolution && <button onClick={controller.showSolution}>Show solution</button>}
                <button
                  onClick={() => {
                    setRetrying(true);
                    setFinished(null);
                    setHintShown(false);
                    setPuzzle((p) => (p ? { ...p } : p)); // new object identity restarts the board
                  }}
                >
                  Retry
                </button>
                <button onClick={() => setExploring(true)} title="Try other moves with the engine">
                  Explore
                </button>
                {!reviewId && (
                  <button className="primary" onClick={() => void next(profile?.rating ?? 1500)}>
                    Next puzzle
                  </button>
                )}
              </div>
            )}
          </div>

          {done && puzzle && (
            <div className="card info">
              <div>
                Puzzle rated <strong>{puzzle.rating}</strong>
              </div>
              <div className="theme-chips">
                {puzzle.themes.map((t) => (
                  <span key={t} className="chip static">
                    {themeName(t)}
                  </span>
                ))}
              </div>
            </div>
          )}

          {!reviewId && (
            <label className="card theme-select">
              <span className="muted small">Theme</span>
              <select value={theme} onChange={(e) => setTheme(e.target.value)}>
                <option value="">Any theme</option>
                {themes.map((t) => (
                  <option key={t} value={t}>
                    {themeName(t)}
                  </option>
                ))}
              </select>
            </label>
          )}

          {error && <p className="error">{error}</p>}
        </section>
      </div>
    </main>
  );
}
