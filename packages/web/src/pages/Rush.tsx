import {
  RUSH_STRIKES,
  rushAnswer,
  rushQuit,
  rushResume,
  rushTargetRating,
  rushTick,
  rushTimeLeft,
  startRush,
  type Puzzle,
  type RushMode,
  type RushRun,
  type RushState,
} from '@app/core';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ClimbKeeper, ClimbRemoteContext, type ClimbRun } from '../climb-run.ts';
import { Nav } from '../components/Nav.tsx';
import { PastPuzzleGrid, PastPuzzleStrip, type PastPuzzle } from '../components/PastPuzzles.tsx';
import { PuzzleBoard, usePuzzle } from '../components/PuzzleBoard.tsx';
import { PuzzleExplorer } from '../components/PuzzleExplorer.tsx';
import { PuzzlesMissing } from '../components/PuzzlesMissing.tsx';
import { formatClock, RUSH_MODE_NAMES } from '../puzzle-viewmodel.ts';
import { Link } from '../router.tsx';
import { usePuzzleService } from '../service.ts';
import { formatWhen } from '../viewmodel.ts';

const MODES: RushMode[] = ['3min', '5min', 'survival'];
const NEXT_DELAY_SOLVED = 250;
const NEXT_DELAY_WRONG = 900;

type Stats = { best: Record<RushMode, number>; recent: RushRun[] };

type RunResult = { best: number; isBest: boolean };

/** The last finished run, so its puzzles are still there after trying one again on its own page. */
let lastRun: { run: RushState; past: PastPuzzle[]; result: RunResult | null } | null = null;

/** Opening the page continues the run left unfinished last time, here or on another device. */
export function Rush({ profileId }: { profileId: string }) {
  const remote = useContext(ClimbRemoteContext);
  const [loaded, setLoaded] = useState<{ keeper: ClimbKeeper; resumed: ClimbRun | null } | null>(null);
  const load = useCallback(() => {
    const keeper = new ClimbKeeper(profileId, remote);
    let live = true;
    void keeper.load().then((resumed) => live && setLoaded({ keeper, resumed }));
    return () => {
      live = false;
    };
  }, [profileId, remote]);
  useEffect(load, [load]);

  if (!loaded) return <main className="puzzles"><Nav active="rush" /></main>;
  return <Climb key={loaded.keeper.id} keeper={loaded.keeper} resumed={loaded.resumed} onTakenOver={load} />;
}

