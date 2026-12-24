import { isValidUsername, sameUser, type PlayerProfile, type Session, type Settings } from '@app/core';
import { useState, type FormEvent, type ReactNode } from 'react';
import { WEBSITE } from '../mode.ts';
import { navigate } from '../router.tsx';
import { usePlayersService, useService } from '../service.ts';
import { playSound, setSoundOn, soundOn } from '../sound.ts';
import { currentTheme, setTheme, THEMES, type Theme } from '../theme.ts';
import { withTransition } from '../transition.ts';
import { profileRatings } from '../viewmodel.ts';
import { Avatar } from '../components/Avatar.tsx';
import { AccountSection } from '../components/AccountSection.tsx';
import { Nav } from '../components/Nav.tsx';

/** First run has nowhere to go yet, so it's just the form; Settings has the header like every other page. */
function SetupPage({ nav, children }: { nav: boolean; children: ReactNode }) {
  if (!nav) return <main className="setup">{children}</main>;
  return (
    <main className="settings-page">
      <Nav active="settings" />
      <div className="setup">{children}</div>
    </main>
  );
}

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
  const [theme, setThemeState] = useState(currentTheme);
  const [sound, setSound] = useState(soundOn);
  /** Applies right away; Save is for the settings above it. */
  const chooseTheme = (t: Theme) => {
    setThemeState(t);
    withTransition(() => setTheme(t));
  };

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
      <SetupPage nav={!firstRun}>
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
      </SetupPage>
    );
  }

  return (
    <SetupPage nav={!firstRun}>
      <form onSubmit={submit} className="card">
        {firstRun ? <h1>What’s your chess.com username?</h1> : <h1>Settings</h1>}
        {firstRun && <p className="muted small">{WEBSITE ? 'Your recent games will be listed, ready to review.' : 'Your recent games will be listed and analyzed automatically.'} No chess.com login needed.</p>}
        <label>
          chess.com username
          <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Your username" autoFocus required />
        </label>
        {!firstRun && !WEBSITE && (
          <label>
            Pre-analyze the newest
            <span className="inline">
              <input type="number" min={0} max={50} value={count} onChange={(e) => setCount(Number(e.target.value))} /> games
            </span>
          </label>
        )}
        {!firstRun && (
          <fieldset className="theme-choice">
            <legend>Appearance</legend>
            {THEMES.map((t) => (
              <label key={t.id}>
                <input type="radio" name="theme" checked={theme === t.id} onChange={() => chooseTheme(t.id)} />
                {t.label}
              </label>
            ))}
          </fieldset>
        )}
        {!firstRun && (
          <label className="inline">
            <input
              type="checkbox"
              checked={sound}
              onChange={(e) => {
                setSound(e.target.checked);
                setSoundOn(e.target.checked);
                playSound('move'); // silent when just turned off
              }}
            />
            Sounds for moves and puzzles
          </label>
        )}
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>
          {busy ? 'Checking…' : firstRun ? 'Continue' : 'Save'}
        </button>
        {!firstRun && <AccountSection session={session} onSession={onSession} />}
      </form>
    </SetupPage>
  );
}
