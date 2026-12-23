import type { GameListItem } from '@app/core';
import { useCallback, useEffect, useState } from 'react';
import { GameTable, TIME_CLASSES } from '../components/GameTable.tsx';
import { ImportDialog } from '../components/ImportDialog.tsx';
import { Icon } from '../components/Icon.tsx';
import { Nav } from '../components/Nav.tsx';
import { useAnalysisUpdates } from '../hooks.ts';
import { useOnReturn } from '../returns.ts';
import { useService } from '../service.ts';
import { formatMonth } from '../viewmodel.ts';

const RECENT = 'recent';

export function Games({ username }: { username: string }) {
  const service = useService();
  const [source, setSource] = useState(RECENT);
  const [months, setMonths] = useState<string[]>([]);
  const [items, setItems] = useState<GameListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  // ?tc=rapid (from clicking a rating) starts the list filtered to that time class.
  const [timeClass] = useState(() => {
    const tc = new URLSearchParams(location.search).get('tc');
    return tc && TIME_CLASSES.includes(tc) ? tc : null;
  });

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

  useAnalysisUpdates(setItems);
  useOnReturn(() => void load());

  const toolbar = (
    <>
      <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Which games">
        <option value={RECENT}>Recent games</option>
        {months.map((m) => (
          <option key={m} value={m}>
            {formatMonth(m)}
          </option>
        ))}
      </select>
      <button className="icon-button" onClick={() => setImporting(true)} title="Import PGN" aria-label="Import PGN">
        <Icon name="import" />
      </button>
      <button className={`icon-button ${loading ? 'spinning' : ''}`} onClick={() => void load()} disabled={loading} title="Refresh" aria-label="Refresh">
        <Icon name="refresh" />
      </button>
    </>
  );

  return (
    <main className="games-page">
      <Nav active="games" />

      {!items && <div className="filters">{toolbar}</div>}
      {error && <p className="error">{error}</p>}
      {!items && !error && <p className="muted">Loading games from chess.com…</p>}
      {items && <GameTable items={items} username={username} timeClass={timeClass} toolbar={toolbar} />}

      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </main>
  );
}