function Climb({ keeper, resumed, onTakenOver }: { keeper: ClimbKeeper; resumed: ClimbRun | null; onTakenOver: () => void }) {
  const service = usePuzzleService();
  const [count, setCount] = useState<number | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [run, setRun] = useState<RushState | null>(resumed?.run ?? lastRun?.run ?? null);
  /** Puzzles answered this run, in order. */
  const [past, setPast] = useState<PastPuzzle[]>(resumed?.past ?? lastRun?.past ?? []);
  /** A past puzzle open on the board. The run, and its clock, carry on. */
  const [open, setOpen] = useState<Puzzle | null>(null);
  const [puzzle, setPuzzle] = useState<Puzzle | null>(resumed?.puzzle ?? null);
  const [now, setNow] = useState(Date.now());
  const [result, setResult] = useState<RunResult | null>(resumed ? null : (lastRun?.result ?? null));
  const [error, setError] = useState<string | null>(null);
  const prefetched = useRef<Promise<Puzzle> | null>(null);
  const used = useRef<string[]>(resumed ? [...resumed.past.map((p) => p.puzzle.id), resumed.puzzle.id] : []);
  /** False once the player has left, so nothing still under way touches the paused run. */
  const here = useRef(true);
  const runRef = useRef<RushState | null>(null);
  runRef.current = run;
  useEffect(() => {
    if (run?.over) lastRun = { run, past, result };
  }, [run, past, result]);

  /** The unfinished run as it is now, if there is one to keep. */
  const unfinished = useRef<ClimbRun | null>(null);
  unfinished.current = run && !run.over && puzzle ? { run, past, puzzle } : null;
  /** When the page was hidden; the clock stands still until it's back. */
  const pausedAt = useRef<number | null>(null);
  /**
   * From hiding the page until it's known, back on it, that the run didn't go on elsewhere. Saving
   * then, for example as the next puzzle arrives, would take the run back from the other device.
   */
  const letGo = useRef(false);
  const save = useCallback(() => {
    if (unfinished.current && !letGo.current) keeper.save(unfinished.current);
  }, [keeper]);

  // Keep the run up to date, also as the player leaves.
  useEffect(() => {
    if (run?.over) keeper.over();
    else save();
  }, [keeper, save, run, past, puzzle]);
  useEffect(() => save, [save]);

  // A phone may close a hidden page without another word, so hiding it saves too. Meanwhile the run
  // may be continued on another device: then this page takes over from there.
  useEffect(() => {
    const changed = async () => {
      if (document.hidden) {
        if (!unfinished.current || pausedAt.current !== null) return;
        save();
        pausedAt.current = Date.now();
        letGo.current = true;
        return;
      }
      const since = pausedAt.current;
      pausedAt.current = null;
      const cur = runRef.current;
      if (since === null) return;
      if (!cur || cur.over) {
        letGo.current = false;
        return;
      }
      runRef.current = rushResume(cur, since, Date.now());
      setRun(runRef.current);
      if (await keeper.takenOver()) {
        unfinished.current = null;
        if (here.current) onTakenOver();
        return;
      }
      if (document.hidden) return; // hidden again meanwhile
      letGo.current = false;
      save();
    };
    const onChange = () => void changed();
    document.addEventListener('visibilitychange', onChange);
    window.addEventListener('pagehide', save);
    return () => {
      document.removeEventListener('visibilitychange', onChange);
      window.removeEventListener('pagehide', save);
    };
  }, [keeper, save, onTakenOver]);

  const loadStats = useCallback(() => service.rushStats().then(setStats, (e: unknown) => setError(String(e))), [service]);
  useEffect(() => {
    void loadStats();
    service.puzzleStatus().then((s) => setCount(s.count), (e: unknown) => setError(String(e)));
  }, [loadStats, service]);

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
      // Only one device records the score.
      if (await keeper.takenOver()) {
        lastRun = null;
        setRun(null);
        setPast([]);
        setOpen(null);
        setError('You continued this run on another device, so it doesn’t count here.');
        return;
      }
      keeper.end();
      try {
        setResult(await service.saveRushRun({ mode: final.mode, score: final.score, missed: final.missed }));
      } catch (e) {
        setError(String(e));
      }
      void loadStats();
    },
    [service, loadStats, keeper],
  );

  async function start(mode: RushMode) {
    setError(null);
    setResult(null);
    used.current = [];
    try {
      const first = await fetchFor(0);
      prefetched.current = fetchFor(1);
      const s = startRush(mode, Date.now());
      lastRun = null;
      setPast([]);
      setOpen(null);
      setRun(s);
      setPuzzle(first);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  // Clock.
  const ticking = !!run && !run.over && run.mode !== 'survival';
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      const cur = runRef.current;
      if (cur && !cur.over && pausedAt.current === null) {
        const ticked = rushTick(cur, t);
        if (ticked.over) void finish(ticked);
      }
    }, 200);
    return () => clearInterval(id);
  }, [ticking, finish]);

  /** Puts the next puzzle on the board. Does nothing once the run is over or the player has left. */
  const advance = useCallback(
    (state: RushState) => {
      if (!here.current || runRef.current?.over) return;
      (prefetched.current ?? fetchFor(state.index)).then(
        (p) => {
          if (!here.current) return;
          prefetched.current = fetchFor(state.index + 1);
          setPuzzle(p);
        },
        (e: unknown) => {
          if (!here.current) return;
          setError(e instanceof Error ? e.message : String(e));
          void finish(rushQuit(state));
        },
      );
    },
    [fetchFor, finish],
  );

  // A run left between two puzzles continues with the next one.
  const resumedRun = useRef(resumed);
  useEffect(() => {
    here.current = true;
    const state = resumedRun.current;
    resumedRun.current = null;
    if (state && state.past.at(-1)?.puzzle.id === state.puzzle.id) advance(state.run);
    return () => {
      here.current = false;
    };
  }, [advance]);

  function onFinish(solved: boolean) {
    const cur = runRef.current;
    if (!cur || cur.over || !puzzle) return;
    void service.recordAttempt({ puzzleId: puzzle.id, mode: 'rush', solved }).catch(() => {});
    const next = rushAnswer(cur, puzzle.id, solved, Date.now());
    setRun(next);
    if (next.index > cur.index) setPast((p) => [...p, { puzzle, solved }]);
    if (next.over) {
      setTimeout(() => void finish(next), NEXT_DELAY_WRONG);
      return;
    }
    setTimeout(() => advance(next), solved ? NEXT_DELAY_SOLVED : NEXT_DELAY_WRONG);
  }

  const controller = usePuzzle(run && !run.over ? puzzle : null, onFinish);

  // ---- Running ----
  if (run && !run.over) {
    const left = rushTimeLeft(run, now);
    const hud = (
      <>
            <div className="card rush-hud">
              <div>
                <div className="muted small">Score</div>
                <div className="big">{run.score}</div>
              </div>
              <div>
                <div className="muted small">{left === null ? 'No clock' : 'Time'}</div>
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
            {past.length > 0 && (
              <div className="card">
                <PastPuzzleStrip past={past} openId={open?.id} onOpen={setOpen} />
              </div>
            )}
      </>
    );
    if (open) {
      return (
        <main className="puzzles">
          <Nav active="rush" />
          <PuzzleExplorer key={open.id} puzzle={open}>
            {hud}
            <div className="card prompt">
              <p>Puzzle {past.findIndex((p) => p.puzzle.id === open.id) + 1}</p>
              {left !== null && <div className="muted small">The clock is still running.</div>}
              <div className="actions">
                <button className="primary" onClick={() => setOpen(null)}>
                  Back to the run
                </button>
              </div>
            </div>
          </PuzzleExplorer>
        </main>
      );
    }
    return (
      <main className="puzzles">
        <Nav active="rush" />
        <div className="puzzle-grid">
          <section className="board-col">
            <PuzzleBoard controller={controller} />
          </section>
          <section className="side">
            {hud}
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

  if (count === 0) {
    return (
      <main className="puzzles">
        <Nav active="rush" />
        <PuzzlesMissing />
      </main>
    );
  }

  // ---- A puzzle from the finished run ----
  if (run && open) {
    return (
      <main className="puzzles">
        <Nav active="rush" />
        <PuzzleExplorer key={open.id} puzzle={open}>
          <div className="card prompt">
            <p>
              Puzzle {past.findIndex((p) => p.puzzle.id === open.id) + 1} of {past.length}
            </p>
            <div className="actions">
              <button className="primary" onClick={() => setOpen(null)}>
                Back to results
              </button>
              <Link to={`/puzzles/review/${open.id}`} className="button">
                Try again
              </Link>
            </div>
          </div>
          <div className="card">
            <PastPuzzleStrip past={past} openId={open.id} onOpen={setOpen} />
          </div>
        </PuzzleExplorer>
      </main>
    );
  }

  // ---- Lobby, with the last run's result on top ----
  return (
    <main className="puzzles">
      <Nav active="rush" />
      {!run?.over && (
        <header className="rush-intro">
          <h1>Climb</h1>
          <p>Puzzles start easy and get harder. Three misses end the run. If you leave during a run, it waits for you here.</p>
        </header>
      )}
      {run?.over && (
        <div className="rush-result">
          <div className="muted">{RUSH_MODE_NAMES[run.mode]}</div>
          <div className="huge">{run.score}</div>
          {result?.isBest && run.score > 0 ? <div className="new-best">New best!</div> : result && <div className="muted">Best: {result.best}</div>}
          <div className="muted small">
            {run.endReason === 'time' ? 'Time is up.' : run.endReason === 'strikes' ? 'Three misses.' : 'Run ended.'}
          </div>
          {past.length > 0 && <PastPuzzleGrid past={past} onOpen={setOpen} />}
        </div>
      )}

      <div className="rush-columns">
        <div className="modes">
          {MODES.map((m) => (
            <button key={m} className="mode" onClick={() => void start(m)}>
              <span className="mode-name">{RUSH_MODE_NAMES[m]}</span>
              <span className="mode-best">
                {stats?.best[m] ? (
                  <>
                    <strong>{stats.best[m]}</strong> your best
                  </>
                ) : (
                  'No score yet'
                )}
              </span>
            </button>
          ))}
        </div>
      {stats && stats.recent.length > 0 && (
        <table className="games">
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
      </div>
      {error && <p className="error">{error}</p>}
    </main>
  );
}
