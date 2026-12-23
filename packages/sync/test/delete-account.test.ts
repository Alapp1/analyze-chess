import { describe, expect, test } from 'bun:test';
import { pkceChallenge } from '../src/app-auth.ts';
import { AccountDeletedError } from '../src/store.ts';
import { BASE, PASSWORD, setup, signedUp, sync, totp } from './helpers.ts';

type Env = Awaited<ReturnType<typeof setup>>;
const change = (id: string) => ({ collection: 'saved_item' as const, id, updatedAt: 1, deleted: false, data: { name: 'mine' } });
const userId = (env: Env, email: string) => env.db.query<{ id: string }, [string]>('SELECT id FROM user WHERE email = ?').get(email)!.id;

/** Tables that still mention `needle` anywhere. */
function traces(env: Env, needle: string): string[] {
  const tables = env.db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'").all();
  return tables.filter((t) => JSON.stringify(env.db.query(`SELECT * FROM "${t.name}"`).all()).includes(needle)).map((t) => t.name);
}

describe('deleting an account', () => {
  test('removes every trace of it, and nobody else', async () => {
    const env = await setup();
    const a = await signedUp(env, 'a@example.com');
    const b = await signedUp(env, 'b@example.com');
    for (const u of [a, b]) await env.client().call('/api/sync', { body: { cursor: 0, changes: [change('s1')] }, token: u.token });
    const id = userId(env, 'a@example.com');
    const other = userId(env, 'b@example.com');

    // Something in every table that can hold account data.
    const { totpURI } = (await a.c.call('/api/auth/two-factor/enable', { body: { password: PASSWORD } })).body as { totpURI: string };
    await a.c.call('/api/auth/two-factor/verify-totp', { body: { code: totp(totpURI) } });
    await env.client().call('/api/auth/request-password-reset', { body: { email: 'a@example.com', redirectTo: `${BASE}/reset-password` } });
    env.appAuth.createCode(id, 'http://127.0.0.1:4321/auth/callback', pkceChallenge('v'.repeat(43)));
    env.db.query('INSERT INTO passkey (id, name, publicKey, userId, credentialID, counter, deviceType, backedUp) VALUES (?, ?, ?, ?, ?, 0, ?, 0)').run('p1', 'Laptop', 'key', id, 'cred', 'singleDevice');
    expect(traces(env, id).sort()).toEqual(['account', 'app_auth_code', 'passkey', 'session', 'sync_record', 'twoFactor', 'user', 'verification']);
    const before = traces(env, other);

    const res = await a.c.call('/api/auth/delete-user', { body: { password: PASSWORD } });
    expect(res.status).toBe(200);
    expect(traces(env, id)).toEqual([]);
    expect(traces(env, 'a@example.com')).toEqual([]);
    expect(traces(env, other)).toEqual(before);

    expect((await sync(env.client(), a.token)).status).toBe(401);
    expect((await sync(env.client(), b.token)).body.changes).toEqual([change('s1')]);
    expect(env.mailer.sent.at(-1)).toMatchObject({ to: 'a@example.com', subject: expect.stringContaining('was deleted') });
  });

  test('an account with a password must give it, even right after signing in', async () => {
    const env = await setup();
    const { c, token } = await signedUp(env);
    expect((await c.call('/api/auth/delete-user', { body: {} })).status).toBe(400);
    expect((await c.call('/api/auth/delete-user', { body: { password: 'not my password' } })).status).toBe(400);
    expect((await env.client().call('/api/auth/delete-user', { body: {}, token })).status).toBeGreaterThanOrEqual(400);
    expect((await env.client().call('/api/auth/delete-user', { body: { password: PASSWORD } })).status).toBe(401);
    expect((await sync(env.client(), token)).status).toBe(200);
  });

  test('an account without a password needs a recent sign-in', async () => {
    const env = await setup();
    const { c } = await signedUp(env);
    env.db.run("UPDATE account SET providerId = 'google', password = NULL");
    env.db.query('UPDATE session SET createdAt = ?').run(new Date(Date.now() - 2 * 86_400_000).toISOString());
    const old = await c.call('/api/auth/delete-user', { body: {} });
    expect([old.status, old.body.code]).toEqual([400, 'SESSION_EXPIRED']);
    env.db.query('UPDATE session SET createdAt = ?').run(new Date().toISOString());
    expect((await c.call('/api/auth/delete-user', { body: {} })).status).toBe(200);
  });

  test('a sync under way during the deletion can’t bring records back', async () => {
    const env = await setup();
    const { c } = await signedUp(env);
    const id = userId(env, 'me@example.com');
    await c.call('/api/auth/delete-user', { body: { password: PASSWORD } });
    expect(() => env.store.sync(id, { cursor: 0, changes: [change('late')] })).toThrow(AccountDeletedError);
    expect(env.store.count(id)).toBe(0);
  });

  test('the same email can sign up again, starting empty', async () => {
    const env = await setup();
    const first = await signedUp(env);
    await env.client().call('/api/sync', { body: { cursor: 0, changes: [change('s1')] }, token: first.token });
    await first.c.call('/api/auth/delete-user', { body: { password: PASSWORD } });
    const again = await signedUp(env);
    expect((await sync(env.client(), again.token)).body.changes).toEqual([]);
  });
});

test('signing in before confirming the address sends a new link', async () => {
  const env = await setup();
  const c = env.client();
  await c.call('/api/auth/sign-up/email', { body: { email: 'new@example.com', password: PASSWORD, name: 'New' } });
  const sent = env.mailer.sent.length;
  await c.call('/api/auth/sign-in/email', { body: { email: 'new@example.com', password: PASSWORD } });
  expect(env.mailer.sent.length).toBe(sent + 1);
  await c.call(env.mailer.lastLink('new@example.com')!.replace(BASE, ''));
  expect((await c.call('/api/auth/sign-in/email', { body: { email: 'new@example.com', password: PASSWORD } })).status).toBe(200);
});
