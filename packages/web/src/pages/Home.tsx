import { colorOf, outcomeOf, parseGame, splitOpeningName, type Feed, type GameListItem, type GameView, type ParsedGame, type PlayerProfile } from '@app/core';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ColorTag } from '../components/ColorTag.tsx';
import { EvalGraph } from '../components/EvalGraph.tsx';
import { MiniBoard } from '../components/MiniBoard.tsx';
import { Nav } from '../components/Nav.tsx';
import { Refining } from '../components/Refining.tsx';
import { WEBSITE } from '../mode.ts';
import { useAnalysisUpdates, useFinishedGames } from '../hooks.ts';
import { useOnReturn } from '../returns.ts';
import { Link, navigate } from '../router.tsx';
import { usePlayersService, useService } from '../service.ts';
import {
  fenAt,
  feedPlayer,
  formatAccuracy,
  formatWhen,
  gameHref,
  gameRow,
  lastMoveAt,
  OUTCOME_TEXT,
  playerAccuracy,
  profileRatings,
  refiningPercent,
  resultHeadline,
} from '../viewmodel.ts';

/** Games listed under the latest one. */
const EARLIER_ROWS = 7;
const FEED_ROWS = 6;

function parseOrNull(pgn: string): ParsedGame | null {
  try {
    return parseGame(pgn);
  } catch {
    return null;
  }
}

/** The newest game: how it ended, how it went, and the way into its review. */
function LatestGame({ item, view, username, now }: { item: GameListItem; view?: GameView; username: string; now: number }) {
  const r = gameRow(item, username, now);
  const game = useMemo(() => parseOrNull(item.summary.pgn), [item.summary.pgn]);
  const last = game?.moves.length ?? 0;
  return (
    <section className="latest">
      {game && <MiniBoard fen={fenAt(game, last)} orientation={r.myColor} lastMove={lastMoveAt(game, last)} />}
      <div className="latest-body">
        <h1>{resultHeadline('You', r.outcome, r.opponent.name)}</h1>
        <div className="facts">
          <span>{r.when}</span>
          <span className="time-class">{r.timeClass}</span>
          <span>Opponent rated {r.opponent.rating}</span>
          {item.opening && <span>{splitOpeningName(item.opening.name).family}</span>}
        </div>
        {r.accuracy ? (
          <div className="scores">
            <div>
              <strong>{formatAccuracy(r.accuracy.me)}</strong>
              <span className="muted">Your accuracy</span>
            </div>
            <div>
              <strong>{formatAccuracy(r.accuracy.opponent)}</strong>
              <span className="muted">Theirs</span>
            </div>
            {r.refining !== null && (
              <Refining percent={r.refining}>
                <span className="muted">Refining {r.refining}%</span>
              </Refining>
            )}
          </div>
        ) : (
          <p className="muted">{r.status || 'Not analyzed yet'}</p>
        )}
        <Link to={gameHref(r.id)} className="button">
          Review game
        </Link>
        {/* On the website nothing is analyzed until it's opened, so there may be no graph to wait for. */}
        {!(WEBSITE && item.analysis.state === 'none') && <EvalGraph positions={view?.analysis?.positions ?? []} moves={view?.analysis?.moves} />}
      </div>
    </section>
  );
}

