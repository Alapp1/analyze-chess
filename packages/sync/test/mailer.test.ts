import { describe, expect, test } from 'bun:test';
import { ConsoleMailer, mailerFromEnv, ResendMailer } from '../src/mailer.ts';

const EMAIL = { to: 'me@example.com', subject: 'Hi', text: 'Hello' };

function resend(...replies: (Response | Error)[]) {
  const calls: { url: string; headers: Headers; body: unknown }[] = [];
  const mailer = new ResendMailer({
    apiKey: 're_test',
    from: 'App <a@example.com>',
    retryDelayMs: 0,
    fetch: async (url, init) => {
      calls.push({ url, headers: new Headers(init.headers), body: JSON.parse(init.body as string) });
      const r = replies.shift()!;
      if (r instanceof Error) throw r;
      return r;
    },
  });
  return { mailer, calls };
}

describe('ResendMailer', () => {
  test('sends plain text with the key', async () => {
    const { mailer, calls } = resend(Response.json({ id: '1' }));
    await mailer.send(EMAIL);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.resend.com/emails');
    expect(calls[0]!.headers.get('authorization')).toBe('Bearer re_test');
    expect(calls[0]!.body).toEqual({ from: 'App <a@example.com>', to: ['me@example.com'], subject: 'Hi', text: 'Hello' });
  });

  test('retries once when busy or unreachable, with the same idempotency key', async () => {
    for (const first of [new Response('', { status: 429 }), new Response('', { status: 503 }), new Error('offline')]) {
      const { mailer, calls } = resend(first, Response.json({ id: '1' }));
      await mailer.send(EMAIL);
      expect(calls).toHaveLength(2);
      expect(calls[0]!.headers.get('idempotency-key')).toBe(calls[1]!.headers.get('idempotency-key'));
    }
  });

  test('a refusal is not retried, and the error leaves addresses out', async () => {
    const { mailer, calls } = resend(Response.json({ message: 'You can only send testing emails to your own email address (owner@example.com).' }, { status: 403 }));
    const err = await mailer.send(EMAIL).catch((e: Error) => e);
    expect(calls).toHaveLength(1);
    expect((err as Error).message).toContain('403');
    expect((err as Error).message).not.toContain('@example.com');
  });
});

test('the environment picks the mailer', () => {
  expect(mailerFromEnv({}, true).mailer).toBeInstanceOf(ConsoleMailer);
  expect(() => mailerFromEnv({}, false)).toThrow('RESEND_API_KEY');
  expect(() => mailerFromEnv({ RESEND_API_KEY: 'k' }, false)).toThrow('EMAIL_FROM');
  expect(mailerFromEnv({ RESEND_API_KEY: 'k' }, true).note).toContain('onboarding@resend.dev');
  expect(mailerFromEnv({ RESEND_API_KEY: 'k' }, true).testing).toBe(true);
  const live = mailerFromEnv({ RESEND_API_KEY: 'k', EMAIL_FROM: 'App <a@example.com>' }, false);
  expect(live.testing).toBe(false);
  expect(live.mailer).toBeInstanceOf(ResendMailer);
  expect(live.note).not.toContain('test sender');
});
