import { outcomeOf, colorOf, sameUser, type GameListItem, type PlayerProfile } from '@app/core';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FollowButton } from '../components/FollowButton.tsx';
import { GameTable } from '../components/GameTable.tsx';
import { Nav } from '../components/Nav.tsx';
import { useAnalysisUpdates } from '../hooks.ts';
import { useOnReturn } from '../returns.ts';
import { usePlayersService, useService } from '../service.ts';
import { formatMonth, joinedText, profileRatings, recordText } from '../viewmodel.ts';
import { Avatar } from '../components/Avatar.tsx';

const RECENT = 'recent';

export function Player({ username, me }: { username: string; me: string }) {
  const service = useService();
  const players = usePlayersService();
  const self = sameUser(username, me);
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [notFound, setNotFound] = useState<string | null>(null);
  const [source, setSource] = useState(RECENT);
  const [months, setMonths] = useState<string[]>([]);
  const [items, setItems] = useState<GameListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [h2h, setH2h] = useState<GameListItem[] | null>(null);
  const [timeClass, setTimeClass] = useState<string | null>(null);

  useEffect(() => {
    setProfile(null);
    setNotFound(null);
    players.profile(username).then(setProfile, (err: unknown) => setNotFound(err instanceof Error ? err.message : String(err)));
    service.months(username).then(setMonths, () => setMonths([]));
    setH2h(null);
    if (!self) players.headToHead(username).then(setH2h, () => setH2h([]));
  }, [players, service, username, self]);

  const load = useCallback(async () => {
    setItems(null);
    setError(null);
    try {
      setItems(source === RECENT ? await service.recentGames(username) : await service.monthGames(source, username));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [service, source, username]);

  useEffect(() => {
    void load();
  }, [load]);

  useAnalysisUpdates(setItems);
  useOnReturn(() => {
    if (items && source === RECENT) service.recentGames(username).then(setItems, () => {});
  });
  useAnalysisUpdates(setH2h);

  const h2hRecord = useMemo(() => {
    if (!h2h) return null;
    const r = { wins: 0, draws: 0, losses: 0 };
    for (const { summary } of h2h) {
      const c = colorOf(summary, me);
      if (!c) continue;
      const o = outcomeOf(summary[c].result);
      if (o === 'win') r.wins++;
      else if (o === 'draw') r.draws++;
      else r.losses++;
    }
    return r;
  }, [h2h, me]);

  if (notFound) {
    return (
      <main className="player">
        <Nav active="players" />
        <p className="error">{notFound === 'chess.com user not found' ? `No chess.com player named “${username}”.` : notFound}</p>
      </main>
    );
  }

  const name = profile?.username ?? username;
  return (
    <main className="player">
      <Nav active="players">
        <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Which games">
          <option value={RECENT}>Recent games</option>
          {months.map((m) => (
            <option key={m} value={m}>
              {formatMonth(m)}
            </option>
          ))}
        </select>
      </Nav>

      <section className="card player-header">
        <Avatar src={profile?.avatar} name={profile?.username ?? username} large />
        <div className="player-info">
          <h1>
            {profile?.title && <span className="title-badge">{profile.title}</span>}
            {name}
            {self && <span className="muted small"> (you)</span>}
          </h1>
          <div className="muted small">
            {[profile?.name, profile?.country, joinedText(profile?.joined)].filter(Boolean).join(' · ')}
          </div>
          {profile && (
            <div className="ratings">
              {profileRatings(profile).map((r) => (
                <button
                  key={r.timeClass}
                  className={`rating rating-button ${timeClass === r.timeClass ? 'on' : ''}`}
                  onClick={() => setTimeClass((tc) => (tc === r.timeClass ? null : r.timeClass))}
                  title={`Show only ${r.timeClass} games`}
                >
                  <span className="muted">{r.timeClass}</span> <strong>{r.rating}</strong>
                </button>
              ))}
            </div>
          )}
        </div>
        <span className="spacer" />
        <div className="player-actions">
          {!self && <FollowButton username={name} />}
          {profile?.url && (
            <a className="muted small" href={profile.url} target="_blank" rel="noreferrer">
              chess.com profile ↗
            </a>
          )}
        </div>
      </section>

      {!self && h2h && h2h.length > 0 && h2hRecord && (
        <section>
          <h2>
            Head to head <span className="muted small">your record: {recordText(h2hRecord)}</span>
          </h2>
          <GameTable items={h2h} username={me} filters={false} />
        </section>
      )}

      <section>
        <h2>{self ? 'Your games' : `${name}'s games`}</h2>
        {error && <p className="error">{error}</p>}
        {!items && !error && <p className="muted">Loading games from chess.com…</p>}
        {items && <GameTable items={items} username={name} own={self} timeClass={timeClass} />}
      </section>
    </main>
  );
}
