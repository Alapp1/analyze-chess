import { INITIAL_FEN, normalizeSaved, pgnFileName, playLine, playSan, sameContent, type PlayedMove, type SavedItem, savedToPgn } from '@app/core';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Board, type Arrow } from '../components/Board.tsx';
import { EngineLines } from '../components/EngineLines.tsx';
import { EvalBar } from '../components/EvalBar.tsx';
import { ExplorerCard } from '../components/ExplorerCard.tsx';
import { Icon } from '../components/Icon.tsx';
import { Nav } from '../components/Nav.tsx';
import { OpeningName } from '../components/OpeningName.tsx';
import { OpeningBrowser } from '../components/OpeningBrowser.tsx';
import { SaveDialog } from '../components/SaveDialog.tsx';
import { TheoryMoves } from '../components/TheoryMoves.tsx';
import { useExplorer, useLiveEval, useOpening, useOpeningBook, useOpeningTheory } from '../hooks.ts';
import { downloadText } from '../download.ts';
import { Link, navigate } from '../router.tsx';
import { useExplorerService, useSavedService } from '../service.ts';
import { defaultSavedName, evalBarText, evalText, lineAfterMove, lineRows, lineStartsWith, lineText, mainLineStart, whiteWin } from '../viewmodel.ts';

/** A saved position or line, opened for study. */
export function Study({ id }: { id: string }) {
  const service = useSavedService();
  const [item, setItem] = useState<SavedItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setItem(null);
    service.getSaved(id).then(setItem, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [id, service]);

  if (error) {
    return (
      <main className="study">
        <Nav active="saved" />
        <p className="error">{error}</p>
        <Link to="/saved" className="button">
          Back to saved
        </Link>
      </main>
    );
  }
  if (!item) return <main className="study"><Nav active="saved" /><p className="muted">Loading…</p></main>;
  return <Workbench key={item.id} item={item} onSaved={setItem} />;
}

/** A free board from the starting position (or a pasted FEN), with the engine. */
export function Explore() {
  return <Workbench item={null} mode="explore" />;
}

/** Openings: browse named lines and see how masters play them. */
export function Openings() {
  return <Workbench item={null} mode="openings" />;
}

/**
 * Board + engine for playing through lines. With `item`, edits a saved item; without, explores
 * from scratch and saves as a new item.
 */