/** The landing page: your latest game first, then earlier ones and the players you follow. */
export function Home({ username }: { username: string }) {
  const service = useService();
  const players = usePlayersService();
  const [games, setGames] = useState<GameListItem[] | null>(null);
  const [feed, setFeed] = useState<Feed | null>(null);
  const [feedItems, setFeedItems] = useState<GameListItem[] | null>(null);
  const [followed, setFollowed] = useState<string[]>([]);
  const [me, setMe] = useState<PlayerProfile | null>(null);
  const [gamesError, setGamesError] = useState<string | null>(null);

  const load = useCallback(() => {
    service.recentGames().then((items) => {
      setGames(items);
      setGamesError(null);
    }, (e: unknown) => setGamesError(e instanceof Error ? e.message : String(e)));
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
  useEffect(load, [load]);
  useOnReturn(load);

  useAnalysisUpdates(setGames);
  useAnalysisUpdates(setFeedItems);
  const views = useFinishedGames((games ?? []).slice(0, EARLIER_ROWS + 1));
  const now = Date.now();
  const latest = games?.[0];
  const earlier = games?.slice(1, EARLIER_ROWS + 1) ?? [];

  return (
    <main className="home">
      <Nav active="home" />

      {gamesError && <p className="error">{gamesError}</p>}
      {!games && !gamesError && <p className="muted">Loading your games from chess.com…</p>}
      {games?.length === 0 && <p className="muted">No games found for {username}. Play one on chess.com and it will show up here.</p>}
      {latest && <LatestGame item={latest} view={views[latest.summary.id]} username={username} now={now} />}

      <div className="home-columns">
        <section>
          {earlier.length > 0 && (
            <>
              <header className="section-head">
                <h2>Earlier games</h2>
                <Link to="/games">All games</Link>
              </header>
              <table className="games">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Opponent</th>
                    <th>Result</th>
                    <th className="phone-hide">How it went</th>
                    <th className="num">Accuracy</th>
                  </tr>
                </thead>
                <tbody>
                  {earlier.map((item) => {
                    const r = gameRow(item, username, now);
                    const href = gameHref(r.id);
                    const analysis = views[r.id]?.analysis;
                    return (
                      <tr key={r.id} onClick={() => navigate(href)}>
                        <td className="muted nowrap">
                          <Link to={href}>{r.when}</Link>
                        </td>
                        <td className="name-cell">
                          <ColorTag color={r.myColor} short /> {r.opponent.name} <span className="muted">{r.opponent.rating}</span>
                        </td>
                        <td className={`outcome ${r.outcome}`}>{OUTCOME_TEXT[r.outcome]}</td>
                        <td className="band-cell phone-hide">{analysis && <EvalGraph positions={analysis.positions} compact />}</td>
                        <td className="num">
                          {r.accuracy ? <Refining percent={r.refining}><strong>{formatAccuracy(r.accuracy.me)}</strong></Refining> : <span className="muted">{r.status}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}
        </section>

        <div>
          {me && profileRatings(me).length > 0 && (
            <section>
              <header className="section-head">
                <h2>Your ratings</h2>
              </header>
              <div className="home-ratings">
                {profileRatings(me).map((r) => (
                  <Link key={r.timeClass} to={`/games?tc=${r.timeClass}`} className="rating" title={`Your ${r.timeClass} games`}>
                    <span className="muted">{r.timeClass}</span> <strong>{r.rating}</strong>
                  </Link>
                ))}
              </div>
            </section>
          )}

          <section>
            <header className="section-head">
              <h2>Following</h2>
              <Link to="/players">Find players</Link>
            </header>
            {followed.length === 0 && <p className="muted">Follow players to see their latest games here.</p>}
            {followed.length > 0 && !feed && <p className="muted">Loading…</p>}
            {feed?.items.length === 0 && <p className="muted">No recent games.</p>}
            {feedItems && feedItems.length > 0 && (
              <table className="games">
                <tbody>
                  {feedItems.slice(0, FEED_ROWS).map((item) => {
                    const s = item.summary;
                    const who = feedPlayer(s, followed);
                    const c = colorOf(s, who) ?? 'white';
                    const opp = s[c === 'white' ? 'black' : 'white'];
                    const href = gameHref(s.id, who);
                    const a = playerAccuracy(item, c);
                    return (
                      <tr key={s.id} onClick={() => navigate(href)}>
                        <td>
                          <Link to={href}>{resultHeadline(s[c].username, outcomeOf(s[c].result), opp.username)}</Link>
                          <div className="muted small">{formatWhen(s.endTime, now)}</div>
                        </td>
                        <td className="num" title={a.source === 'chesscom' ? "chess.com's accuracy; ours is on the way" : `${s[c].username}'s accuracy`}>
                          {a.source === 'ours' ? <Refining percent={refiningPercent(item.analysis)}><strong>{a.text}</strong></Refining> : <span className="muted">{a.text}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
