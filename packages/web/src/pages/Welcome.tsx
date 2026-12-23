import { APP_TITLE, type Session } from '@app/core';
import { useState } from 'react';
import { Link } from '../router.tsx';
import { useSessionService } from '../service.ts';

/** First visit: sign in or create an account (in the browser, on the sync service), or continue as a guest. */
export function Welcome({ onStarted }: { onStarted: (s: Session) => void }) {
  const sessions = useSessionService();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn() {
    setBusy(true);
    setError(null);
    try {
      const { url } = await sessions.signIn(location.origin);
      location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  async function guest() {
    setBusy(true);
    setError(null);
    try {
      onStarted(await sessions.continueAsGuest());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <main className="setup">
      <div className="card welcome">
        <h1>{APP_TITLE}</h1>
        <p className="muted">Reviews of your chess.com games, analyzed by Stockfish on your machine, plus endless puzzles.</p>
        <div className="welcome-actions">
          <button onClick={() => void signIn()} disabled={busy}>
            Create account
          </button>
          <button onClick={() => void signIn()} disabled={busy}>
            Sign in
          </button>
          <p className="muted small">An account syncs your puzzles, saved lines, follows and settings across devices. You sign in in your browser (email, Google or a passkey).</p>
          <button className="primary" onClick={() => void guest()} disabled={busy}>
            {busy ? 'Starting…' : 'Continue without an account'}
          </button>
          <p className="muted small">Your data stays on this device. You can create an account later and keep it.</p>
        </div>
        {error && <p className="error">{error}</p>}
        <Link to="/about" className="muted small about-link">
          About
        </Link>
      </div>
    </main>
  );
}
