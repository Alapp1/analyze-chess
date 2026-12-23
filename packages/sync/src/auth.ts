// Accounts: email + password (verified email, password reset), Google sign-in, two-factor
// authentication (TOTP apps and backup codes) and passkeys. Built on Better Auth, storing
// everything in our own SQLite database. Devices (the local app, later iOS) use bearer tokens.
import { passkey } from '@better-auth/passkey';
import { APP_TITLE } from '@app/core';
import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { bearer, twoFactor } from 'better-auth/plugins';
import type { Database } from 'bun:sqlite';
import type { Mailer } from './mailer.ts';

export const MIN_PASSWORD_LENGTH = 10;

/** Header carrying the client's IP address, for rate limiting. Only the server may set it. */
export const CLIENT_IP_HEADER = 'x-client-ip';

export interface AuthConfig {
  db: Database;
  /** Public URL of the sync service, e.g. https://chess-analyze.fly.dev. */
  baseURL: string;
  /** At least 32 random characters; signs sessions and encrypts 2FA secrets. */
  secret: string;
  mailer: Mailer;
  /** Google sign-in is enabled when both are set. */
  google?: { clientId: string; clientSecret: string };
  /** Other origins allowed to call the auth API (e.g. the Vite dev server). */
  trustedOrigins?: string[];
  /** Turn off rate limiting (tests). */
  rateLimit?: boolean;
}

export function createAuth(config: AuthConfig) {
  const url = new URL(config.baseURL);
  return betterAuth({
    appName: APP_TITLE,
    baseURL: config.baseURL,
    secret: config.secret,
    database: config.db,
    trustedOrigins: config.trustedOrigins ?? [],
    telemetry: { enabled: false },
    rateLimit: { enabled: config.rateLimit ?? true },
    // main.ts sets this header from the connection (or Fly's proxy), overwriting anything a client sent.
    advanced: { ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] } },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await config.mailer.send({
          to: user.email,
          subject: `Reset your ${APP_TITLE} password`,
          text: `Someone asked to reset the password for this account. If it was you, open this link:\n${url}\n\nIf not, you can ignore this email.`,
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await config.mailer.send({
          to: user.email,
          subject: `Confirm your email for ${APP_TITLE}`,
          text: `Open this link to confirm your email address:\n${url}`,
        });
      },
    },
    socialProviders: config.google ? { google: { clientId: config.google.clientId, clientSecret: config.google.clientSecret } } : {},
    // Google sign-in joins an existing account with the same email only if that account's email
    // was verified here (Better Auth's default), so nobody can pre-register someone else's email.
    account: { accountLinking: { enabled: true } },
    plugins: [
      // Accounts without a password (Google or passkey only) can still turn on two-factor.
      twoFactor({ issuer: APP_TITLE, allowPasswordless: true }),
      passkey({ rpID: url.hostname, rpName: APP_TITLE, origin: url.origin }),
      bearer(),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

/** Creates or updates the auth tables. Safe to run on every start. */
export async function migrateAuth(config: AuthConfig): Promise<void> {
  const { runMigrations } = await getMigrations(createAuth(config).options);
  await runMigrations();
}
