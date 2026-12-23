// Outgoing email (confirm address, password reset, account deleted). Resend sends it when
// RESEND_API_KEY is set; without it, development prints messages to the console.
import { APP_NAME, APP_TITLE } from '@app/core';

export interface Email {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(email: Email): Promise<void>;
}

export class ConsoleMailer implements Mailer {
  async send(email: Email): Promise<void> {
    console.log(`\n[mail] to ${email.to}: ${email.subject}\n${email.text}\n`);
  }
}

/** Works without a domain, but Resend only delivers it to the Resend account's own address. */
export const RESEND_TEST_SENDER = `${APP_TITLE} <onboarding@resend.dev>`;

const RESEND_URL = 'https://api.resend.com/emails';
const SEND_TIMEOUT_MS = 10_000;

export interface ResendOptions {
  apiKey: string;
  /** "Name <address>", on a domain verified with Resend. */
  from: string;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  retryDelayMs?: number;
}

export class ResendMailer implements Mailer {
  constructor(private opts: ResendOptions) {}

  /** Sends one message, trying once more if Resend is busy or unreachable. The key stops a retry from arriving twice. */
  async send(email: Email): Promise<void> {
    const key = crypto.randomUUID();
    let failure = await this.attempt(email, key);
    if (failure?.retry) {
      await Bun.sleep(this.opts.retryDelayMs ?? 1500);
      failure = await this.attempt(email, key);
    }
    if (failure) throw new Error(`Email not sent (${email.subject}): ${failure.reason}`);
  }

  private async attempt(email: Email, key: string): Promise<{ reason: string; retry: boolean } | null> {
    let res: Response;
    try {
      res = await (this.opts.fetch ?? fetch)(RESEND_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.opts.apiKey}`, 'Content-Type': 'application/json', 'User-Agent': APP_NAME, 'Idempotency-Key': key },
        body: JSON.stringify({ from: this.opts.from, to: [email.to], subject: email.subject, text: email.text }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
    } catch {
      return { reason: "can't reach Resend", retry: true };
    }
    if (res.ok) return null;
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    // This ends up in the log, which shouldn't collect people's addresses.
    const message = (body?.message ?? 'no details').replace(/[^\s@()<>]+@[^\s@()<>]+/g, '[address]');
    return { reason: `Resend returned ${res.status}: ${message}`, retry: res.status === 429 || res.status >= 500 };
  }
}

/** The mailer for these environment variables; `testing` if it only reaches the Resend account's own address. Outside development, refuses to run without a provider: links in the log could be used by anyone who reads it. */
export function mailerFromEnv(env: Record<string, string | undefined>, dev: boolean): { mailer: Mailer; note: string; testing: boolean } {
  if (!env.RESEND_API_KEY) {
    if (!dev) throw new Error('Set RESEND_API_KEY to send email.');
    return { mailer: new ConsoleMailer(), note: 'printed here (set RESEND_API_KEY to send it)', testing: false };
  }
  if (!env.EMAIL_FROM && !dev) throw new Error('Set EMAIL_FROM to a sender on a domain verified with Resend, or to its test sender.');
  const from = env.EMAIL_FROM || RESEND_TEST_SENDER;
  const testing = from.includes('@resend.dev');
  return { mailer: new ResendMailer({ apiKey: env.RESEND_API_KEY, from }), note: `Resend, from ${from}${testing ? " (test sender: only reaches your Resend account's own address)" : ''}`, testing };
}

/** Keeps sent mail in memory (tests). */
export class MemoryMailer implements Mailer {
  sent: Email[] = [];
  async send(email: Email): Promise<void> {
    this.sent.push(email);
  }
  /** The first URL in the latest message to `to`. */
  lastLink(to: string): string | null {
    const mail = [...this.sent].reverse().find((m) => m.to === to);
    return mail?.text.match(/https?:\/\/\S+/)?.[0] ?? null;
  }
}
