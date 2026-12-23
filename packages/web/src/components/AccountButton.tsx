import { useContext, useState } from 'react';
import { SessionContext, useSessionService } from '../service.ts';
import { accountPageUrl } from '../theme.ts';
import { Icon } from './Icon.tsx';

/** The person icon by Settings: opens the account page, or signs in when there's no account (or it was signed out). */
export function AccountButton() {
  const session = useContext(SessionContext);
  const sessions = useSessionService();
  const [busy, setBusy] = useState(false);
  const account = session?.account;

  if (account && account.sync.state !== 'signed-out') {
    const label = `Manage account (${account.email})`;
    return (
      <a
        className="button icon-button account-button"
        href={accountPageUrl(account.manageUrl)}
        // The theme may have changed since this was drawn.
        onClick={(e) => (e.currentTarget.href = accountPageUrl(account.manageUrl))}
        title={label}
        aria-label={label}
      >
        <Icon name="user" />
      </a>
    );
  }

  const label = account ? 'Sign in again to keep syncing' : 'Sign in or create account';
  const signIn = async () => {
    setBusy(true);
    try {
      const { url } = await sessions.signIn(location.origin);
      location.href = accountPageUrl(url);
    } catch {
      location.href = '/settings'; // the account section there can say what's wrong
    }
  };
  return (
    <button className="icon-button account-button" onClick={() => void signIn()} disabled={busy} title={label} aria-label={label}>
      <Icon name="user" />
    </button>
  );
}
