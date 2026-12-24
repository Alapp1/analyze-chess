import { describe, expect, test } from 'bun:test';
import { arrivalError } from '../web/app-link.ts';
import { BASE, PASSWORD, setup, signedUp, sync, totp } from './helpers.ts';

describe('email and password', () => {
  test('sign-up sends a verification email; sign-in waits for it', async () => {
    const env = await setup();
    const c = env.client();
    await c.call('/api/auth/sign-up/email', { body: { email: 'new@example.com', password: PASSWORD, name: 'New' } });
    expect(env.mailer.sent[0]!.subject).toContain('Confirm your email');
    const early = await c.call('/api/auth/sign-in/email', { body: { email: 'new@example.com', password: PASSWORD } });
    expect(early.status).toBe(403);
  });

  test('after verifying, sign-in returns a bearer token that works for /api/sync', async () => {
    const env = await setup();
    const { token } = await signedUp(env);
    expect(token).toBeTruthy();
    const fresh = env.client(); // no cookies: the token alone must work
    const res = await sync(fresh, token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ cursor: 0, changes: [], more: false });
  });

  test('sync without a valid session is refused', async () => {
    const env = await setup();
    expect((await sync(env.client())).status).toBe(401);
    expect((await sync(env.client(), 'not-a-real-token')).status).toBe(401);
  });

  test('signing up with a taken address looks the same, and the email says to sign in', async () => {
    const env = await setup();
    const signUp = (email: string, password = PASSWORD) => env.client().call('/api/auth/sign-up/email', { body: { email, password, name: 'Me' } });
    const first = await signUp('me@example.com');
    const again = await signUp('me@example.com', 'some other password');
    expect(again.status).toBe(first.status);
    expect(Object.keys(again.body.user).sort()).toEqual(Object.keys(first.body.user).sort());
    expect(env.mailer.sent).toHaveLength(2);
    const mail = env.mailer.sent[1]!;
    expect(mail).toMatchObject({ to: 'me@example.com', subject: 'You already have a Postblunder account' });
    // Its link must not confirm the address: whoever signed up first may be someone else.
    expect(env.mailer.lastLink('me@example.com')).toBe(`${BASE}/account`);
    // The second password doesn't replace the first.
    expect((await env.client().call('/api/auth/sign-in/email', { body: { email: 'me@example.com', password: 'some other password' } })).status).toBe(401);
  });

  test('a confirmation link that doesn’t work leads back to the page with a reason', async () => {
    const env = await setup();
    await env.client().call('/api/auth/sign-up/email', { body: { email: 'me@example.com', password: PASSWORD, name: 'Me', callbackURL: `${BASE}/account` } });
    const broken = env.mailer.lastLink('me@example.com')!.replace(BASE, '').replace(/token=.{10}/, 'token=xxxxxxxxxx');
    const to = new URL((await env.client().call(broken)).headers.get('location')!);
    expect(to.pathname).toBe('/account');
    expect(arrivalError(to.search)).toContain('confirmation link');
  });

  test('the page tells email links and Google apart', () => {
    expect(arrivalError('')).toBeNull();
    expect(arrivalError('?error=TOKEN_EXPIRED')).toContain('expired');
    expect(arrivalError('?error=access_denied')).toContain('Google');
  });

  test('wrong password and short passwords are rejected', async () => {
    const env = await setup();
    await signedUp(env);
    const c = env.client();
    expect((await c.call('/api/auth/sign-in/email', { body: { email: 'me@example.com', password: 'wrong password!' } })).status).toBe(401);
    expect((await c.call('/api/auth/sign-up/email', { body: { email: 'x@example.com', password: 'short', name: 'X' } })).status).toBe(400);
  });

  test('password reset by email signs out old sessions', async () => {
    const env = await setup();
    const { token } = await signedUp(env);
    const c = env.client();
    await c.call('/api/auth/request-password-reset', { body: { email: 'me@example.com', redirectTo: `${BASE}/reset` } });
    const link = env.mailer.lastLink('me@example.com')!;
    const follow = await c.call(link.replace(BASE, ''));
    const resetToken = new URL(follow.headers.get('location')!, BASE).searchParams.get('token')!;
    const NEW = 'a brand new passphrase';
    expect((await c.call('/api/auth/reset-password', { body: { newPassword: NEW, token: resetToken } })).status).toBe(200);
    expect((await sync(env.client(), token)).status).toBe(401);
    expect((await c.call('/api/auth/sign-in/email', { body: { email: 'me@example.com', password: PASSWORD } })).status).toBe(401);
    expect((await c.call('/api/auth/sign-in/email', { body: { email: 'me@example.com', password: NEW } })).status).toBe(200);
  });
});

