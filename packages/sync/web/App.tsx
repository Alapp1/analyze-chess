// Account pages, served by the sync service on its own domain (passkeys and Google sign-in are
// bound to it). Routes: /app-login (connect the desktop app), /account (security settings),
// /reset-password.
import { APP_TABS, APP_TITLE, SOURCE_URL } from '@app/core';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { renderSVG } from 'uqr';
import { arrivalError, isLocalApp, nextPage } from './app-link.ts';
import logo from './logo.svg';
import { authClient, currentAppOrigin, errorText, getConfig, type ServiceConfig } from './client.ts';

const MIN_PASSWORD = 10;
/** The chess app these pages belong to: the website, or the app on this computer. */
const APP_URL = currentAppOrigin();

export function App() {
  const path = location.pathname;
  if (path === '/app-login') return <AppLogin />;
  if (path === '/reset-password') return <ResetPassword />;
  return <Account />;
}

function Shell({ title, wide, children }: { title: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className="shell">
      <header className="topbar">
        <a href={`${APP_URL}/`} className="brand" title={`${APP_TITLE} home`} aria-label={`${APP_TITLE} home`}>
          <img src={logo} alt="" width={30} height={30} />
        </a>
          <nav className="app-tabs">
            {APP_TABS.map((t) => (
              <a key={t.id} href={APP_URL + t.path}>
                {t.label}
              </a>
            ))}
          </nav>
          <span className="header-icons">
            <a href="/account" title="Account" aria-label="Account" className={location.pathname === '/account' || location.pathname === '/' ? 'active' : ''}>
              <HeaderIcon name="user" />
            </a>
            <a href={`${APP_URL}/settings`} title="Settings" aria-label="Settings">
              <HeaderIcon name="settings" />
            </a>
          </span>
      </header>
      <main className={wide ? 'page wide' : 'page'}>
        <h1>{title}</h1>
        {children}
      </main>
      <footer className="muted small">
        <a href="/privacy">Privacy</a>
        <a href={SOURCE_URL}>Source code</a>
        <span>Not affiliated with Chess.com</span>
      </footer>
    </div>
  );
}

/** The app's header icons (packages/web Icon.tsx). */
function HeaderIcon({ name }: { name: 'user' | 'settings' }) {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === 'user' ? (
        <>
          <circle cx="12" cy="8" r="4" />
          <path d="M4.5 20.5c.6-4 3.6-6.2 7.5-6.2s6.9 2.2 7.5 6.2" />
        </>
      ) : (
        <>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
        </>
      )}
    </svg>
  );
}

function useConfig(): ServiceConfig {
  const [config, setConfig] = useState<ServiceConfig>({ google: false, emailTesting: false });
  useEffect(() => void getConfig().then(setConfig), []);
  return config;
}

// ---------- Signing in ----------

