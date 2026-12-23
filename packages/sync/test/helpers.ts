import { expect } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createHmac } from 'node:crypto';
import { AppAuth } from '../src/app-auth.ts';
import { createApp } from '../src/app.ts';
import { createAuth, migrateAuth, type AuthConfig } from '../src/auth.ts';
import { MemoryMailer } from '../src/mailer.ts';
import { SyncStore } from '../src/store.ts';

export const BASE = 'http://localhost:4400';
export const PASSWORD = 'correct horse battery';

export async function setup(over: Partial<AuthConfig> = {}) {
  const db = new Database(':memory:');
  const mailer = new MemoryMailer();
  const store = new SyncStore(db);
  const config: AuthConfig = { db, baseURL: BASE, secret: 'test-secret-test-secret-test-secret-1234', mailer, onUserDeleted: (id) => store.deleteUser(id), rateLimit: false, ...over };
  await migrateAuth(config);
  const auth = createAuth(config);
  const appAuth = new AppAuth(db, auth);
  const app = createApp(auth, store, appAuth);
  /** A client with a cookie jar, like a browser. */
  const client = () => {
    const jar = new Map<string, string>();
    const call = async (path: string, init: { method?: string; body?: unknown; token?: string } = {}) => {
      const headers = new Headers({ Origin: BASE });
      if (init.body !== undefined) headers.set('Content-Type', 'application/json');
      if (init.token) headers.set('Authorization', `Bearer ${init.token}`);
      if (jar.size) headers.set('Cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
      const res = await app(new Request(new URL(path, BASE).href, { method: init.method ?? (init.body ? 'POST' : 'GET'), headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }));
      for (const c of res.headers.getSetCookie()) {
        const [pair] = c.split(';');
        const [k, v] = pair!.split('=');
        if (v) jar.set(k!, v);
        else jar.delete(k!);
      }
      const text = await res.text();
      let body: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
      return { status: res.status, body, headers: res.headers };
    };
    return { call, jar };
  };
  return { app, mailer, client, appAuth, auth, db, store };
}

/** Signs up, follows the verification link, and signs in; returns the bearer token. */
export async function signedUp(env: Awaited<ReturnType<typeof setup>>, email = 'me@example.com') {
  const c = env.client();
  expect((await c.call('/api/auth/sign-up/email', { body: { email, password: PASSWORD, name: 'Me' } })).status).toBe(200);
  const link = env.mailer.lastLink(email)!;
  await c.call(link.replace(BASE, ''));
  const res = await c.call('/api/auth/sign-in/email', { body: { email, password: PASSWORD } });
  expect(res.status).toBe(200);
  return { token: res.headers.get('set-auth-token')!, c };
}

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s) from an otpauth:// URI. */
export function totp(uri: string, now = Date.now()): string {
  const secret = new URL(uri).searchParams.get('secret')!;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export const sync = (c: ReturnType<Awaited<ReturnType<typeof setup>>['client']>, token?: string) =>
  c.call('/api/sync', { body: { cursor: 0, changes: [] }, token });

