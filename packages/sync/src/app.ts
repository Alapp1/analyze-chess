// HTTP routes of the sync service.
//
//   /api/auth/*        Better Auth (sign-up, sign-in, email verification, password reset,
//                      Google, two-factor, passkeys). Send `Authorization: Bearer <token>`
//                      from devices; the token comes back in the `set-auth-token` header.
//   POST /api/sync     ← SyncRequest → SyncResponse   (signed in)
//   POST /api/app-auth/code   ← { redirect_uri, code_challenge }  → { code }   (signed in, same origin)
//   POST /api/app-auth/token  ← { code, code_verifier, redirect_uri } → { token, user }
//   GET  /api/config   → { google, emailTesting, moved? }   (which sign-in buttons the pages show,
//                      whether email only reaches the person running the service, and the site's
//                      address when asked at an old one)
//   GET  /api/health   → { ok: true }
//   anything else      → the website (website.ts)
//
// Pages opened at an old address lead to the same page at the current one. The API still answers
// there, for local apps that don't know the new address yet.
import { parseSyncRequest, SyncValidationError } from '@app/core';
import { AppAuthError, type AppAuth } from './app-auth.ts';
import type { Auth } from './auth.ts';
import { KeptQuotaError } from './kept.ts';
import { AccountDeletedError, SyncQuotaError, type SyncStore } from './store.ts';

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** Bodies above this are refused before parsing (500 changes × 32 KB fits comfortably). */
const MAX_BODY_BYTES = 20 * 1024 * 1024;

export function createApp(auth: Auth, store: SyncStore, appAuth?: AppAuth, options: { google?: boolean; emailTesting?: boolean; oldHosts?: string[]; website?: (req: Request) => Promise<Response> } = {}) {
  const publicOrigin = new URL(auth.options.baseURL).origin;
  return async function fetch(req: Request): Promise<Response> {
    const { pathname: path, search, hostname } = new URL(req.url);
    const moved = !!options.oldHosts?.includes(hostname);
    try {
      if (path.startsWith('/api/auth/')) return await auth.handler(req);
      if (path === '/api/health') return json({ ok: true });
      if (path === '/api/config') return json({ google: !!options.google, emailTesting: !!options.emailTesting, ...(moved && { moved: publicOrigin }) });
      if (appAuth && path === '/api/app-auth/code' && req.method === 'POST') {
        // Cookie-authenticated: only the service's own pages may ask (blocks cross-site requests).
        // Compared with the public address: behind Fly's proxy, req.url says http.
        if (req.headers.get('origin') !== publicOrigin) return json({ error: 'forbidden' }, 403);
        const session = await auth.api.getSession({ headers: req.headers });
        if (!session) return json({ error: 'sign in required' }, 401);
        const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
        return json({ code: appAuth.createCode(session.user.id, body.redirect_uri, body.code_challenge) });
      }
      if (appAuth && path === '/api/app-auth/token' && req.method === 'POST') {
        const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
        return json(await appAuth.exchange(body.code, body.code_verifier, body.redirect_uri));
      }
      if (path === '/api/sync') {
        if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
        const session = await auth.api.getSession({ headers: req.headers });
        if (!session) return json({ error: 'sign in required' }, 401);
        if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return json({ error: 'request too large' }, 413);
        const body = await req.json().catch(() => null);
        return json(store.sync(session.user.id, parseSyncRequest(body)));
      }
      if (moved && !path.startsWith('/api/') && req.headers.get('accept')?.includes('text/html')) {
        return new Response(null, { status: 307, headers: { Location: publicOrigin + path + search } });
      }
      return options.website ? await options.website(req) : json({ error: 'not found' }, 404);
    } catch (err) {
      if (err instanceof SyncValidationError) return json({ error: err.message }, 400);
      if (err instanceof AppAuthError) return json({ error: err.message }, err.status);
      if (err instanceof AccountDeletedError) return json({ error: 'sign in required' }, 401);
      if (err instanceof SyncQuotaError || err instanceof KeptQuotaError) return json({ error: err.message }, 507);
      console.error(err);
      return json({ error: 'internal error' }, 500);
    }
  };
}
