import type { Puzzle, PuzzleProfile } from '@app/core';
import { useCallback, useEffect, useState } from 'react';
import { Nav } from '../components/Nav.tsx';
import { PuzzleBoard, usePuzzle } from '../components/PuzzleBoard.tsx';
import { filterableThemes, puzzlePrompt, ratingDelta, themeName } from '../puzzle-viewmodel.ts';
import { Link } from '../router.tsx';
import { usePuzzleService } from '../service.ts';

/**
 * Endless rated puzzles. With `reviewId`, shows that one puzzle unrated (reviewing a rush miss).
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

  useEffect(() => {
    service.puzzleStatus().then((s) => setCount(s.count), (e: unknown) => setError(String(e)));
    service.profile().then(setProfile, () => {});
    service.themes().then((t) => setThemes(filterableThemes(t)), () => {});
  }, [service]);

  const next = useCallback(
    async (rating: number) => {
      setError(null);
      setFinished(null);
      setDelta(null);
      try {
        setPuzzle(reviewId ? await service.getPuzzle(reviewId) : await service.nextPuzzle({ rating, theme: theme || undefined, mode: 'normal' }));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [service, theme, reviewId],
  );

  useEffect(() => {
    if (count && profile) void next(profile.rating);
    // Only when the database/profile first load, the theme changes, or the reviewed puzzle changes.
  }, [count, !!profile, theme, reviewId]);

  const onFinish = useCallback(
    (solved: boolean) => {
      setFinished(solved);
      if (reviewId || !puzzle) return;
      const before = profile?.rating ?? 1500;
      service.recordAttempt({ puzzleId: puzzle.id, mode: 'normal', solved }).then((p) => {
        setProfile(p);
        setDelta(ratingDelta(before, p.rating));
      }, (e: unknown) => setError(String(e)));
    },
    [service, puzzle, profile, reviewId],
  );

  const controller = usePuzzle(puzzle, onFinish);

  if (count === 0) {
    return (
      <main className="puzzles">
        <Nav active="puzzles" />
        <div className="card empty">
          <h2>Puzzles aren't set up yet</h2>
          <p>Import the Lichess puzzle database (a few hundred MB download, a few minutes to import):</p>
          <pre>bun run import-puzzles</pre>
          <p className="muted">Then restart the app.</p>
        </div>
      </main>
    );
  }

  const done = finished !== null;
  return (
    <main className="puzzles">
      <Nav active="puzzles" />
      <div className="puzzle-grid">
        <section className="board-col">
          <PuzzleBoard controller={controller} />
        </section>

        <section className="side">
          {reviewId ? (
            <div className="card">
              <div className="muted small">Reviewing a missed puzzle (unrated)</div>
              <Link to="/rush" className="button">
                ← Back to Rush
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
                <div className="muted small">
                  {profile.solved} / {profile.attempts} solved
                </div>
              )}
            </div>
          )}

          <div className={`card prompt feedback-${controller.feedback}`}>
            <p>{puzzlePrompt(controller.feedback, controller.player)}</p>
            {done && (
              <div className="actions">
                {!finished && !controller.showingSolution && <button onClick={controller.showSolution}>Show solution</button>}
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
