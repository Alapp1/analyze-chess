import { colorOf, isValidUsername, outcomeOf, splitOpeningName, type Feed, type FollowingEntry, type GameListItem, type OpponentStat } from '@app/core';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { FollowButton } from '../components/FollowButton.tsx';
import { Nav } from '../components/Nav.tsx';
import { useAnalysisUpdates, useFollowed } from '../hooks.ts';
import { Link, navigate } from '../router.tsx';
import { usePlayersService } from '../service.ts';
import { addRecentSearch, OUTCOME_TEXT, feedPlayer, formatWhen, gameHref, playerHref, profileRatings, recordText, searchSuggestions } from '../viewmodel.ts';
import { Avatar } from '../components/Avatar.tsx';
import { ColorTag } from '../components/ColorTag.tsx';

const RECENT_SEARCHES_KEY = 'recentPlayerSearches';

function loadRecentSearches(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function Players() {
  const players = usePlayersService();
  const { names: followedNames } = useFollowed();
  const [query, setQuery] = useState('');
  const [searchError, setSearchError] = useState<string | null>(null);
  const [recent, setRecent] = useState(loadRecentSearches);
  const [following, setFollowing] = useState<FollowingEntry[] | null>(null);
  const [feed, setFeed] = useState<Feed | null>(null);
  const [feedItems, setFeedItems] = useState<GameListItem[] | null>(null);
  const [opponents, setOpponents] = useState<OpponentStat[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fail = (err: unknown) => setError(err instanceof Error ? err.message : String(err));
  const followedKey = (followedNames ?? []).map((n) => n.toLowerCase()).sort().join(',');

  // Reload following and the feed whenever someone is followed or unfollowed.
  useEffect(() => {
    if (followedNames === null) return;
    players.following().then(setFollowing, fail);
    players.feed().then((f) => {
      setFeed(f);
      setFeedItems(f.items);
      void players.markFeedSeen();
    }, fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [players, followedKey]);

  useEffect(() => {
    players.recentOpponents().then(setOpponents, () => setOpponents([]));
  }, [players]);

  useAnalysisUpdates(setFeedItems);

  const suggestions = useMemo(
    () => (query.trim() ? searchSuggestions(query, [followedNames ?? [], recent, (opponents ?? []).map((o) => o.username)]) : []),
    [query, followedNames, recent, opponents],
  );

  function search(e: FormEvent) {
    e.preventDefault();
    const u = query.trim();
    if (!isValidUsername(u)) {
      setSearchError('Usernames are 2–30 letters, digits, - or _.');
      return;
    }
    const next = addRecentSearch(recent, u);
    setRecent(next);
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    navigate(playerHref(u));
  }

  const now = Date.now();
  return (
    <main className="players">
      <Nav active="players" />

      <form className="player-search" onSubmit={search}>
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSearchError(null);
          }}
          placeholder="chess.com username"
          aria-label="Find a player by chess.com username"
          list="player-suggestions"
          autoFocus
        />
        <datalist id="player-suggestions">
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <button type="submit">Find player</button>
        {recent.length > 0 && (
          <span className="recent-searches">
            {recent.map((u) => (
              <Link key={u} to={playerHref(u)} className="chip">
                {u}
              </Link>
            ))}
          </span>
        )}
      </form>
      {searchError && <p className="error">{searchError}</p>}
      {error && <p className="error">{error}</p>}

      <div className="players-grid">
        <section className="feed">
          <h2>Feed</h2>
          {followedNames?.length === 0 && <p className="muted">Follow players to see their latest games here.</p>}
          {followedNames && followedNames.length > 0 && !feedItems && <p className="muted">Loading games…</p>}
          {feedItems && feedItems.length > 0 && (
            <table className="games">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Player</th>
                  <th>Played</th>
                  <th>Opponent</th>
                  <th>Result</th>
                  <th>Type</th>
                  <th>Opening</th>
                </tr>
              </thead>
              <tbody>
                {feedItems.map((item) => {
                  const s = item.summary;
                  const who = feedPlayer(s, followedNames ?? []);
                  const color = colorOf(s, who) ?? 'white';
                  const opp = s[color === 'white' ? 'black' : 'white'];
                  const outcome = outcomeOf(s[color].result);
                  const href = gameHref(s.id, who);
                  return (
                    <tr key={s.id} onClick={() => navigate(href)}>
                      <td className="nowrap">
                        <Link to={href}>{formatWhen(s.endTime, now)}</Link>
                        {feed && s.endTime > feed.seenAt && feed.seenAt > 0 && <span className="badge-new">new</span>}
                      </td>
                      <td>
                        <strong>{s[color].username}</strong> <span className="muted">({s[color].rating})</span>
                      </td>
                      <td>
                        <ColorTag color={color} />
                      </td>
                      <td>
                        {opp.username} <span className="muted">({opp.rating})</span>
                      </td>
                      <td className={`outcome ${outcome}`}>{OUTCOME_TEXT[outcome]}</td>
                      <td className="muted">{s.timeClass}</td>
                      <td className="opening-cell muted">{item.opening ? splitOpeningName(item.opening.name).family : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {feedItems?.length === 0 && followedNames && followedNames.length > 0 && <p className="muted">No recent games.</p>}
        </section>

        <aside className="side">
          <section>
            <h2>Following</h2>
            {followedNames?.length === 0 && <p className="muted">Nobody yet. Find a player above, or follow a recent opponent.</p>}
            {followedNames && followedNames.length > 0 && !following && <p className="muted">Loading…</p>}
            <div className="follow-list">
              {following?.map((f) => {
                const last = f.lastGame;
                const lastColor = last ? colorOf(last, f.username) : null;
                return (
                  <div key={f.username} className="card follow-card" onClick={() => navigate(playerHref(f.username))}>
                    <Avatar src={f.profile?.avatar} name={f.username} />
                    <div className="follow-info">
                      <Link to={playerHref(f.username)}>
                        {f.profile?.title && <span className="title-badge">{f.profile.title}</span>}
                        <strong>{f.username}</strong>
                      </Link>
                      <div className="muted small">
                        {f.profile ? profileRatings(f.profile).slice(0, 3).map((r) => `${r.timeClass} ${r.rating}`).join(' · ') : ''}
                      </div>
                      {last && lastColor && (
                        <div className="small">
                          <span className={`outcome ${outcomeOf(last[lastColor].result)}`}>{OUTCOME_TEXT[outcomeOf(last[lastColor].result)]}</span>
                          <span className="muted">
                            {' '}
                            vs {last[lastColor === 'white' ? 'black' : 'white'].username} · {formatWhen(last.endTime, now)}
                          </span>
                        </div>
                      )}
                    </div>
                    <FollowButton username={f.username} small />
                  </div>
                );
              })}
            </div>
          </section>

          <section>
            <h2>Recent opponents</h2>
            {!opponents && <p className="muted">Loading…</p>}
            {opponents?.length === 0 && <p className="muted">No recent games.</p>}
            {opponents && opponents.length > 0 && (
              <table className="games opponents">
                <thead>
                  <tr>
                    <th>Opponent</th>
                    <th title="Your record against them">Your record</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {opponents.slice(0, 15).map((o) => (
                    <tr key={o.username} onClick={() => navigate(playerHref(o.username))}>
                      <td>
                        <Link to={playerHref(o.username)}>{o.username}</Link> <span className="muted">({o.rating})</span>
                      </td>
                      <td className="muted nowrap" title={`${o.games} game${o.games === 1 ? '' : 's'}, last ${formatWhen(o.lastPlayed, now)}`}>
                        {recordText(o)}
                      </td>
                      <td className="num">
                        <FollowButton username={o.username} small />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </aside>
      </div>
    </main>
  );
}
