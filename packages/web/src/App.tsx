import type { Settings } from '@app/core';
import { useEffect, useState } from 'react';
import { About } from './pages/About.tsx';
import { Home } from './pages/Home.tsx';
import { Puzzles } from './pages/Puzzles.tsx';
import { Rush } from './pages/Rush.tsx';
import { Saved } from './pages/Saved.tsx';
import { Explore, Study } from './pages/Study.tsx';
import { Review } from './pages/Review.tsx';
import { Setup } from './pages/Setup.tsx';
import { usePath } from './router.tsx';
import { useService } from './service.ts';

export function App() {
  const service = useService();
  const path = usePath();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    service.getSettings().then(setSettings, (err: unknown) =>
      setError(`Can't reach the local server (${err instanceof Error ? err.message : err}). Is it running?`),
    );
  }, [service]);

  if (error) return <main className="setup"><p className="error">{error}</p></main>;
  if (!settings) return null;
  if (path === '/about') return <About nav={!!settings.username} />;
  if (!settings.username || path === '/settings') return <Setup settings={settings} onSaved={setSettings} />;

  const game = path.match(/^\/game\/([^/]+)$/);
  if (game) return <Review id={decodeURIComponent(game[1]!)} username={settings.username} />;
  const review = path.match(/^\/puzzles\/review\/([A-Za-z0-9]+)$/);
  if (review) return <Puzzles key={review[1]} reviewId={review[1]} />;
  if (path === '/puzzles') return <Puzzles />;
  if (path === '/rush') return <Rush />;
  if (path === '/saved') return <Saved />;
  if (path === '/explore') return <Explore />;
  const study = path.match(/^\/saved\/([0-9a-f-]+)$/i);
  if (study) return <Study key={study[1]} id={study[1]!} />;
  return <Home username={settings.username} />;
}
