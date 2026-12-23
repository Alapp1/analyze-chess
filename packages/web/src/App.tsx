import type { Session, Settings } from '@app/core';
import { useCallback, useEffect, useState } from 'react';
import { About } from './pages/About.tsx';
import { Games } from './pages/Games.tsx';
import { Home } from './pages/Home.tsx';
import { Player } from './pages/Player.tsx';
import { Players } from './pages/Players.tsx';
import { Puzzles } from './pages/Puzzles.tsx';
import { Rush } from './pages/Rush.tsx';
import { Saved } from './pages/Saved.tsx';
import { Explore, Openings, Study } from './pages/Study.tsx';
import { Review } from './pages/Review.tsx';
import { Setup } from './pages/Setup.tsx';
import { Welcome } from './pages/Welcome.tsx';
import { usePath } from './router.tsx';
import { useService, useSessionService } from './service.ts';

export function App() {
  const service = useService();
  const sessions = useSessionService();
  const path = usePath();
  const [session, setSession] = useState<Session | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unreachable = (err: unknown) => setError(`Can't reach the local server (${err instanceof Error ? err.message : err}). Is it running?`);
    sessions.session().then(setSession, unreachable);
  }, [sessions]);

  // Settings belong to the profile, so load them once one is active.
  useEffect(() => {
    if (!session?.profile) return;
    setSettings(null);
    service.getSettings().then(setSettings, (err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [service, session?.profile?.id]);

  const onSession = useCallback((s: Session) => setSession(s), []);

  if (error) return <main className="setup"><p className="error">{error}</p></main>;
  if (!session) return null;
  if (path === '/about') return <About nav={!!settings?.username} />;
  if (!session.profile) return <Welcome onStarted={setSession} />;
  if (!settings) return null;
  if (!settings.username || path === '/settings') return <Setup settings={settings} session={session} onSaved={setSettings} onSession={onSession} />;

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
  if (path === '/rush') return <Rush />;
  if (path === '/saved') return <Saved />;
  if (path === '/explore') return <Explore />;
  if (path === '/openings') return <Openings />;
  const study = path.match(/^\/saved\/([0-9a-f-]+)$/i);
  if (study) return <Study key={study[1]} id={study[1]!} />;
  return <Home username={settings.username} />;
}