function Workbench({ item, onSaved, mode = item ? 'study' : 'explore' }: { item: SavedItem | null; onSaved?: (item: SavedItem) => void; mode?: 'explore' | 'study' | 'openings' }) {
  const service = useSavedService();
  const initialFen = item?.startFen ?? new URLSearchParams(location.search).get('fen') ?? INITIAL_FEN;
  const [startFen, setStartFen] = useState(() => safeFen(initialFen) ?? INITIAL_FEN);
  const [line, setLine] = useState<PlayedMove[]>(() => (item?.moves.length ? playLine(item.startFen, item.moves) : []));
  const [cursor, setCursor] = useState(() => item?.moves.length ?? 0);
  const [flipped, setFlipped] = useState(false);
  const [dialog, setDialog] = useState<'save' | 'copy' | null>(null);
  const [fenInput, setFenInput] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const fen = cursor === 0 ? startFen : line[cursor - 1]!.fenAfter;
  const live = useLiveEval(fen);
  const opening = useOpening(startFen, line.slice(0, cursor));
  const theory = useOpeningTheory();
  const book = useOpeningBook();
  const theoryMoves = useMemo(() => theory?.next(fen) ?? [], [theory, fen]);
  const explorer = useExplorerService();
  const masters = useExplorer(fen);
  const [mainLineBusy, setMainLineBusy] = useState(false);
  /** Where the masters' main line begins in `line`; the moves before it are yours or the opening's. */
  const [mainFrom, setMainFrom] = useState<number | null>(null);

  const go = useCallback((c: number) => setCursor(Math.max(0, Math.min(line.length, c))), [line.length]);
  const onMove = useCallback(
    (uci: string) => {
      try {
        const r = lineAfterMove(startFen, line, cursor, uci);
        if (r.line !== line) setMainFrom(null);
        setLine(r.line);
        setCursor(r.cursor);
        setStatus(null);
      } catch {
        // illegal; the board resyncs
      }
    },
    [startFen, line, cursor],
  );
  const reset = (fenToUse: string) => {
    setStartFen(fenToUse);
    setLine([]);
    setMainFrom(null);
    setCursor(0);
    setStatus(null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || dialog) return;
      if (e.key === 'ArrowLeft') go(cursor - 1);
      else if (e.key === 'ArrowRight') go(cursor + 1);
      else if (e.key === 'ArrowUp' || e.key === 'Home') go(0);
      else if (e.key === 'ArrowDown' || e.key === 'End') go(line.length);
      else if (e.key === 'f') setFlipped((f) => !f);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, cursor, line.length, dialog]);

  const moves = line.map((m) => m.uci);
  const changed = item ? !sameContent(item, { startFen, moves }) : false;
  const kind = moves.length ? 'line' : 'position';
  const orientation = ((startFen.split(' ')[1] === 'b') !== flipped ? 'black' : 'white') as 'white' | 'black';
  const best = live.evaluation?.lines[0]?.moves[0];
  const arrows: Arrow[] = best ? [{ from: best.slice(0, 2), to: best.slice(2, 4), brush: 'blue' }] : [];
  const shown = line[cursor - 1];

  async function save(asNew: boolean, name: string, note: string) {
    const saved = await service.saveItem({
      ...(asNew || !item ? {} : { id: item.id }),
      kind,
      startFen,
      moves,
      name,
      note,
      source: item?.source,
    });
    if (asNew || !item) navigate(`/saved/${saved.id}`);
    else {
      onSaved?.(saved);
      setStatus('Saved.');
    }
  }

  /** Continues the line with the masters' main line; the board stays put so → steps through it. */
  async function loadMainLine() {
    setMainLineBusy(true);
    setStatus(null);
    try {
      const keep = mainLineStart(line.length, cursor, mainFrom);
      const from = keep === 0 ? startFen : line[keep - 1]!.fenAfter;
      const moves = await explorer.mainLine(from);
      if (moves.length === 0) return setStatus('Masters have no main line after these moves.');
      setLine([...line.slice(0, keep), ...playLine(from, moves)]);
      setMainFrom(mainFrom ?? keep);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setMainLineBusy(false);
    }
  }

  const boardCol = useRef<HTMLElement>(null);
  /** Loads a named line from the starting position, at move 0 so → steps through it. */
  const playOpening = useCallback((sans: string[]) => {
    const played = playSan(INITIAL_FEN, sans);
    setStartFen(INITIAL_FEN);
    setLine(played);
    setMainFrom(null);
    setCursor(0); // start at the beginning: step through it with →
    setStatus(null);
    // Where the page is one column (see .openings-grid in styles.css), the board is below the list: go down to it.
    if (matchMedia('(max-width: 800px)').matches) {
      boardCol.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  }, []);
  const isOnBoard = useCallback((sans: string[]) => startFen === INITIAL_FEN && lineStartsWith(line, sans), [startFen, line]);

  function revert() {
    if (!item) return;
    setStartFen(item.startFen);
    setLine(item.moves.length ? playLine(item.startFen, item.moves) : []);
    setMainFrom(null);
    setCursor(item.moves.length);
    setStatus(null);
  }

  function applyFen(e: FormEvent) {
    e.preventDefault();
    const f = safeFen(fenInput ?? '');
    if (!f) return setStatus('That FEN is not a legal position.');
    reset(f);
    setFenInput(null);
  }

  return (
    <main className={`study ${mode === 'openings' ? 'openings-page' : ''}`}>
      <Nav active={mode === 'openings' ? 'openings' : item ? 'saved' : 'explore'}>
        {item && (
          <Link to="/saved" className="button">
            All saved
          </Link>
        )}
      </Nav>
      <div className={mode === 'openings' ? 'openings-grid' : 'review-grid'}>
        {mode === 'openings' && theory && (
          <aside className="card openings-aside">
            <OpeningBrowser theory={theory} isActive={isOnBoard} onLoad={playOpening} />
          </aside>
        )}
        <section className="board-col" ref={boardCol}>
          <div className="board-row">
            <EvalBar win={whiteWin(live.evaluation)} text={evalBarText(live.evaluation)} title={evalText(live.evaluation)} orientation={orientation} />
            <Board fen={fen} orientation={orientation} lastMove={shown ? [shown.uci.slice(0, 2), shown.uci.slice(2, 4)] : undefined} arrows={arrows} onMove={onMove} />
          </div>
          <div className="board-controls">
            <button className="step" onClick={() => go(0)} title="Start (↑)"><Icon name="first" /></button>
            <button className="step" onClick={() => go(cursor - 1)} title="Back (←)"><Icon name="prev" /></button>
            <button className="step" onClick={() => go(cursor + 1)} title="Forward (→)"><Icon name="next" /></button>
            <button className="step" onClick={() => go(line.length)} title="End (↓)"><Icon name="last" /></button>
            <button onClick={() => setFlipped((f) => !f)} title="Flip board (f)"><Icon name="flip" /> Flip</button>
          </div>
        </section>

        <section className="side">
          <div className="card study-head">
            {item ? (
              <>
                <div className="saved-head">
                  <span className={`kind ${kind}`}>{kind === 'line' ? 'Line' : 'Position'}</span>
                  <strong className="saved-name">{item.name || 'Untitled'}</strong>
                </div>
                {item.note && <p className="saved-note full">{item.note}</p>}
                {item.source && (
                  <Link to={`/game/${encodeURIComponent(item.source.gameId)}?ply=${item.source.ply}`} className="muted small">
                    From {item.source.title || 'a game'}
                  </Link>
                )}
              </>
            ) : (
              <strong className="saved-name">{mode === 'openings' ? 'Openings' : 'Explore'}</strong>
            )}
            <OpeningName opening={opening} placeholder={cursor === 0 && startFen === INITIAL_FEN ? 'Starting position' : ''} />
            <div className="actions">
              {item ? (
                <>
                  <button className={changed ? 'primary' : ''} onClick={() => setDialog('save')}>
                    {changed ? 'Save changes' : 'Edit name & note'}
                  </button>
                  {changed && <button onClick={() => setDialog('copy')}>Save as new</button>}
                  <button onClick={() => downloadText(pgnFileName(item.name), savedToPgn({ ...item, startFen, moves }))} title="Download what's on the board as a PGN file">
                    Export PGN
                  </button>
                  {changed && (
                    <button className="link" onClick={revert}>
                      Revert
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button className="primary" onClick={() => setDialog('save')}>
                    {moves.length ? 'Save line' : 'Save position'}
                  </button>
                  {mode === 'explore' && <button onClick={() => setFenInput(fenInput === null ? '' : null)}>Set up position</button>}
                  {(moves.length > 0 || startFen !== INITIAL_FEN) && (
                    <button className="link" onClick={() => reset(INITIAL_FEN)}>
                      Reset
                    </button>
                  )}
                </>
              )}
            </div>
            {fenInput !== null && (
              <form className="fen-form" onSubmit={applyFen}>
                <input value={fenInput} onChange={(e) => setFenInput(e.target.value)} placeholder="Paste a FEN" autoFocus />
                <button type="submit">Use</button>
              </form>
            )}
            {status && <div className="muted small">{status}</div>}
          </div>

          {mode !== 'openings' && (
            <EngineLines
              evaluation={live.evaluation}
              status={live.evaluation ? `depth ${live.evaluation.lines[0]?.depth ?? 0}${live.final ? '' : ' · thinking…'}` : 'thinking…'}
              onPlay={onMove}
            />
          )}

          {line.length > 0 && (
          <div className="card moves line-moves-card">
              <>
              <div className="move-row move-head">
                <span />
                <span>White</span>
                <span>Black</span>
              </div>
              {lineRows(line).map((r) => (
                <div key={r.number} className="move-row">
                  <span className="num muted">{r.number}.</span>
                  {[r.white, r.black].map((c, i) =>
                    c ? (
                      <button key={i} className={`move ${c.cursor === cursor ? 'active' : ''}`} onClick={() => go(c.cursor)}>
                        <span className="san">{c.san}</span>
                      </button>
                    ) : (
                      <span key={i} className="move muted">…</span>
                    ),
                  )}
                </div>
              ))}
              </>
          </div>
          )}

          <ExplorerCard result={masters.result} error={masters.error} loading={masters.loading} onPlay={onMove} onMainLine={() => void loadMainLine()} mainLineBusy={mainLineBusy} />

          {mode === 'openings' && theory && <TheoryMoves moves={theoryMoves} inBook={!!book?.isBook(fen)} onPlay={onMove} />}
        </section>
      </div>

      {dialog && (
        <SaveDialog
          title={dialog === 'copy' ? 'Save as a new item' : item ? (changed ? 'Save changes' : 'Edit') : moves.length ? 'Save line' : 'Save position'}
          initialName={dialog === 'copy' ? `${item?.name ?? ''} (copy)` : (item?.name ?? (opening?.name ?? defaultSavedName(kind, line)))}
          initialNote={item?.note ?? ''}
          preview={line.length ? lineText(line, 12) : undefined}
          onSave={(name, note) => save(dialog === 'copy', name, note)}
          onClose={() => setDialog(null)}
        />
      )}
    </main>
  );
}

/** The FEN normalized if it's a legal position, else null. */
function safeFen(fen: string): string | null {
  try {
    return normalizeSaved({ kind: 'position', startFen: fen, moves: [] }).startFen;
  } catch {
    return null;
  }
}
