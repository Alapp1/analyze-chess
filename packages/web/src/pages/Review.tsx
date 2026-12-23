import { colorOf, deepOpeningAt, type Color, type GameAnalysis, type GameView, type LabeledMove, type PositionEval } from '@app/core';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Board, type Arrow } from '../components/Board.tsx';
import { EngineLines } from '../components/EngineLines.tsx';
import { EvalBar } from '../components/EvalBar.tsx';
import { Icon } from '../components/Icon.tsx';
import { EvalGraph } from '../components/EvalGraph.tsx';
import { LabelGlyph } from '../components/LabelGlyph.tsx';
import { SaveDialog } from '../components/SaveDialog.tsx';
import { OpeningName } from '../components/OpeningName.tsx';
import { useLiveEval, useOpeningBook } from '../hooks.ts';
import { Link } from '../router.tsx';
import { useSavedService, useService } from '../service.ts';
import {
  applyBoardMove,
  bestLineBefore,
  betterMoveArrow,
  defaultSavedName,
  fenAt,
  gameTitle,
  lineText,
  evalBarText,
  evalText,
  explorationMoveText,
  formatAccuracy,
  LABEL_META,
  LABEL_ORDER,
  labelCounts,
  lastMoveAt,
  moveComment,
  moveRows,
  progressText,
  shownFen,
  stepExploration,
  whiteWin,
  type Exploration,
  type MoveCell,
} from '../viewmodel.ts';