/** Sign in / create account, including the second factor when 2FA is on. */
function AuthForms({ intro }: { intro?: ReactNode }) {
  const config = useConfig();
  const [mode, setMode] = useState<'sign-in' | 'sign-up' | 'two-factor' | 'forgot' | 'check-email'>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [useBackup, setUseBackup] = useState(false);
  const [trust, setTrust] = useState(false);
  // Google and the links in our emails lead back here with ?error= when they fail.
  const [error, setError] = useState<string | null>(() => arrivalError(location.search));
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const here = withoutError(location.href);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const signIn = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { data, error } = await authClient.signIn.email({ email, password, callbackURL: here });
      if (error) {
        if (error.status === 403) return setInfo('Confirm your email first. We just sent you a new link.');
        throw new Error(errorText(error, 'Wrong email or password.'));
      }
      if (data && 'twoFactorRedirect' in data && data.twoFactorRedirect) setMode('two-factor');
      else location.reload();
    });
  };

  const signUp = (e: FormEvent) => {
    e.preventDefault();
    if (password.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters.`);
    void run(async () => {
      const { error } = await authClient.signUp.email({ email, password, name: name || email.split('@')[0]!, callbackURL: here });
      if (error) throw new Error(errorText(error));
      setMode('check-email');
    });
  };

  const verifySecond = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { error } = useBackup ? await authClient.twoFactor.verifyBackupCode({ code: code.trim() }) : await authClient.twoFactor.verifyTotp({ code: code.trim(), trustDevice: trust });
      if (error) throw new Error(errorText(error, 'That code didn’t work.'));
      location.reload();
    });
  };

  const forgot = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await authClient.requestPasswordReset({ email, redirectTo: `${location.origin}/reset-password` });
      setInfo('If that email has an account, a reset link is on its way.');
    });
  };

  const passkey = () =>
    void run(async () => {
      const res = await authClient.signIn.passkey();
      if (res?.error) throw new Error(errorText(res.error, 'Passkey sign-in was cancelled.'));
      location.reload();
    });

  const google = () =>
    void run(async () => {
      const { error } = await authClient.signIn.social({ provider: 'google', callbackURL: here, errorCallbackURL: here });
      if (error) throw new Error(errorText(error));
    });

  if (mode === 'check-email') {
    return (
      <>
        <p>
          We sent an email to <strong>{email}</strong>. Open the link in it to finish creating your account. It brings you back here, signed in.
        </p>
        <p className="muted small">If that address already has an account, the email says how to sign in instead.</p>
        <p className="muted small">Nothing after a few minutes? Check your spam folder, or sign in with your new password and we’ll send another.</p>
        <button className="link" onClick={() => setMode('sign-in')}>
          Back to sign in
        </button>
      </>
    );
  }

  if (mode === 'two-factor') {
    return (
      <form onSubmit={verifySecond}>
        <p>{useBackup ? 'Enter one of your backup codes.' : 'Enter the 6-digit code from your authenticator app.'}</p>
        <input value={code} onChange={(e) => setCode(e.target.value)} inputMode={useBackup ? 'text' : 'numeric'} autoComplete="one-time-code" autoFocus required />
        {!useBackup && (
          <label className="check">
            <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} /> Trust this browser for 30 days
          </label>
        )}
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy}>
          Verify
        </button>
        <button type="button" className="link" onClick={() => setUseBackup((b) => !b)}>
          {useBackup ? 'Use the authenticator app' : 'Use a backup code'}
        </button>
      </form>
    );
  }

  if (mode === 'forgot') {
    return (
      <form onSubmit={forgot}>
        <p>We’ll email you a link to set a new password.</p>
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" autoComplete="email" required autoFocus />
        {info && <p className="info">{info}</p>}
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy}>
          Send reset link
        </button>
        <button type="button" className="link" onClick={() => setMode('sign-in')}>
          Back to sign in
        </button>
      </form>
    );
  }

  const signingUp = mode === 'sign-up';
  return (
    <>
      {intro}
      <div className="tabs">
        <button className={!signingUp ? 'on' : ''} onClick={() => setMode('sign-in')}>
          Sign in
        </button>
        <button className={signingUp ? 'on' : ''} onClick={() => setMode('sign-up')}>
          Create account
        </button>
      </div>
      {config.google && (
        <button className="wide" onClick={google} disabled={busy}>
          <GoogleMark /> Continue with Google
        </button>
      )}
      {!signingUp && (
        <button className="wide" onClick={passkey} disabled={busy}>
          Sign in with a passkey
        </button>
      )}
      <div className="or">Or with email</div>
      {signingUp && config.emailTesting && (
        <p className="info">
          Creating an account with email isn’t open yet: we can’t send confirmation emails to most addresses. {config.google ? 'Continue with Google instead, or use' : 'You can use'} the website without an account and move your data into one later.
        </p>
      )}
      <form onSubmit={signingUp ? signUp : signIn}>
        {signingUp && <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name (optional)" autoComplete="name" />}
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" autoComplete="email webauthn" required />
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={signingUp ? `Password (at least ${MIN_PASSWORD} characters)` : 'Password'}
          autoComplete={signingUp ? 'new-password' : 'current-password'}
          required
        />
        {info && <p className="info">{info}</p>}
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy}>
          {signingUp ? 'Create account' : 'Sign in'}
        </button>
        {!signingUp && (
          <button type="button" className="link" onClick={() => setMode('forgot')}>
            Forgot password?
          </button>
        )}
      </form>
    </>
  );
}

function withoutError(href: string): string {
  const url = new URL(href);
  for (const p of ['error', 'error_description']) url.searchParams.delete(p);
  return url.toString();
}

/** Google's "G", which its sign-in buttons must show. */
function GoogleMark() {
  return (
    <svg width={18} height={18} viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

// ---------- Connecting the desktop app ----------

function AppLogin() {
  const session = authClient.useSession();
  const params = new URLSearchParams(location.search);
  const redirect = params.get('redirect_uri') ?? '';
  const challenge = params.get('code_challenge') ?? '';
  const state = params.get('state') ?? '';
  const device = redirect.startsWith('postblunder:') ? 'iPhone' : 'computer';
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const back = (query: Record<string, string>) => {
    const url = new URL(redirect);
    for (const [k, v] of Object.entries({ ...query, state })) url.searchParams.set(k, v);
    location.href = url.toString();
  };

  async function connect() {
    setBusy(true);
    setError(null);
    const res = await fetch('/api/app-auth/code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirect_uri: redirect, code_challenge: challenge }),
    });
    const body = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
    if (!res.ok || !body.code) {
      setBusy(false);
      return setError(body.error ?? 'Could not connect the app.');
    }
    back({ code: body.code });
  }

  if (!redirect || !challenge) {
    return (
      <Shell title="Connect the app">
        <p className="error">This link is incomplete. Start again from the app’s Settings.</p>
      </Shell>
    );
  }
  if (session.isPending) return <Shell title="Connect the app">…</Shell>;
  if (!session.data) {
    return (
      <Shell title="Sign in to sync">
        <AuthForms intro={<p className="muted">Then you’ll connect {APP_TITLE} on your {device} to this account.</p>} />
      </Shell>
    );
  }
  return (
    <Shell title={`Connect ${APP_TITLE}?`}>
      <p>
        The {APP_TITLE} app on this {device} will sync puzzles, saved lines, follows and settings with <strong>{session.data.user.email}</strong>.
      </p>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button onClick={() => back({ error: 'access_denied' })} disabled={busy}>
          Cancel
        </button>
        <button className="primary" onClick={() => void connect()} disabled={busy}>
          {busy ? 'Connecting…' : 'Connect'}
        </button>
      </div>
      <button className="link" onClick={() => void authClient.signOut().then(() => location.reload())}>
        Not you? Use another account
      </button>
    </Shell>
  );
}

// ---------- Password reset ----------

function ResetPassword() {
  const token = new URLSearchParams(location.search).get('token');
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters.`);
    const { error } = await authClient.resetPassword({ newPassword: password, token: token ?? '' });
    if (error) return setError(errorText(error, 'This link has expired. Ask for a new one.'));
    setDone(true);
  }

  return (
    <Shell title="Set a new password">
      {!token ? (
        <p className="error">This link is incomplete or has expired.</p>
      ) : done ? (
        <p>
          Password changed. You’ve been signed out everywhere. <a href="/account">Sign in</a>.
        </p>
      ) : (
        <form onSubmit={submit}>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={`New password (at least ${MIN_PASSWORD} characters)`} autoComplete="new-password" required autoFocus />
          {error && <p className="error">{error}</p>}
          <button className="primary">Save password</button>
        </form>
      )}
    </Shell>
  );
}

