// Outgoing email (verification and password reset). Production needs a real provider; until one
// is chosen, the console mailer prints messages so the flows work in development.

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
