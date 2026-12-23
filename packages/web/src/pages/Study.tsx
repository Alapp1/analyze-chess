import { INITIAL_FEN, normalizeSaved, playLine, sameContent, type PlayedMove, type SavedItem } from '@app/core';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Board, type Arrow } from '../components/Board.tsx';
import { EngineLines } from '../components/EngineLines.tsx';
import { EvalBar } from '../components/EvalBar.tsx';
import { Nav } from '../components/Nav.tsx';
import { OpeningName } from '../components/OpeningName.tsx';
import { SaveDialog } from '../components/SaveDialog.tsx';
import { useLiveEval, useOpening } from '../hooks.ts';
import { Link, navigate } from '../router.tsx';
import { useSavedService } from '../service.ts';
import { defaultSavedName, evalText, explorationMoveText, lineAfterMove, lineText, whiteWin } from '../viewmodel.ts';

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
          ← Saved
        </Link>
      </main>
    );
  }
  if (!item) return <main className="study"><Nav active="saved" /><p className="muted">Loading…</p></main>;
  return <Workbench key={item.id} item={item} onSaved={setItem} />;
}

/** A free board from the starting position (or a pasted FEN), with the engine. */
export function Explore() {
  return <Workbench item={null} />;
}

/**
 * Board + engine for playing through lines. With `item`, edits a saved item; without, explores
 * from scratch and saves as a new item.
 */
function Workbench({ item, onSaved }: { item: SavedItem | null; onSaved?: (item: SavedItem) => void }) {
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
  const opening = useOpening([startFen, ...line.slice(0, cursor).map((m) => m.fenAfter)]);

  const go = useCallback((c: number) => setCursor(Math.max(0, Math.min(line.length, c))), [line.length]);
  const onMove = useCallback(
    (uci: string) => {
      try {
        const r = lineAfterMove(startFen, line, cursor, uci);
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

  function revert() {
    if (!item) return;
    setStartFen(item.startFen);
    setLine(item.moves.length ? playLine(item.startFen, item.moves) : []);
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
    <main className="study">
      <Nav active={item ? 'saved' : 'explore'}>
        {item && (
          <Link to="/saved" className="button">
            ← All saved
          </Link>
        )}
      </Nav>
      <div className="review-grid">
        <section className="board-col">
          <div className="board-row">
            <EvalBar win={whiteWin(live.evaluation)} text={evalText(live.evaluation)} orientation={orientation} />
            <Board fen={fen} orientation={orientation} lastMove={shown ? [shown.uci.slice(0, 2), shown.uci.slice(2, 4)] : undefined} arrows={arrows} onMove={onMove} />
          </div>
          <div className="nav">
            <button onClick={() => go(0)} title="Start (↑)">⏮</button>
            <button onClick={() => go(cursor - 1)} title="Back (←)">◀</button>
            <button onClick={() => go(cursor + 1)} title="Forward (→)">▶</button>
            <button onClick={() => go(line.length)} title="End (↓)">⏭</button>
            <button onClick={() => setFlipped((f) => !f)} title="Flip board (f)">⇅ Flip</button>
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
                    From {item.source.title || 'a game'} ↗
                  </Link>
                )}
              </>
            ) : (
              <strong className="saved-name">Explore</strong>
            )}
            <OpeningName opening={opening} placeholder={cursor === 0 && startFen === INITIAL_FEN ? 'Starting position' : ''} />
            <div className="actions">
              {item ? (
                <>
                  <button className={changed ? 'primary' : ''} onClick={() => setDialog('save')}>
                    {changed ? 'Save changes' : 'Edit name & note'}
                  </button>
                  {changed && <button onClick={() => setDialog('copy')}>Save as new</button>}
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
                  <button onClick={() => setFenInput(fenInput === null ? '' : null)}>Set up position</button>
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

          <EngineLines
            evaluation={live.evaluation}
            status={live.evaluation ? `depth ${live.evaluation.lines[0]?.depth ?? 0}${live.final ? '' : ' · thinking…'}` : 'thinking…'}
            onPlay={onMove}
          />

          <div className="card moves line-moves-card">
            {line.length === 0 ? (
              <p className="muted small">Move a piece to start a line. The engine follows every position.</p>
            ) : (
              <p className="explore-line">
                <button className={`move inline ${cursor === 0 ? 'active' : ''}`} onClick={() => go(0)}>
                  Start
                </button>
                {line.map((m, i) => (
                  <button key={i} className={`move inline ${i === cursor - 1 ? 'active' : ''}`} onClick={() => go(i + 1)}>
                    {explorationMoveText(m, i)}
                  </button>
                ))}
              </p>
            )}
          </div>
        </section>
      </div>

      {dialog && (
        <SaveDialog
          title={dialog === 'copy' ? 'Save as a new item' : item ? (changed ? 'Save changes' : 'Edit') : moves.length ? 'Save line' : 'Save position'}
          initialName={dialog === 'copy' ? `${item?.name ?? ''} (copy)` : (item?.name ?? (opening ? `${opening.name}${moves.length ? `: ${lineText(line, 3)}` : ''}` : defaultSavedName(kind, line)))}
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
