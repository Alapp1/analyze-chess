import { colorOf, outcomeOf, type Feed, type GameListItem, type PlayerProfile } from '@app/core';
import { useEffect, useState } from 'react';
import { Nav } from '../components/Nav.tsx';
import { useAnalysisUpdates } from '../hooks.ts';
import { Link, navigate } from '../router.tsx';
import { usePlayersService, useService } from '../service.ts';
import { feedPlayer, playerAccuracy, OUTCOME_TEXT, formatAccuracy, formatWhen, gameHref, gameRow, profileRatings } from '../viewmodel.ts';
import { Avatar } from '../components/Avatar.tsx';
import { ColorTag } from '../components/ColorTag.tsx';


const HOME_ROWS = 5;

/** Both home tables use the same column widths, so their columns line up. */
function HomeColumns() {
  return (
    <colgroup>
      <col style={{ width: '16%' }} />
      <col style={{ width: '24%' }} />
      <col style={{ width: '30%' }} />
      <col style={{ width: '12%' }} />
      <col style={{ width: '18%' }} />
    </colgroup>
  );
}

/** The landing page: a glance at every section, one click into each. */
export function Home({ username }: { username: string }) {
  const service = useService();
  const players = usePlayersService();
  const [games, setGames] = useState<GameListItem[] | null>(null);
  const [feed, setFeed] = useState<Feed | null>(null);
  const [feedItems, setFeedItems] = useState<GameListItem[] | null>(null);
  const [followed, setFollowed] = useState<string[]>([]);
  const [me, setMe] = useState<PlayerProfile | null>(null);
  const [gamesError, setGamesError] = useState<string | null>(null);

  useEffect(() => {
    service.recentGames().then(setGames, (e: unknown) => setGamesError(e instanceof Error ? e.message : String(e)));
    players.followedNames().then((names) => {
      setFollowed(names);
      if (names.length)
        players.feed().then((f) => {
          setFeed(f);
          setFeedItems(f.items);
        }, () => {});
    }, () => {});
    players.profile(username).then(setMe, () => {});
  }, [service, players, username]);

  useAnalysisUpdates(setGames);
  useAnalysisUpdates(setFeedItems);
  const now = Date.now();

  return (
    <main className="home">
      <Nav active="home" />
      <header className="home-head">
        <Avatar src={me?.avatar} name={me?.username ?? username} />
        <h1 className="home-title">Hi, {me?.username ?? username}</h1>
        {me && (
          <div className="home-ratings">
            {profileRatings(me).map((r) => (
              <Link key={r.timeClass} to={`/games?tc=${r.timeClass}`} className="rating" title={`Your ${r.timeClass} games`}>
                <span className="muted">{r.timeClass}</span> <strong>{r.rating}</strong>
              </Link>
            ))}
          </div>
        )}
      </header>

      <div className="home-grid">
        <section className="card home-card">
          <header>
            <h2>Latest games</h2>
            <Link to="/games">All games →</Link>
          </header>
          {gamesError && <p className="error">{gamesError}</p>}
          {!games && !gamesError && <p className="muted">Loading…</p>}
          {games?.length === 0 && <p className="muted">No games yet.</p>}
          {games && games.length > 0 && (
            <table className="games compact home-table">
              <HomeColumns />
              <thead>
                <tr>
                  <th>When</th>
                  <th>You played</th>
                  <th>Opponent</th>
                  <th>Result</th>
                  <th className="num">Accuracy</th>
                </tr>
              </thead>
              <tbody>
                {games.slice(0, HOME_ROWS).map((item) => {
                  const r = gameRow(item, username, now);
                  const href = gameHref(r.id);
                  return (
                    <tr key={r.id} onClick={() => navigate(href)}>
                      <td className="muted nowrap">{r.when}</td>
                      <td>
                        <ColorTag color={r.myColor} />
                      </td>
                      <td className="ellipsis">
                        {r.opponent.name} <span className="muted">({r.opponent.rating})</span>
                      </td>
                      <td className={`outcome ${r.outcome}`}>{OUTCOME_TEXT[r.outcome]}</td>
                      <td className="num">
                        {r.accuracy ? <strong>{formatAccuracy(r.accuracy.me)}</strong> : <span className="muted">{r.status}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        <section className="card home-card">
          <header>
            <h2>Following</h2>
            <Link to="/players">Players →</Link>
          </header>
          {followed.length === 0 && <p className="muted small">Follow players to see their latest games here.</p>}
          {followed.length > 0 && !feed && <p className="muted">Loading…</p>}
          {feed?.items.length === 0 && <p className="muted small">No recent games.</p>}
          {feed && feed.items.length > 0 && (
            <table className="games compact home-table">
              <HomeColumns />
              <thead>
                <tr>
                  <th>When</th>
                  <th>Player</th>
                  <th>Opponent</th>
                  <th>Result</th>
                  <th className="num" title="The followed player's accuracy">
                    Accuracy
                  </th>
                </tr>
              </thead>
              <tbody>
                {(feedItems ?? []).slice(0, HOME_ROWS).map((item) => {
                  const s = item.summary;
                  const who = feedPlayer(s, followed);
                  const c = colorOf(s, who) ?? 'white';
                  const o = outcomeOf(s[c].result);
                  const opp = s[c === 'white' ? 'black' : 'white'];
                  const href = gameHref(s.id, who);
                  return (
                    <tr key={s.id} onClick={() => navigate(href)}>
                      <td className="muted nowrap">{formatWhen(s.endTime, now)}</td>
                      <td className="ellipsis">
                        <ColorTag color={c} short /> <strong>{s[c].username}</strong>
                      </td>
                      <td className="ellipsis">
                        {opp.username} <span className="muted">({opp.rating})</span>
                      </td>
                      <td className={`outcome ${o}`}>{OUTCOME_TEXT[o]}</td>
                      <td className="num">
                        {(() => {
                          const a = playerAccuracy(item, c);
                          if (a.source === 'ours') return <strong>{a.text}</strong>;
                          if (a.source === 'chesscom') return <span title="chess.com's accuracy; ours is on the way">{a.text}</span>;
                          return <span className="muted">{a.text}</span>;
                        })()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <footer className="home-footer">
        <Link to="/about" className="muted small about-link">
          About
        </Link>
      </footer>
    </main>
  );
}
