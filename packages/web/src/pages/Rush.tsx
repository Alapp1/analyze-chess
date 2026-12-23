import {
  RUSH_STRIKES,
  rushAnswer,
  rushQuit,
  rushTargetRating,
  rushTick,
  rushTimeLeft,
  startRush,
  type Puzzle,
  type RushMode,
  type RushRun,
  type RushState,
} from '@app/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Nav } from '../components/Nav.tsx';
import { PuzzleBoard, usePuzzle } from '../components/PuzzleBoard.tsx';
import { formatClock, RUSH_MODE_NAMES } from '../puzzle-viewmodel.ts';
import { Link } from '../router.tsx';
import { usePuzzleService } from '../service.ts';
import { formatWhen } from '../viewmodel.ts';

const MODES: RushMode[] = ['3min', '5min', 'survival'];
const NEXT_DELAY_SOLVED = 250;
const NEXT_DELAY_WRONG = 900;

type Stats = { best: Record<RushMode, number>; recent: RushRun[] };

export function Rush() {
  const service = usePuzzleService();
  const [stats, setStats] = useState<Stats | null>(null);
  const [run, setRun] = useState<RushState | null>(null);
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [now, setNow] = useState(Date.now());
  const [result, setResult] = useState<{ best: number; isBest: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const prefetched = useRef<Promise<Puzzle> | null>(null);
  const used = useRef<string[]>([]);
  const runRef = useRef<RushState | null>(null);
  runRef.current = run;

  const loadStats = useCallback(() => service.rushStats().then(setStats, (e: unknown) => setError(String(e))), [service]);
  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const fetchFor = useCallback(
    (index: number) => {
      const p = service.nextPuzzle({ rating: rushTargetRating({ index }), mode: 'rush', exclude: used.current });
      p.then((x) => used.current.push(x.id), () => {});
      return p;
    },
    [service],
  );

  const finish = useCallback(
    async (final: RushState) => {
      setRun(final);
      setPuzzle(null);
      try {
        setResult(await service.saveRushRun({ mode: final.mode, score: final.score, missed: final.missed }));
      } catch (e) {
        setError(String(e));
      }
      void loadStats();
    },
    [service, loadStats],
  );

  async function start(mode: RushMode) {
    setError(null);
    setResult(null);
    used.current = [];
    try {
      const first = await fetchFor(0);
      prefetched.current = fetchFor(1);
      const s = startRush(mode, Date.now());
      setRun(s);
      setPuzzle(first);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  // Clock.
  useEffect(() => {
    if (!run || run.over || run.mode === 'survival') return;
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      const cur = runRef.current;
      if (cur && !cur.over) {
        const ticked = rushTick(cur, t);
        if (ticked.over) void finish(ticked);
      }
    }, 200);
    return () => clearInterval(id);
  }, [run?.startedAt, run?.over, finish]);

  const onFinish = useCallback(
    (solved: boolean) => {
      const cur = runRef.current;
      if (!cur || cur.over || !puzzle) return;
      void service.recordAttempt({ puzzleId: puzzle.id, mode: 'rush', solved }).catch(() => {});
      const next = rushAnswer(cur, puzzle.id, solved, Date.now());
      setRun(next);
      if (next.over) {
        setTimeout(() => void finish(next), NEXT_DELAY_WRONG);
        return;
      }
      setTimeout(async () => {
        if (runRef.current?.over) return;
        try {
          const p = await (prefetched.current ?? fetchFor(next.index));
          prefetched.current = fetchFor(next.index + 1);
          setPuzzle(p);
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
          void finish(rushQuit(next));
        }
      }, solved ? NEXT_DELAY_SOLVED : NEXT_DELAY_WRONG);
    },
    [puzzle, service, finish, fetchFor],
  );

  const controller = usePuzzle(run && !run.over ? puzzle : null, onFinish);

  // ---- Running ----
  if (run && !run.over) {
    const left = rushTimeLeft(run, now);
    return (
      <main className="puzzles">
        <Nav active="rush" />
        <div className="puzzle-grid">
          <section className="board-col">
            <PuzzleBoard controller={controller} />
          </section>
          <section className="side">
            <div className="card rush-hud">
              <div>
                <div className="muted small">Score</div>
                <div className="big">{run.score}</div>
              </div>
              <div>
                <div className="muted small">{left === null ? 'Survival' : 'Time'}</div>
                <div className={`big ${left !== null && left < 15_000 ? 'low' : ''}`}>{left === null ? '∞' : formatClock(left)}</div>
              </div>
            </div>
            <div className="card strikes" aria-label={`${run.strikes} of ${RUSH_STRIKES} strikes`}>
              {Array.from({ length: RUSH_STRIKES }, (_, i) => (
                <span key={i} className={`strike ${i < run.strikes ? 'hit' : ''}`}>
                  ✗
                </span>
              ))}
            </div>
            <div className={`card prompt feedback-${controller.feedback}`}>
              <p>
                {controller.feedback === 'wrong'
                  ? 'Missed!'
                  : controller.feedback === 'loading'
                    ? 'Next puzzle…'
                    : `${controller.player === 'white' ? 'White' : 'Black'} to move`}
              </p>
            </div>
            <button onClick={() => void finish(rushQuit(run))}>End run</button>
            {error && <p className="error">{error}</p>}
          </section>
        </div>
      </main>
    );
  }

  // ---- Lobby, with the last run's result on top ----
  return (
    <main className="puzzles rush-lobby">
      <Nav active="rush" />
      {run?.over && (
        <div className="card rush-result">
          <div className="muted">{RUSH_MODE_NAMES[run.mode]}</div>
          <div className="huge">{run.score}</div>
          {result?.isBest && run.score > 0 ? <div className="new-best">New best!</div> : result && <div className="muted">Best: {result.best}</div>}
          <div className="muted small">
            {run.endReason === 'time' ? 'Time is up.' : run.endReason === 'strikes' ? 'Three strikes.' : 'Run ended.'}
          </div>
          {run.missed.length > 0 && (
            <div className="missed">
              <div className="muted small">Missed puzzles. Review them, unrated:</div>
              {run.missed.map((id, i) => (
                <Link key={id} to={`/puzzles/review/${id}`} className="chip">
                  Puzzle {i + 1}
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="modes">
        {MODES.map((m) => (
          <button key={m} className="card mode" onClick={() => void start(m)}>
            <div className="mode-name">{RUSH_MODE_NAMES[m]}</div>
            <div className="muted small">{m === 'survival' ? 'No clock. Three strikes and you’re out.' : 'Three strikes and you’re out.'}</div>
            <div className="mode-best">
              Best <strong>{stats?.best[m] ?? 0}</strong>
            </div>
          </button>
        ))}
      </div>
      {error && <p className="error">{error}</p>}

      {stats && stats.recent.length > 0 && (
        <table className="games recent-runs">
          <thead>
            <tr>
              <th>When</th>
              <th>Mode</th>
              <th className="num">Score</th>
            </tr>
          </thead>
          <tbody>
            {stats.recent.map((r) => (
              <tr key={r.id}>
                <td>{formatWhen(r.createdAt, now)}</td>
                <td className="muted">{RUSH_MODE_NAMES[r.mode]}</td>
                <td className="num">{r.score}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
