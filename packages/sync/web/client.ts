import { passkeyClient } from '@better-auth/passkey/client';
import { twoFactorClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';
import { appOrigin } from './app-link.ts';

/** Better Auth's browser client for this service (same origin). */
export const authClient = createAuthClient({
  plugins: [twoFactorClient(), passkeyClient()],
});

export interface ServiceConfig {
  google: boolean;
  /** Email only reaches the person running the service, so nobody else can confirm an address. */
  emailTesting: boolean;
  /** The site's current address, when this page was opened at an old one. */
  moved?: string;
}

export async function getConfig(): Promise<ServiceConfig> {
  const res = await fetch('/api/config');
  return res.ok ? ((await res.json()) as ServiceConfig) : { google: false, emailTesting: false };
}

/** Error text from a Better Auth result. */
export function errorText(error: { message?: string; status?: number } | null | undefined, fallback = 'Something went wrong.'): string {
  return error?.message || fallback;
}

export function currentAppOrigin(): string {
  const given = new URLSearchParams(location.search).get('app');
  let remembered: string | null = null;
  try {
    remembered = localStorage.getItem('app');
  } catch {
    // Storage is blocked.
  }
  const app = appOrigin(given, remembered, location.origin);
  try {
    if (app === given) localStorage.setItem('app', app);
  } catch {
    // The same.
  }
  return app;
}
