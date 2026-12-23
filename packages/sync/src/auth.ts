// Accounts: email + password (verified email, password reset), Google sign-in, two-factor
// authentication (TOTP apps and backup codes) and passkeys. Built on Better Auth, storing
// everything in our own SQLite database. Devices (the local app, later iOS) use bearer tokens.
import { passkey } from '@better-auth/passkey';
import { APP_TITLE } from '@app/core';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { getMigrations } from 'better-auth/db/migration';
import { bearer, twoFactor } from 'better-auth/plugins';
import type { Database } from 'bun:sqlite';
import type { Mailer } from './mailer.ts';

export const MIN_PASSWORD_LENGTH = 10;

/** Header carrying the client's IP address, for rate limiting. Only the server may set it. */
export const CLIENT_IP_HEADER = 'x-client-ip';

export interface AuthConfig {
  db: Database;
  /** Public URL of the sync service, e.g. https://postgambit.fly.dev. */
  baseURL: string;
  /** At least 32 random characters; signs sessions and encrypts 2FA secrets. */
  secret: string;
  mailer: Mailer;
  /** Removes what other parts of the service hold about a deleted account. */
  onUserDeleted?: (userId: string) => void;
  /** Google sign-in is enabled when both are set. */
  google?: { clientId: string; clientSecret: string };
  /** Other origins allowed to call the auth API (e.g. the Vite dev server). */
  trustedOrigins?: string[];
  /** Turn off rate limiting (tests). */
  rateLimit?: boolean;
}

/**
 * Removes the rows a deleted account leaves behind. The schema says ON DELETE CASCADE, but SQLite
 * only follows it with foreign keys switched on, so passkeys and two-factor secrets would stay.
 */
function removeUserRows(db: Database, userId: string): void {
  db.transaction(() => {
    for (const table of ['session', 'account', 'twoFactor', 'passkey']) db.query(`DELETE FROM "${table}" WHERE "userId" = ?`).run(userId);
    // Open password resets and remembered two-factor devices.
    db.query('DELETE FROM verification WHERE instr(value, ?) > 0').run(userId);
    if (db.query("SELECT 1 FROM sqlite_master WHERE name = 'app_auth_code'").get()) db.query('DELETE FROM app_auth_code WHERE user_id = ?').run(userId);
  })();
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
    rateLimit: { enabled: config.rateLimit ?? true, customRules: { '/delete-user': { window: 60, max: 5 } } },
    // main.ts sets this header from the connection (or Fly's proxy), overwriting anything a client sent.
    advanced: {
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      // Don't wait for email: how long "forgot password" takes would show whether the address has an
      // account. The promise already logs its own failure.
      backgroundTasks: { handler: () => {} },
    },
    user: {
      deleteUser: {
        enabled: true,
        afterDelete: async (user) => {
          removeUserRows(config.db, user.id);
          config.onUserDeleted?.(user.id);
          void config.mailer
            .send({
              to: user.email,
              subject: `Your ${APP_TITLE} account was deleted`,
              text: `Your ${APP_TITLE} account and everything synced with it have been deleted. This can't be undone.\n\nThis is the last email you'll get from us.`,
            })
            .catch((err: unknown) => console.error(err instanceof Error ? err.message : err));
        },
      },
    },
    hooks: {
      // Better Auth accepts a recent sign-in instead of the password. An account that has a password
      // must give it, so an unlocked browser isn't enough to delete it.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/delete-user' || (ctx.body as { password?: string } | undefined)?.password) return;
        const session = await getSessionFromCtx(ctx);
        if (!session) throw new APIError('UNAUTHORIZED', { message: 'Sign in first.' });
        const accounts = await ctx.context.internalAdapter.findAccounts(session.user.id);
        if (accounts.some((a) => a.providerId === 'credential')) throw new APIError('BAD_REQUEST', { message: 'Enter your password.' });
      }),
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      revokeSessionsOnPasswordReset: true,
      // The page can't say the address is taken without telling strangers who has an account, so the
      // email does. It must not confirm the address: someone else may have chosen that password.
      onExistingUserSignUp: async ({ user }) => {
        await config.mailer.send({
          to: user.email,
          subject: `You already have a ${APP_TITLE} account`,
          text: `Someone tried to create an account with this email address, which already has one. If it was you, sign in here:\n${url.origin}/account\n\nIf you usually continue with Google, do that. If you don't remember your password, choose "Forgot password?" there to set a new one.\n\nIf it wasn't you, you can ignore this email.`,
        });
      },
      sendResetPassword: async ({ user, url }) => {
        await config.mailer.send({
          to: user.email,
          subject: `Reset your ${APP_TITLE} password`,
          text: `Someone asked to reset the password for this account. If it was you, open this link within an hour:\n${url}\n\nIf not, you can ignore this email.`,
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true, // another link for someone who lost the first one
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await config.mailer.send({
          to: user.email,
          subject: `Confirm your email for ${APP_TITLE}`,
          text: `Open this link within an hour to confirm your email address:\n${url}\n\nIf you didn't create an account, you can ignore this email.`,
        });
      },
    },
    socialProviders: config.google ? { google: { clientId: config.google.clientId, clientSecret: config.google.clientSecret, prompt: 'select_account' } } : {},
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
