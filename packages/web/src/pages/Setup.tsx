import { isValidUsername, sameUser, type PlayerProfile, type Session, type Settings } from '@app/core';
import { useState, type FormEvent } from 'react';
import { Link, navigate } from '../router.tsx';
import { usePlayersService, useService } from '../service.ts';
import { profileRatings } from '../viewmodel.ts';
import { Avatar } from '../components/Avatar.tsx';
import { AccountSection } from '../components/AccountSection.tsx';

/**
 * First run: "What's your chess.com username?", then "Is this you?" with their avatar and ratings.
 * Later, the same screen is Settings.
 */
export function Setup({ settings, session, onSaved, onSession }: { settings: Settings; session: Session; onSaved: (s: Settings) => void; onSession: (s: Session) => void }) {
  const service = useService();
  const players = usePlayersService();
  const firstRun = !settings.username;
  const [username, setUsername] = useState(settings.username ?? '');
  const [count, setCount] = useState(settings.preAnalyzeCount);
  const [confirming, setConfirming] = useState<PlayerProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(name: string) {
    const saved = await service.saveSettings({ username: name, preAnalyzeCount: count });
    onSaved(saved);
    navigate('/');
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const u = username.trim();
    setError(null);
    if (!isValidUsername(u)) {
      setError('chess.com usernames are 2–30 letters, digits, - or _.');
      return;
    }
    setBusy(true);
    try {
      // A new username gets looked up and confirmed first; an unchanged one just saves.
      if (settings.username && sameUser(u, settings.username)) await save(settings.username);
      else setConfirming(await players.profile(u));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg === 'chess.com user not found' ? `No chess.com player named “${u}”.` : msg);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!confirming) return;
    setBusy(true);
    try {
      await save(confirming.username);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  if (confirming) {
    const ratings = profileRatings(confirming);
    return (
      <main className="setup">
        <div className="card confirm-player">
          <h1>Is this you?</h1>
          <div className="confirm-profile">
            <Avatar src={confirming.avatar} name={confirming.username} large />
            <div>
              <div className="confirm-name">
                {confirming.title && <span className="title-badge">{confirming.title}</span>}
                <strong>{confirming.username}</strong>
              </div>
              {confirming.name && <div className="muted small">{confirming.name}</div>}
              <div className="ratings small">
                {ratings.length === 0 && <span className="muted">No rated games yet</span>}
                {ratings.map((r) => (
                  <span key={r.timeClass} className="rating">
                    <span className="muted">{r.timeClass}</span> <strong>{r.rating}</strong>
                  </span>
                ))}
              </div>
            </div>
          </div>
          {error && <p className="error">{error}</p>}
          <div className="confirm-actions">
            <button onClick={() => setConfirming(null)} disabled={busy}>
              Not me
            </button>
            <button className="primary" onClick={() => void confirm()} disabled={busy}>
              {busy ? 'Saving…' : "Yes, that's me"}
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="setup">
      <form onSubmit={submit} className="card">
        {firstRun ? <h1>What’s your chess.com username?</h1> : <h1>Settings</h1>}
        {firstRun && <p className="muted small">Your recent games will be listed and analyzed automatically. No chess.com login needed.</p>}
        <label>
          chess.com username
          <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="e.g. AidenLapp" autoFocus required />
        </label>
        {!firstRun && (
          <label>
            Pre-analyze the newest
            <span className="inline">
              <input type="number" min={0} max={50} value={count} onChange={(e) => setCount(Number(e.target.value))} /> games
            </span>
          </label>
        )}
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>
          {busy ? 'Checking…' : firstRun ? 'Continue' : 'Save'}
        </button>
        {!firstRun && <AccountSection session={session} onSession={onSession} />}
        {!firstRun && (
          <Link to="/" className="muted small about-link">
            ← Home
          </Link>
        )}
        <Link to="/about" className="muted small about-link">
          About, license and credits
        </Link>
      </form>
    </main>
  );
}