export function Review({ id, username }: { id: string; username: string }) {
  const service = useService();
  const [view, setView] = useState<GameView | null>(null);
  const [analysis, setAnalysis] = useState<GameAnalysis | null>(null);
  const [labels, setLabels] = useState<LabeledMove[]>([]);
  const [positions, setPositions] = useState<(PositionEval | undefined)[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number; phase?: 'quick' | 'full' | 'refining' } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ply, setPly] = useState(0);
  const [exploration, setExploration] = useState<Exploration | null>(null);
  const [saving, setSaving] = useState<'position' | 'line' | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const savedService = useSavedService();

  useEffect(() => {
    let cancelled = false;
    setView(null);
    setAnalysis(null);
    setLabels([]);
    setPositions([]);
    setProgress(null);
    setPly(0);
    setExploration(null);
    service.openGame(id).then(
      (v) => {
        if (cancelled) return;
        setView(v);
        setAnalysis(v.analysis);
        setLabels(v.analysis?.moves ?? v.partial);
        setPositions(v.analysis?.positions ?? v.partialPositions);
        // Saved items link back with ?ply=N to open the game at that move.
        const startPly = Number(new URLSearchParams(location.search).get('ply'));
        if (Number.isInteger(startPly) && startPly > 0) setPly(Math.min(startPly, v.game.moves.length));
        if (v.status.state === 'queued' || v.status.state === 'running') setProgress({ done: v.status.done, total: v.status.total, phase: v.status.phase });
        if (v.status.state === 'error') setError(v.status.message);
      },
      (err: unknown) => !cancelled && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [id, service]);

  useEffect(
    () =>
      service.subscribe((e) => {
        if (e.gameId !== id) return;
        if (e.type === 'progress') {
          setLabels(e.moves);
          setPositions((prev) => {
            const next = prev.slice();
            next[e.index] = e.position;
            return next;
          });
          setProgress({ done: e.done, total: e.total, phase: e.phase });
        } else if (e.type === 'provisional') {
          setAnalysis(e.analysis);
          setLabels(e.analysis.moves);
          setPositions(e.analysis.positions);
          setProgress((p) => ({ done: 0, total: p?.total ?? e.analysis.positions.length, phase: 'refining' }));
        } else if (e.type === 'done') {
          setAnalysis(e.analysis);
          setLabels(e.analysis.moves);
          setPositions(e.analysis.positions);
          setProgress(null);
        } else if (e.status.state === 'error') {
          setError(e.status.message);
          setProgress(null);
        }
      }),
    [id, service],
  );

  const total = view?.game.moves.length ?? 0;
  const goGame = useCallback(
    (p: number) => {
      setExploration(null);
      setPly(Math.max(0, Math.min(total, p)));
    },
    [total],
  );
  const step = useCallback(
    (delta: number) => {
      if (exploration) {
        const next = stepExploration(exploration, delta);
        if (next) setExploration(next);
        else goGame(exploration.basePly);
      } else goGame(ply + delta);
    },
    [exploration, goGame, ply],
  );

  const onBoardMove = useCallback(
    (uci: string) => {
      if (!view) return;
      try {
        const r = applyBoardMove(view.game, ply, exploration, uci);
        if (r.kind === 'game') goGame(r.ply);
        else {
          setPly(r.exploration.basePly);
          setExploration(r.exploration);
        }
      } catch {
        // Illegal move from a stale board state; the board resyncs on the next render.
      }
    },
    [view, ply, exploration, goGame],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowUp' || e.key === 'Home') goGame(0);
      else if (e.key === 'ArrowDown' || e.key === 'End') goGame(total);
      else if (e.key === 'Escape' && exploration) goGame(exploration.basePly);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, goGame, total, exploration]);

  const rows = useMemo(() => (view ? moveRows(view.game, labels) : []), [view, labels]);
  const fen = view ? shownFen(view.game, ply, exploration) : null;
  const live = useLiveEval(exploration && exploration.cursor > 0 ? fen : null);
  const openingBook = useOpeningBook();

  if (error && !view) return <main className="review"><p className="error">{error}</p></main>;
  if (!view || !fen) return <main className="review"><p className="muted">Loading game…</p></main>;

  const { summary, game } = view;
  const myColor: Color = colorOf(summary, username) ?? 'white';
  const oppColor: Color = myColor === 'white' ? 'black' : 'white';
  const exploring = !!exploration && exploration.cursor > 0;
  const current = exploring ? undefined : labels.find((l) => l.ply === ply);
  const accuracy = analysis?.accuracy;
  const counts = analysis ? labelCounts(analysis.moves) : null;

  // What the engine says about the position on the board.
  const shownEval = exploring ? live.evaluation : positions[ply];
  const arrows: Arrow[] = [];
  if (exploring) {
    const best = live.evaluation?.lines[0]?.moves[0];
    if (best) arrows.push({ from: best.slice(0, 2), to: best.slice(2, 4), brush: 'blue' });
  } else {
    const better = betterMoveArrow(current);
    if (better) arrows.push({ from: better[0], to: better[1], brush: 'green' });
  }
  const exploredMove = exploring ? exploration!.line[exploration!.cursor - 1]! : null;
  const lastMove: [string, string] | undefined = exploredMove
    ? [exploredMove.uci.slice(0, 2), exploredMove.uci.slice(2, 4)]
    : lastMoveAt(game, ply);
  const linesStatus = exploring
    ? live.evaluation
      ? `depth ${live.evaluation.lines[0]?.depth ?? 0}${live.final ? '' : ' · thinking…'}`
      : 'thinking…'
    : shownEval
      ? `depth ${shownEval.lines[0]?.depth ?? '—'}`
      : progress
        ? 'not analyzed yet'
        : undefined;

  // Opening at the position on the board: the game up to here, plus any explored moves.
  const basePly = exploration ? exploration.basePly : ply;
  const openingMoves = [...game.moves.slice(0, basePly), ...(exploring ? exploration!.line.slice(0, exploration!.cursor) : [])];
  const followed = openingBook ? deepOpeningAt(openingBook, game.startFen, openingMoves) : null;
  // chess.com's name for the game once the board reaches the position it describes (unless our
  // book goes deeper there).
  const source = view.opening;
  const useSource = !exploring && source?.ply !== undefined && basePly >= source.ply && (followed?.ply ?? 0) <= source.ply;
  const opening = useSource ? source : followed;

  // The engine's line behind the green arrow: what should have been played instead.
  const bestLine = !exploring && betterMoveArrow(current) ? bestLineBefore(game, positions, ply) : [];

  const title = gameTitle(summary[oppColor].username, summary.endTime, Date.now());
  async function saveItem(name: string, note: string) {
    const isLine = saving === 'line' && exploration;
    const saved = await savedService.saveItem({
      kind: isLine ? 'line' : 'position',
      startFen: isLine ? fenAt(game, exploration.basePly) : fen!,
      moves: isLine ? exploration.line.map((m) => m.uci) : [],
      name,
      note,
      source: { gameId: summary.id, ply: exploration ? exploration.basePly : ply, title },
    });
    setSavedId(saved.id);
  }

  const player = (c: Color) => (
    <div className="player-bar">
      <span className={`dot ${c}`} />
      <strong>{summary[c].username}</strong> <span className="muted">({summary[c].rating || '?'})</span>
    </div>
  );

  const cell = (c: MoveCell | undefined) =>
    c ? (
      <button className={`move ${c.ply === ply && !exploring ? 'active' : ''}`} onClick={() => goGame(c.ply)}>
        {c.label && (
          <span className="glyph" style={{ background: LABEL_META[c.label].color }} title={LABEL_META[c.label].text}>
            <LabelGlyph label={c.label} />
          </span>
        )}
        {c.san}
      </button>
    ) : (
      <span />
    );

  return (
    <main className="review">
      <header className="topbar">
        <Link to="/" className="button icon-button" title="Home" ariaLabel="Home">
          <Icon name="home" />
        </Link>
        <Link to="/games" className="button">
          ← Games
        </Link>
        <span className="muted">
          {summary.timeClass} · {new Date(summary.endTime).toLocaleString()}
        </span>
        <OpeningName opening={opening} />
        <span className="spacer" />
        {summary.url && (
          <a href={summary.url} target="_blank" rel="noreferrer" className="muted">
            View on chess.com ↗
          </a>
        )}
      </header>

      <div className="review-grid">
        <section className="board-col">
          {player(oppColor)}
          <div className="board-row">
            <EvalBar win={whiteWin(shownEval)} text={evalBarText(shownEval)} title={evalText(shownEval)} orientation={myColor} />
            <Board fen={fen} orientation={myColor} lastMove={lastMove} label={current?.label} arrows={arrows} onMove={onBoardMove} />
          </div>
          {player(myColor)}
          <div className="nav">
            <button onClick={() => goGame(0)} title="Start (↑)">⏮</button>
            <button onClick={() => step(-1)} title="Back (←)">◀</button>
            <button onClick={() => step(1)} title="Forward (→)">▶</button>
            <button onClick={() => goGame(total)} title="End (↓)">⏭</button>
            <button className="save-btn" onClick={() => setSaving('position')} title="Save this position">
              ☆ Save position
            </button>
          </div>
          {savedId && (
            <div className="saved-toast">
              Saved. <Link to={`/saved/${savedId}`}>Open it</Link> · <Link to="/saved">All saved</Link>
              <button className="link" onClick={() => setSavedId(null)}>
                Dismiss
              </button>
            </div>
          )}
          <EvalGraph positions={positions.length ? Array.from({ length: total + 1 }, (_, i) => positions[i]) : []} moves={labels} ply={ply} onSelect={goGame} />
        </section>

        <section className="side">
          <div className="card accuracy">
            {([myColor, oppColor] as Color[]).map((c) => (
              <div key={c}>
                <div className="muted small">{summary[c].username}</div>
                <div className="big">{accuracy ? formatAccuracy(accuracy[c]) : '…'}</div>
                {summary.sourceAccuracy && <div className="muted small">chess.com {formatAccuracy(summary.sourceAccuracy[c])}</div>}
              </div>
            ))}
          </div>

          {progress && (
            <div
              className="progress"
              title={progress.phase === 'refining' ? 'A quick first pass is showing. The full analysis is running and may change a few labels and the accuracy slightly.' : 'Analysis progress'}
            >
              <div style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
              <span>{progressText(progress)}</span>
            </div>
          )}
          {error && <p className="error">{error}</p>}

          {exploring ? (
            <div className="card comment exploring">
              <div className="explore-head">
                <strong>Exploring</strong>
                <span className="explore-actions">
                  <button className="primary" onClick={() => setSaving('line')} title="Save this line">
                    Save line
                  </button>
                  <button onClick={() => goGame(exploration!.basePly)} title="Back to the game (Esc)">
                    Back to game
                  </button>
                </span>
              </div>
              <p className="explore-line">
                {exploration!.line.map((m, i) => (
                  <button
                    key={i}
                    className={`move inline ${i === exploration!.cursor - 1 ? 'active' : ''}`}
                    onClick={() => setExploration({ ...exploration!, cursor: i + 1 })}
                  >
                    {explorationMoveText(m, i)}
                  </button>
                ))}
              </p>
            </div>
          ) : (
            <div className="card comment">
              {current ? (
                <>
                  <span className="label-pill" style={{ background: LABEL_META[current.label].color }}>
                    <span className="pill-glyph">
                      <LabelGlyph label={current.label} />
                    </span>
                    {LABEL_META[current.label].text}
                  </span>
                  <p>{moveComment(current)}</p>
                  {bestLine.length > 0 && (
                    <div className="best-line">
                      <span className="muted small">Best line</span>
                      <span className="best-line-moves">{lineText(bestLine, 8)}</span>
                      <button
                        onClick={() => {
                          setPly(ply - 1);
                          setExploration({ basePly: ply - 1, line: bestLine, cursor: 1 });
                        }}
                        title="Play through the best line on the board"
                      >
                        Explore
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <p className="muted">
                  {ply === 0 ? 'Starting position. Use ← → to step through, or move a piece to explore.' : 'Analyzing this move…'}
                </p>
              )}
            </div>
          )}

          <EngineLines evaluation={shownEval} status={linesStatus} onPlay={onBoardMove} />

          <div className="card moves">
            {rows.map((r) => (
              <div key={`${r.number}-${r.white?.ply ?? r.black?.ply}`} className="move-row">
                <span className="num muted">{r.number}.</span>
                {cell(r.white)}
                {cell(r.black)}
              </div>
            ))}
          </div>

          {counts && (
            <table className="card counts">
              <thead>
                <tr>
                  <th />
                  <th>{summary[myColor].username}</th>
                  <th>{summary[oppColor].username}</th>
                </tr>
              </thead>
              <tbody>
                {LABEL_ORDER.filter((l) => counts[l].white + counts[l].black > 0).map((l) => (
                  <tr key={l}>
                    <td style={{ color: LABEL_META[l].color }}>
                      <span className="count-glyph" style={{ background: LABEL_META[l].color }}>
                        <LabelGlyph label={l} />
                      </span>
                      {LABEL_META[l].text}
                    </td>
                    <td className="num">{counts[l][myColor]}</td>
                    <td className="num">{counts[l][oppColor]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
      {saving && (
        <SaveDialog
          title={saving === 'line' ? 'Save line' : 'Save position'}
          initialName={defaultSavedName(saving, saving === 'line' && exploration ? exploration.line : [], title)}
          preview={saving === 'line' && exploration ? lineText(exploration.line, 12) : undefined}
          onSave={saveItem}
          onClose={() => setSaving(null)}
        />
      )}
    </main>
  );
}
