import { playLine, savedEndFen, type SavedItem } from '@app/core';
import { Chessground } from 'chessground';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Nav } from '../components/Nav.tsx';
import { Link, navigate } from '../router.tsx';
import { useSavedService } from '../service.ts';
import { formatWhen, lineText } from '../viewmodel.ts';

/** A small static board showing where the item ends. */
function MiniBoard({ fen, orientation }: { fen: string; orientation: 'white' | 'black' }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const cg = Chessground(el.current!, { fen, orientation, viewOnly: true, coordinates: false, drawable: { enabled: false } });
    return () => cg.destroy();
  }, [fen, orientation]);
  return <div ref={el} className="mini-board" />;
}

export function Saved() {
  const service = useSavedService();
  const [items, setItems] = useState<SavedItem[] | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    service.listSaved().then(setItems, (e: unknown) => setError(String(e)));
  }, [service]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!items || !q) return items;
    return items.filter((i) => `${i.name} ${i.note} ${i.source?.title ?? ''}`.toLowerCase().includes(q));
  }, [items, query]);

  async function remove(item: SavedItem) {
    if (!confirm(`Delete "${item.name || 'Untitled'}"?`)) return;
    try {
      await service.deleteSaved(item.id);
      setItems((prev) => prev?.filter((i) => i.id !== item.id) ?? prev);
    } catch (e) {
      setError(String(e));
    }
  }

  const now = Date.now();
  return (
    <main className="saved">
      <Nav active="saved">
        {items && items.length > 0 && <input className="search" placeholder="Search saved…" value={query} onChange={(e) => setQuery(e.target.value)} />}
      </Nav>
      {error && <p className="error">{error}</p>}
      {!items && !error && <p className="muted">Loading…</p>}
      {items?.length === 0 && (
        <div className="card empty">
          <h2>Nothing saved yet</h2>
          <p>
            While reviewing a game, use <strong>Save position</strong>, or play your own moves and use <strong>Save line</strong>.
          </p>
        </div>
      )}
      {shown && shown.length === 0 && items!.length > 0 && <p className="muted">No saved items match "{query}".</p>}
      <div className="saved-grid">
        {shown?.map((item) => {
          const line = item.moves.length ? playLine(item.startFen, item.moves) : [];
          const turn = item.startFen.split(' ')[1] === 'b' ? 'black' : 'white';
          return (
            <article key={item.id} className="card saved-card" onClick={() => navigate(`/saved/${item.id}`)}>
              <MiniBoard fen={savedEndFen(item)} orientation={turn} />
              <div className="saved-body">
                <div className="saved-head">
                  <span className={`kind ${item.kind}`}>{item.kind === 'line' ? 'Line' : 'Position'}</span>
                  <strong className="saved-name">{item.name || 'Untitled'}</strong>
                </div>
                {line.length > 0 && <div className="saved-line">{lineText(line, 8)}</div>}
                {item.note && <p className="saved-note">{item.note}</p>}
                <div className="saved-meta muted small">
                  {item.source && (
                    <span onClick={(e) => e.stopPropagation()}>
                      <Link to={`/game/${encodeURIComponent(item.source.gameId)}?ply=${item.source.ply}`}>{item.source.title || 'From a game'}</Link>
                    </span>
                  )}
                  <span>Updated {formatWhen(item.updatedAt, now)}</span>
                  <button
                    className="link"
                    onClick={(e) => {
                      e.stopPropagation();
                      void remove(item);
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </main>
  );
}
