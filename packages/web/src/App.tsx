import type { Session, Settings } from '@app/core';
import { useEffect, useState } from 'react';
import { About } from './pages/About.tsx';
import { Games } from './pages/Games.tsx';
import { Home } from './pages/Home.tsx';
import { Player } from './pages/Player.tsx';
import { Players } from './pages/Players.tsx';
import { Privacy } from './pages/Privacy.tsx';
import { Puzzles } from './pages/Puzzles.tsx';
import { Rush } from './pages/Rush.tsx';
import { Saved } from './pages/Saved.tsx';
import { Explore, Openings, Study } from './pages/Study.tsx';
import { Review } from './pages/Review.tsx';
import { Setup } from './pages/Setup.tsx';
import { Welcome } from './pages/Welcome.tsx';
import { WEBSITE } from './mode.ts';
import { beforeRefresh, refreshPages, useOnReturn } from './returns.ts';
import { Link, usePath } from './router.tsx';
import { SessionContext, useService, useSessionService } from './service.ts';

/** Every page, with the footer at the bottom of the window or of the content, whichever is lower. */
export function App() {
  const [session, setSession] = useState<Session | null>(null);
  return (
    <div className="shell">
      <SessionContext.Provider value={session}>
        <Page session={session} setSession={setSession} />
      </SessionContext.Provider>
      <footer className="footer">
        <Link to="/about">About</Link>
        <Link to="/privacy">Privacy</Link>
        <span>Not affiliated with Chess.com</span>
      </footer>
    </div>
  );
}

function Page({ session, setSession }: { session: Session | null; setSession: (s: Session) => void }) {
  const service = useService();
  const sessions = useSessionService();
  const path = usePath();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unreachable = (err: unknown) => setError(WEBSITE ? 'Can’t reach the server. Check your connection and reload the page.' : `Can't reach the local server (${err instanceof Error ? err.message : err}). Is it running?`);
    sessions.session().then(setSession, unreachable);
  }, [sessions, setSession]);

  // Settings belong to the profile, so load them once one is active.
  const profileId = session?.profile?.id;
  useEffect(() => {
    if (!profileId) return;
    setSettings(null);
    service.getSettings().then(setSettings, (err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [service, profileId]);

  // Another device or tab may have changed something: signed out, or saved other settings.
  useOnReturn(() => {
    sessions.session().then(setSession, () => {});
    if (profileId) service.getSettings().then(setSettings, () => {});
  });

  // The local app keeps its own copy of the account's data: sync it on opening the app and on every
  // return, before the pages load it. (The website reads the account directly.)
  const syncs = !WEBSITE && session?.profile?.kind === 'account';
  useEffect(() => {
    if (!syncs) return;
    const stop = beforeRefresh(() => sessions.syncNow());
    void refreshPages();
    return stop;
  }, [syncs, sessions]);

  if (error) return <main className="setup"><p className="error">{error}</p></main>;
  if (!session) return null;
  if (path === '/about') return <About nav={!!settings?.username} />;
  if (path === '/privacy') return <Privacy nav={!!settings?.username} />;
  if (!session.profile) return <Welcome onStarted={setSession} />;
  if (!settings) return null;
  if (!settings.username || path === '/settings') return <Setup settings={settings} session={session} onSaved={setSettings} onSession={setSession} />;

  const game = path.match(/^\/game\/([^/]+)$/);
  if (game) {
    // ?as=<username> reviews someone else's game from their side.
    const as = new URLSearchParams(location.search).get('as');
    return <Review key={path + (as ?? '')} id={decodeURIComponent(game[1]!)} username={as || settings.username} />;
  }
  if (path === '/games') return <Games username={settings.username} />;
  if (path === '/players') return <Players />;
  const player = path.match(/^\/player\/([^/]+)$/);
  if (player) return <Player key={player[1]} username={decodeURIComponent(player[1]!)} me={settings.username} />;
  const review = path.match(/^\/puzzles\/review\/([A-Za-z0-9]+)$/);
  if (review) return <Puzzles key={review[1]} reviewId={review[1]} />;
  if (path === '/puzzles') return <Puzzles />;
  if (path === '/climb') return <Rush key={session.profile.id} profileId={session.profile.id} />;
  if (path === '/saved') return <Saved />;
  if (path === '/explore') return <Explore />;
  if (path === '/openings') return <Openings />;
  const study = path.match(/^\/saved\/([0-9a-f-]+)$/i);
  if (study) return <Study key={study[1]} id={study[1]!} />;
  return <Home username={settings.username} />;
}
