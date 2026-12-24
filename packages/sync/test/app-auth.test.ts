import { describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { CODE_TTL_MS, isAllowedRedirect, pkceChallenge } from '../src/app-auth.ts';
import { BASE, setup, signedUp, sync } from './helpers.ts';

const REDIRECT = 'http://127.0.0.1:4321/auth/callback';
const verifier = () => randomBytes(32).toString('base64url');

/** Signs up in a "browser" and asks for a code for the app. */
async function codeFor(env: Awaited<ReturnType<typeof setup>>, v: string, redirect = REDIRECT) {
  const { c } = await signedUp(env);
  return c.call('/api/app-auth/code', { body: { redirect_uri: redirect, code_challenge: pkceChallenge(v) } });
}

describe('redirect URIs', () => {
  test('only loopback callbacks', () => {
    expect(isAllowedRedirect('http://127.0.0.1:4321/auth/callback')).toBe(true);
    expect(isAllowedRedirect('http://localhost:5173/auth/callback')).toBe(true);
    expect(isAllowedRedirect('postblunder://auth/callback')).toBe(true);
    expect(isAllowedRedirect('postblunder://auth/callback?x=1')).toBe(false);
    expect(isAllowedRedirect('postblunder://elsewhere/auth/callback')).toBe(false);
    expect(isAllowedRedirect('https://127.0.0.1:4321/auth/callback')).toBe(false);
    expect(isAllowedRedirect('http://evil.example/auth/callback')).toBe(false);
    expect(isAllowedRedirect('http://127.0.0.1.evil.example:80/auth/callback')).toBe(false);
    expect(isAllowedRedirect('http://127.0.0.1:4321/auth/callback?x=1')).toBe(false);
    expect(isAllowedRedirect('http://127.0.0.1:99999/auth/callback')).toBe(false);
  });
});

describe('device sign-in handoff', () => {
  test('code + verifier → a device token that syncs; the code works once', async () => {
    const env = await setup();
    const v = verifier();
    const res = await codeFor(env, v);
    expect(res.status).toBe(200);
    const exchange = () => env.client().call('/api/app-auth/token', { body: { code: res.body.code, code_verifier: v, redirect_uri: REDIRECT } });
    const first = await exchange();
    expect(first.status).toBe(200);
    expect(first.body.user.email).toBe('me@example.com');
    expect((await sync(env.client(), first.body.token)).status).toBe(200);
    expect((await exchange()).status).toBe(401); // single use
  });

  test('wrong verifier or redirect fails, and burns the code', async () => {
    const env = await setup();
    const v = verifier();
    const { body } = await codeFor(env, v);
    const bad = await env.client().call('/api/app-auth/token', { body: { code: body.code, code_verifier: verifier(), redirect_uri: REDIRECT } });
    expect(bad.status).toBe(401);
    const retry = await env.client().call('/api/app-auth/token', { body: { code: body.code, code_verifier: v, redirect_uri: REDIRECT } });
    expect(retry.status).toBe(401);

    const v2 = verifier();
    const second = await codeFor(env, v2);
    const wrongRedirect = await env.client().call('/api/app-auth/token', {
      body: { code: second.body.code, code_verifier: v2, redirect_uri: 'http://127.0.0.1:9999/auth/callback' },
    });
    expect(wrongRedirect.status).toBe(401);
  });

  test('codes expire', async () => {
    let clock = Date.now();
    const env = await setup();
    // Swap in a controllable clock.
    (env.appAuth as unknown as { now: () => number }).now = () => clock;
    const v = verifier();
    const { body } = await codeFor(env, v);
    clock += CODE_TTL_MS + 1;
    expect((await env.client().call('/api/app-auth/token', { body: { code: body.code, code_verifier: v, redirect_uri: REDIRECT } })).status).toBe(401);
  });

  test('asking for a code needs a session, the same origin, a loopback redirect and a challenge', async () => {
    const env = await setup();
    const v = verifier();
    expect((await env.client().call('/api/app-auth/code', { body: { redirect_uri: REDIRECT, code_challenge: pkceChallenge(v) } })).status).toBe(401);
    expect((await codeFor(env, v, 'http://evil.example/auth/callback')).status).toBe(400);
    const { c } = await signedUp(env, 'two@example.com');
    expect((await c.call('/api/app-auth/code', { body: { redirect_uri: REDIRECT, code_challenge: 'short' } })).status).toBe(400);
    // A request from another site (with the cookie) is refused.
    const res = await env.app(
      new Request(`${BASE}/api/app-auth/code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example', Cookie: [...c.jar].map(([k, val]) => `${k}=${val}`).join('; ') },
        body: JSON.stringify({ redirect_uri: REDIRECT, code_challenge: pkceChallenge(v) }),
      }),
    );
    expect(res.status).toBe(403);
  });

  test('works behind a proxy that passes requests on as http', async () => {
    const env = await setup({ baseURL: 'https://sync.example' });
    const ask = (origin: string) =>
      env.app(new Request('http://sync.example/api/app-auth/code', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: '{}' }));
    expect((await ask('https://sync.example')).status).toBe(401); // past the origin check, not signed in
    expect((await ask('http://sync.example')).status).toBe(403);
  });

  test('the device session is separate: signing out of the browser keeps the app signed in', async () => {
    const env = await setup();
    const v = verifier();
    const { c } = await signedUp(env);
    const { body } = await c.call('/api/app-auth/code', { body: { redirect_uri: REDIRECT, code_challenge: pkceChallenge(v) } });
    const { body: dev } = await env.client().call('/api/app-auth/token', { body: { code: body.code, code_verifier: v, redirect_uri: REDIRECT } });
    await c.call('/api/auth/sign-out', { body: {} });
    expect((await sync(env.client(), dev.token)).status).toBe(200);
    // And the app can sign itself out.
    await env.client().call('/api/auth/sign-out', { body: {}, token: dev.token });
    expect((await sync(env.client(), dev.token)).status).toBe(401);
  });
});
