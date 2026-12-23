import { filterGames, splitOpeningName, type Color, type GameFilter, type GameListItem, type Outcome } from '@app/core';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ImportDialog } from '../components/ImportDialog.tsx';
import { Nav } from '../components/Nav.tsx';
import { Link, navigate } from '../router.tsx';
import { useService } from '../service.ts';
import { formatAccuracy, formatMonth, gameRow } from '../viewmodel.ts';

const OUTCOME_TEXT = { win: 'Won', loss: 'Lost', draw: 'Draw' } as const;
const TIME_CLASSES = ['bullet', 'blitz', 'rapid', 'daily'];
const RECENT = 'recent';

export function Home({ username }: { username: string }) {
  const service = useService();
  const [source, setSource] = useState(RECENT);
  const [months, setMonths] = useState<string[]>([]);
  const [items, setItems] = useState<GameListItem[] | null>(null);
  const [filter, setFilter] = useState<GameFilter>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setItems(source === RECENT ? await service.recentGames() : await service.monthGames(source));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [service, source]);

  useEffect(() => {
    void load();
  }, [load, username]);

  useEffect(() => {
    service.months().then(setMonths, () => setMonths([]));
  }, [service, username]);

  // Live analysis status for each row.
  useEffect(
    () =>
      service.subscribe((e) => {
        if (e.type === 'done') return;
        setItems((prev) =>
          prev?.map((it) => {
            if (it.summary.id !== e.gameId) return it;
            if (e.type === 'progress') return { ...it, analysis: { state: 'running', done: e.done, total: e.total } };
            return { ...it, analysis: e.status };
          }) ?? prev,
        );
      }),
    [service],
  );

  const shown = useMemo(() => (items ? filterGames(items, username, filter) : null), [items, username, filter]);
  const toggleTimeClass = (tc: string) => {
    const cur = filter.timeClasses ?? [];
    setFilter({ ...filter, timeClasses: cur.includes(tc) ? cur.filter((x) => x !== tc) : [...cur, tc] });
  };
  const filtered = !!(filter.timeClasses?.length || filter.color || filter.outcome);

  const now = Date.now();
  return (
    <main className="home">
      <Nav active="games">
        <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Which games">
          <option value={RECENT}>Recent games</option>
          {months.map((m) => (
            <option key={m} value={m}>
              {formatMonth(m)}
            </option>
          ))}
        </select>
        <button onClick={() => setImporting(true)}>Import PGN</button>
        <button onClick={() => void load()} disabled={loading}>
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </Nav>

      <div className="filters">
        {TIME_CLASSES.map((tc) => (
          <button key={tc} className={`chip ${filter.timeClasses?.includes(tc) ? 'on' : ''}`} onClick={() => toggleTimeClass(tc)}>
            {tc}
          </button>
        ))}
        <span className="sep" />
        <select value={filter.color ?? ''} onChange={(e) => setFilter({ ...filter, color: (e.target.value || undefined) as Color | undefined })} aria-label="Color">
          <option value="">Any color</option>
          <option value="white">As White</option>
          <option value="black">As Black</option>
        </select>
        <select value={filter.outcome ?? ''} onChange={(e) => setFilter({ ...filter, outcome: (e.target.value || undefined) as Outcome | undefined })} aria-label="Result">
          <option value="">Any result</option>
          <option value="win">Wins</option>
          <option value="loss">Losses</option>
          <option value="draw">Draws</option>
        </select>
        {filtered && (
          <button className="link" onClick={() => setFilter({})}>
            Clear
          </button>
        )}
      </div>

      {error && <p className="error">{error}</p>}
      {!items && !error && <p className="muted">Loading games from chess.com…</p>}
      {shown?.length === 0 && <p className="muted">{filtered ? 'No games match these filters.' : `No games found for ${username}.`}</p>}

      {shown && shown.length > 0 && (
        <table className="games">
          <thead>
            <tr>
              <th>When</th>
              <th>Type</th>
              <th>Opponent</th>
              <th>Result</th>
              <th>Opening</th>
              <th className="num" title="Our accuracy: you / opponent">
                Accuracy
              </th>
              <th className="num" title="chess.com's accuracy, if you reviewed the game there">
                chess.com
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((item) => {
              const r = gameRow(item, username, now);
              const href = `/game/${encodeURIComponent(r.id)}`;
              return (
                <tr key={r.id} onClick={() => navigate(href)}>
                  <td>
                    <Link to={href}>{r.when}</Link>
                  </td>
                  <td className="muted">{r.timeClass}</td>
                  <td>
                    <span className={`dot ${r.myColor === 'white' ? 'black' : 'white'}`} />
                    {r.opponent.name} <span className="muted">({r.opponent.rating})</span>
                  </td>
                  <td className={`outcome ${r.outcome}`}>{OUTCOME_TEXT[r.outcome]}</td>
                  <td className="opening-cell muted" title={item.opening ? `${item.opening.eco} ${item.opening.name}` : ''}>
                    {item.opening ? splitOpeningName(item.opening.name).family : ''}
                  </td>
                  <td className="num">
                    {r.accuracy ? (
                      <>
                        <strong>{formatAccuracy(r.accuracy.me)}</strong> <span className="muted">/ {formatAccuracy(r.accuracy.opponent)}</span>
                      </>
                    ) : (
                      <span className="muted">{r.status}</span>
                    )}
                  </td>
                  <td className="num muted">
                    {r.chesscomAccuracy ? `${formatAccuracy(r.chesscomAccuracy.me)} / ${formatAccuracy(r.chesscomAccuracy.opponent)}` : ''}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <footer className="home-footer">
        <Link to="/about" className="muted small about-link">
          About
        </Link>
      </footer>

      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </main>
  );
}