// ---------- Security settings ----------

/** Whether the account has a password here. One made with Google has none; `null` until known. */
function useHasPassword(signedIn: boolean): { hasPassword: boolean | null; error: string | null } {
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!signedIn) return;
    const failed = 'Couldn’t load your account. Reload the page and try again.';
    authClient.listAccounts().then(
      ({ data, error }) => {
        if (error || !data) setError(errorText(error, failed));
        else setHasPassword(data.some((a) => a.providerId === 'credential'));
      },
      () => setError(failed),
    );
  }, [signedIn]);
  return { hasPassword, error };
}

function Account() {
  const session = authClient.useSession();
  const next = nextPage(new URLSearchParams(location.search).get('next'), location.origin);
  const goOn = !!session.data && !!next;
  const { hasPassword, error } = useHasPassword(!!session.data && !goOn);
  useEffect(() => {
    if (goOn) location.replace(next!);
  }, [goOn, next]);
  if (session.isPending || goOn) return <Shell title="Account">…</Shell>;
  if (!session.data && new URLSearchParams(location.search).has('welcome')) {
    return (
      <Shell title={APP_TITLE}>
        <p className="muted">Reviews of your chess.com games, analyzed by Stockfish right in your browser, plus endless puzzles.</p>
        <AuthForms />
        <WithoutAccount next={next ?? '/'} />
      </Shell>
    );
  }
  if (!session.data) {
    return (
      <Shell title={`${APP_TITLE} account`}>
        <AuthForms intro={new URLSearchParams(location.search).has('deleted') && <p className="info">Your account and everything synced with it have been deleted.</p>} />
      </Shell>
    );
  }
  const user = session.data.user as { email: string; twoFactorEnabled?: boolean | null };
  return (
    <Shell title="Account">
      <p>
        Signed in as <strong className="email">{user.email}</strong>
      </p>
      {isLocalApp(APP_URL, location.origin) && (
        <p className="muted">
          This is your account on the web. To sync the app on this computer, sign in from its <a href={`${APP_URL}/settings`}>Settings</a> too.
        </p>
      )}
      <Passkeys />
      {error && <p className="error">{error}</p>}
      {/* Two-factor only guards signing in with a password, so without one there's nothing to turn on. */}
      {hasPassword !== null && (hasPassword || user.twoFactorEnabled) && <TwoFactor enabled={!!user.twoFactorEnabled} hasPassword={hasPassword} />}
      {hasPassword === true && <ChangePassword />}
      {hasPassword === false && (
        <div className="section">
          <h2>Password</h2>
          <p className="muted">This account has no password, because you sign in with Google. To change your Google password, go to your Google account.</p>
        </div>
      )}
      <button className="link" onClick={() => void authClient.signOut().then(() => location.reload())}>
        Sign out of this browser
      </button>
      <DeleteAccount email={user.email} hasPassword={hasPassword} />
    </Shell>
  );
}

