// Signing a device (the local app or the iPhone app) in through the browser, OAuth-style:
//
//   1. The app opens  <service>/app-login?redirect_uri=http://127.0.0.1:<port>/auth/callback
//                     &code_challenge=<S256 of a random verifier>&state=<random>
//   2. The person signs in on the service's own pages (where passkeys and Google work), then
//      approves; the page calls POST /api/app-auth/code (cookie session) and gets a one-time code.
//   3. The browser goes to redirect_uri?code=…&state=…; the app's local server calls
//      POST /api/app-auth/token with the code and its verifier, and receives a device session token.
//
// The iPhone app has no local server: iOS hands it postblunder://auth/callback instead. Another app
// could claim that address too, but a code is useless without the verifier.
//
// Codes are stored hashed, expire after 2 minutes, work once, and only for these redirect URIs.
// The device session is separate from the browser's, so signing out of either leaves the other.
import { APP_TITLE } from '@app/core';
import type { Database } from 'bun:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import type { Auth } from './auth.ts';

export const CODE_TTL_MS = 2 * 60 * 1000;
/** Device sessions last 90 days and are extended as the device keeps syncing. */
export const DEVICE_SESSION_MS = 90 * 24 * 60 * 60 * 1000;

const LOOPBACK_REDIRECT = /^http:\/\/(127\.0\.0\.1|localhost):(\d{2,5})\/auth\/callback$/;
/** The iPhone app's address (ios/Postblunder/SignIn.swift). */
export const IPHONE_REDIRECT = 'postblunder://auth/callback';
const B64URL = /^[A-Za-z0-9_-]{43,128}$/;

export class AppAuthError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export function isAllowedRedirect(uri: unknown): uri is string {
  if (typeof uri !== 'string') return false;
  if (uri === IPHONE_REDIRECT) return true;
  const m = uri.match(LOOPBACK_REDIRECT);
  return !!m && Number(m[2]) <= 65535;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest();
const b64url = (b: Buffer) => b.toString('base64url');
/** The S256 PKCE challenge for a verifier. */
export const pkceChallenge = (verifier: string) => b64url(sha256(verifier));

export class AppAuth {
  constructor(
    private db: Database,
    private auth: Auth,
    private now: () => number = Date.now,
  ) {
    db.run(`CREATE TABLE IF NOT EXISTS app_auth_code (
      code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, challenge TEXT NOT NULL,
      redirect_uri TEXT NOT NULL, expires_at INTEGER NOT NULL)`);
  }

  /** Step 2: a one-time code for the signed-in user. */
  createCode(userId: string, redirectUri: unknown, codeChallenge: unknown): string {
    if (!isAllowedRedirect(redirectUri)) throw new AppAuthError(`redirect_uri must be http://127.0.0.1:<port>/auth/callback or ${IPHONE_REDIRECT}`);
    if (typeof codeChallenge !== 'string' || !B64URL.test(codeChallenge)) throw new AppAuthError('invalid code_challenge');
    const code = b64url(randomBytes(32));
    this.db.query('DELETE FROM app_auth_code WHERE expires_at < ?').run(this.now());
    this.db
      .query('INSERT INTO app_auth_code (code_hash, user_id, challenge, redirect_uri, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(b64url(sha256(code)), userId, codeChallenge, redirectUri, this.now() + CODE_TTL_MS);
    return code;
  }

  /** Step 3: trades a code and its PKCE verifier for a device session. */
  async exchange(code: unknown, verifier: unknown, redirectUri: unknown): Promise<{ token: string; user: { id: string; email: string; name: string } }> {
    if (typeof code !== 'string' || typeof verifier !== 'string' || typeof redirectUri !== 'string') throw new AppAuthError('code, code_verifier and redirect_uri are required');
    const hash = b64url(sha256(code));
    const row = this.db
      .query<{ user_id: string; challenge: string; redirect_uri: string; expires_at: number }, [string]>('SELECT * FROM app_auth_code WHERE code_hash = ?')
      .get(hash);
    // One attempt per code, right or wrong.
    this.db.query('DELETE FROM app_auth_code WHERE code_hash = ?').run(hash);
    if (!row || row.expires_at < this.now()) throw new AppAuthError('invalid or expired code', 401);
    if (row.redirect_uri !== redirectUri || pkceChallenge(verifier) !== row.challenge) throw new AppAuthError('invalid or expired code', 401);

    const ctx = await this.auth.$context;
    const user = await ctx.internalAdapter.findUserById(row.user_id);
    if (!user) throw new AppAuthError('invalid or expired code', 401);
    const session = await ctx.internalAdapter.createSession(user.id, false, {
      expiresAt: new Date(this.now() + DEVICE_SESSION_MS),
      userAgent: `${APP_TITLE} app`,
    });
    if (!session) throw new AppAuthError('could not create a session', 500);
    return { token: session.token, user: { id: user.id, email: user.email, name: user.name } };
  }
}
