import type { Session } from '@app/core';
import { useEffect, useState } from 'react';
import { WEBSITE } from '../mode.ts';
import { useSessionService } from '../service.ts';
import { accountPageUrl } from '../theme.ts';
import { guestDataText, syncStatusText } from '../viewmodel.ts';

/** Settings → Account: sign in to sync, or the signed-in account with its sync status. */
export function AccountSection({ session, onSession }: { session: Session; onSession: (s: Session) => void }) {
  const sessions = useSessionService();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const notice = new URLSearchParams(location.search).get('account');

  // Keep the sync status fresh while Settings is open. (The website has nothing to sync.)
  useEffect(() => {
    if (WEBSITE || session.profile?.kind !== 'account') return;
    const t = setInterval(() => void sessions.session().then(onSession, () => {}), 10_000);
    return () => clearInterval(t);
  }, [sessions, session.profile?.kind, onSession]);

  async function act(name: string, fn: () => Promise<Session | void>) {
    setBusy(name);
    setError(null);
    try {
      const s = await fn();
      if (s) onSession(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  const signIn = () =>
    act('sign-in', async () => {
      const { url } = await sessions.signIn(location.origin);
      location.href = accountPageUrl(url);
    });

  const account = session.account;
  return (
    <div className="account-section">
      <h2>Account</h2>
      {notice === 'connected' && <p className="info">{WEBSITE ? 'You’re signed in.' : 'Connected. Your puzzles, saved lines, follows and settings now sync.'}</p>}
      {notice === 'cancelled' && <p className="muted small">Sign-in cancelled.</p>}
      {!account ? (
        <>
          <p className="muted small">
            {WEBSITE
              ? 'You’re not signed in: your puzzles, saved lines and follows are tied to this browser, and deleted after 90 days without a visit. Sign in to keep them and use them anywhere.'
              : 'You’re using a guest profile: your data stays on this computer. Sign in to sync puzzles, saved lines and follows across devices.'}
          </p>
          <div className="row-buttons">
            <button type="button" className="primary" onClick={() => void signIn()} disabled={!!busy}>
              {busy === 'sign-in' ? 'Opening…' : 'Sign in or create account'}
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            <strong>{account.email}</strong>
          </p>
          {!WEBSITE && <p className={`small ${account.sync.state === 'error' || account.sync.state === 'signed-out' ? 'error' : 'muted'}`}>{syncStatusText(account.sync, Date.now())}</p>}
          {session.guestData && (
            <div className="guest-import">
              <p className="small">
                {WEBSITE ? 'Before you signed in, you had' : 'Your guest profile on this computer has'} {guestDataText(session.guestData)}. Bring it into this account?
              </p>
              <button type="button" onClick={() => void act('import', () => sessions.importGuestData())} disabled={!!busy}>
                {busy === 'import' ? 'Bringing over…' : 'Bring it over'}
              </button>
            </div>
          )}
          <div className="row-buttons">
            {account.sync.state === 'signed-out' ? (
              <button type="button" className="primary" onClick={() => void signIn()} disabled={!!busy}>
                Sign in again
              </button>
            ) : WEBSITE ? null : (
              <button type="button" onClick={() => void act('sync', () => sessions.syncNow())} disabled={!!busy}>
                {busy === 'sync' ? 'Syncing…' : 'Sync now'}
              </button>
            )}
            <a className="button" href={accountPageUrl(account.manageUrl)}>
              Manage account
            </a>
            <button type="button" className="link" onClick={() => void act('sign-out', () => sessions.signOut())} disabled={!!busy}>
              Sign out
            </button>
          </div>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