/** For first-time visitors: starts using the website as a guest. */
function WithoutAccount({ next }: { next: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/session/guest', { method: 'POST' });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'Something went wrong. Try again.');
      location.replace(next);
    } catch (err) {
      setError(err instanceof TypeError ? 'Can’t reach the server. Check your connection and try again.' : (err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="section">
      <button className="wide" onClick={() => void start()} disabled={busy}>
        {busy ? 'Starting…' : 'Continue without an account'}
      </button>
      <p className="muted small">Your progress is tied to this browser. You can create an account later and keep it.</p>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function DeleteAccount({ email, hasPassword }: { email: string; hasPassword: boolean | null }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await authClient.deleteUser(hasPassword ? { password } : {});
    if (!error) {
      location.href = '/account?deleted';
      return;
    }
    setBusy(false);
    setError(
      error.code === 'SESSION_EXPIRED'
        ? 'You signed in a while ago. Sign out of this browser, sign in again, then delete the account.'
        : error.code === 'INVALID_PASSWORD'
          ? 'Wrong password.'
          : errorText(error),
    );
  }

  return (
    <div className="section">
      <h2>Delete account</h2>
      {!open ? (
        <button onClick={() => setOpen(true)}>Delete account…</button>
      ) : (
        <form onSubmit={submit}>
          <p>
            This permanently deletes the account for <strong className="email">{email}</strong> and everything kept with it: puzzle history and rating, saved lines and notes, game analyses, follows and settings. It can’t be undone.
          </p>
          <p className="muted">Your devices stop syncing. What the app has already saved on them stays there.</p>
          {hasPassword && (
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" aria-label="Password" autoComplete="current-password" autoFocus required />
          )}
          {error && <p className="error">{error}</p>}
          <div className="row">
            <button type="button" onClick={() => setOpen(false)} disabled={busy}>
              Keep account
            </button>
            <button className="danger" disabled={busy || hasPassword === null}>
              {busy ? 'Deleting…' : 'Delete account'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function Passkeys() {
  const { data: passkeys, refetch } = authClient.useListPasskeys();
  const [error, setError] = useState<string | null>(null);

  async function add() {
    setError(null);
    const res = await authClient.passkey.addPasskey({ name: navigator.platform || 'Passkey' });
    if (res?.error) setError(errorText(res.error, 'Adding the passkey was cancelled.'));
    refetch();
  }
  async function remove(id: string) {
    await authClient.passkey.deletePasskey({ id });
    refetch();
  }

  return (
    <div className="section">
      <h2>Passkeys</h2>
      <p className="muted">Sign in with your fingerprint, face or device PIN instead of a password.</p>
      {passkeys?.map((p) => (
        <div key={p.id} className="row item">
          <span>{p.name || 'Passkey'}</span>
          <span className="muted small">added {new Date(p.createdAt).toLocaleDateString()}</span>
          <button className="link" onClick={() => void remove(p.id)}>
            Remove
          </button>
        </div>
      ))}
      {error && <p className="error">{error}</p>}
      <button onClick={() => void add()}>Add a passkey</button>
    </div>
  );
}

function TwoFactor({ enabled, hasPassword }: { enabled: boolean; hasPassword: boolean }) {
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<{ totpURI: string; backupCodes: string[] } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function start(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const { data, error } = await authClient.twoFactor.enable({ password });
    if (error || !data) return setError(errorText(error, 'Wrong password.'));
    if (data.method !== 'totp') return setError('Unexpected response. Try again.');
    setSetup({ totpURI: data.totpURI, backupCodes: data.backupCodes });
  }
  async function confirm(e: FormEvent) {
    e.preventDefault();
    const { error } = await authClient.twoFactor.verifyTotp({ code: code.trim() });
    if (error) return setError(errorText(error, 'That code didn’t work. Check the time on your phone.'));
    setDone(true);
  }
  async function disable(e: FormEvent) {
    e.preventDefault();
    const { error } = await authClient.twoFactor.disable(hasPassword ? { password } : {});
    if (error) return setError(errorText(error, 'Wrong password.'));
    location.reload();
  }

  return (
    <div className="section">
      <h2>Two-factor authentication</h2>
      {enabled || done ? (
        <>
          <p>
            <strong>On.</strong> Signing in with a password also asks for a code from your authenticator app.
          </p>
          {setup && done && <BackupCodes codes={setup.backupCodes} />}
          {!done && (
            <form onSubmit={disable} className="row">
              {hasPassword && <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" autoComplete="current-password" required />}
              <button>Turn off</button>
            </form>
          )}
          {error && <p className="error">{error}</p>}
        </>
      ) : setup ? (
        <form onSubmit={confirm}>
          <p>Scan this with your authenticator app (Google Authenticator, 1Password, Authy…), then enter the code it shows.</p>
          <div className="qr" dangerouslySetInnerHTML={{ __html: renderSVG(setup.totpURI, { border: 2 }) }} />
          <details>
            <summary className="muted small">Can’t scan? Enter the key by hand</summary>
            <code className="secret">{new URL(setup.totpURI).searchParams.get('secret')}</code>
          </details>
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="6-digit code" inputMode="numeric" autoComplete="one-time-code" required />
          {error && <p className="error">{error}</p>}
          <button className="primary">Turn on</button>
        </form>
      ) : (
        <form onSubmit={start}>
          <p className="muted">Ask for a code from an authenticator app when signing in with a password.</p>
          <div className="row">
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Confirm your password" autoComplete="current-password" required />
            <button>Set up</button>
          </div>
          {error && <p className="error">{error}</p>}
        </form>
      )}
    </div>
  );
}

function BackupCodes({ codes }: { codes: string[] }) {
  return (
    <div className="backup">
      <p>
        <strong>Save these backup codes</strong> somewhere safe. Each works once if you lose your phone.
      </p>
      <pre>{codes.join('\n')}</pre>
    </div>
  );
}

function ChangePassword() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<{ error: boolean; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next.length < MIN_PASSWORD) return setMsg({ error: true, text: `Use at least ${MIN_PASSWORD} characters.` });
    const { error } = await authClient.changePassword({ currentPassword: current, newPassword: next, revokeOtherSessions: true });
    setMsg(error ? { error: true, text: errorText(error, 'Wrong current password.') } : { error: false, text: 'Password changed. Other devices were signed out.' });
    if (!error) {
      setCurrent('');
      setNext('');
    }
  }

  return (
    <div className="section">
      <h2>Password</h2>
      <form onSubmit={submit}>
        <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="Current password" autoComplete="current-password" required />
        <input type="password" value={next} onChange={(e) => setNext(e.target.value)} placeholder="New password" autoComplete="new-password" required />
        {msg && <p className={msg.error ? 'error' : 'info'}>{msg.text}</p>}
        <button>Change password</button>
      </form>
    </div>
  );
}