describe('two-factor authentication', () => {
  test('TOTP: enable, then sign-in needs a code; backup codes work once', async () => {
    const env = await setup();
    const { token } = await signedUp(env);
    const c = env.client();
    const enable = await c.call('/api/auth/two-factor/enable', { body: { password: PASSWORD }, token });
    expect(enable.status).toBe(200);
    const { totpURI, backupCodes } = enable.body as { totpURI: string; backupCodes: string[] };
    expect(totpURI).toStartWith('otpauth://totp/');
    expect(backupCodes.length).toBeGreaterThanOrEqual(8);
    expect((await c.call('/api/auth/two-factor/verify-totp', { body: { code: totp(totpURI) }, token })).status).toBe(200);

    // Signing in now stops at the second factor.
    const device = env.client();
    const first = await device.call('/api/auth/sign-in/email', { body: { email: 'me@example.com', password: PASSWORD } });
    expect(first.body).toMatchObject({ twoFactorRedirect: true });
    expect(first.headers.get('set-auth-token')).toBeNull();
    expect((await device.call('/api/auth/two-factor/verify-totp', { body: { code: '000000' } })).status).toBe(401);
    const second = await device.call('/api/auth/two-factor/verify-totp', { body: { code: totp(totpURI) } });
    expect(second.status).toBe(200);
    expect((await sync(env.client(), second.headers.get('set-auth-token')!)).status).toBe(200);

    // A backup code works instead of the app, but only once.
    const other = env.client();
    await other.call('/api/auth/sign-in/email', { body: { email: 'me@example.com', password: PASSWORD } });
    expect((await other.call('/api/auth/two-factor/verify-backup-code', { body: { code: backupCodes[0] } })).status).toBe(200);
    const again = env.client();
    await again.call('/api/auth/sign-in/email', { body: { email: 'me@example.com', password: PASSWORD } });
    expect((await again.call('/api/auth/two-factor/verify-backup-code', { body: { code: backupCodes[0] } })).status).toBe(401);
  });
});

describe('passkeys', () => {
  test('registration options are bound to the service domain', async () => {
    const env = await setup();
    const { token } = await signedUp(env);
    const res = await env.client().call('/api/auth/passkey/generate-register-options', { token });
    expect(res.status).toBe(200);
    expect(res.body.rp).toMatchObject({ id: 'localhost', name: 'Postblunder' });
    expect(res.body.challenge).toBeTruthy();
  });

  test('sign-in options are available without a session', async () => {
    const env = await setup();
    const res = await env.client().call('/api/auth/passkey/generate-authenticate-options');
    expect(res.status).toBe(200);
    expect(res.body.rpId).toBe('localhost');
  });
});

describe('Google sign-in', () => {
  test('an account without a password can’t change one, and can turn two-factor off', async () => {
    const env = await setup();
    const { c } = await signedUp(env);
    const providers = async () => (await c.call('/api/auth/list-accounts')).body.map((a: { providerId: string }) => a.providerId);
    expect(await providers()).toEqual(['credential']);
    env.db.run("UPDATE account SET providerId = 'google', password = NULL");
    expect(await providers()).toEqual(['google']);
    const change = await c.call('/api/auth/change-password', { body: { currentPassword: PASSWORD, newPassword: 'another long password' } });
    expect(change.status).toBe(400);
    const { body } = await c.call('/api/auth/two-factor/enable', { body: {} });
    expect((await c.call('/api/auth/two-factor/verify-totp', { body: { code: totp(body.totpURI) } })).status).toBe(200);
    expect((await c.call('/api/auth/two-factor/disable', { body: {} })).status).toBe(200);
  });

  test('when configured, sign-in redirects to Google with our client id', async () => {
    const env = await setup({ google: { clientId: 'test-client.apps.googleusercontent.com', clientSecret: 'shh' } });
    const res = await env.client().call('/api/auth/sign-in/social', { body: { provider: 'google', callbackURL: '/' } });
    expect(res.status).toBe(200);
    const url = new URL(res.body.url);
    expect(url.hostname).toBe('accounts.google.com');
    expect(url.searchParams.get('client_id')).toBe('test-client.apps.googleusercontent.com');
    expect(url.searchParams.get('redirect_uri')).toBe(`${BASE}/api/auth/callback/google`);
  });

  test('when not configured, it is refused', async () => {
    const env = await setup();
    const res = await env.client().call('/api/auth/sign-in/social', { body: { provider: 'google', callbackURL: '/' } });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});

describe('sync over HTTP', () => {
  test('round trip, validation errors, and accounts are isolated', async () => {
    const env = await setup();
    const a = await signedUp(env, 'a@example.com');
    const b = await signedUp(env, 'b@example.com');
    const change = { collection: 'saved_item', id: 's1', updatedAt: 1, deleted: false, data: { name: 'mine' } };
    const res = await env.client().call('/api/sync', { body: { cursor: 0, changes: [change] }, token: a.token });
    expect(res.body.changes).toEqual([change]);
    expect((await env.client().call('/api/sync', { body: { cursor: 0, changes: [] }, token: b.token })).body.changes).toEqual([]);
    const bad = await env.client().call('/api/sync', { body: { cursor: 0, changes: [{ ...change, collection: 'users' }] }, token: a.token });
    expect(bad.status).toBe(400);
    expect((await env.client().call('/api/sync', { method: 'GET', token: a.token })).status).toBe(405);
  });
});

describe('rate limiting', () => {
  test('repeated failed sign-ins from one address are slowed down, per address', async () => {
    const env = await setup({ rateLimit: true });
    const attempt = (ip: string) =>
      env.app(
        new Request(`${BASE}/api/auth/sign-in/email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: BASE, 'x-client-ip': ip },
          body: JSON.stringify({ email: 'me@example.com', password: 'guessing guessing' }),
        }),
      );
    const statuses: number[] = [];
    for (let i = 0; i < 10; i++) statuses.push((await attempt('203.0.113.7')).status);
    expect(statuses).toContain(429);
    expect((await attempt('198.51.100.9')).status).toBe(401); // another address isn't blocked
  });
});
