// Where the chess app is, so these pages can lead back to it: the website they're part of, or the
// app on this computer. The app says so when it opens them (?app=…), and it's remembered.

const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

export const isLocalApp = (app: string, own: string): boolean => app !== own && LOOPBACK.test(app);

/** The app's address. Only this website and this computer's own addresses count, so a crafted link can't turn the header into a way to another site. */
export function appOrigin(given: string | null, remembered: string | null, own: string): string {
  for (const v of [given, remembered]) if (v && (v === own || LOOPBACK.test(v))) return v;
  return own;
}

/**
 * What went wrong before this page opened (?error=…): an email confirmation link that didn't work,
 * or Google sign-in. Better Auth writes the codes of its links in capitals.
 */
export function arrivalError(search: string): string | null {
  const error = new URLSearchParams(search).get('error');
  if (error === null) return null;
  if (error === 'TOKEN_EXPIRED') return 'That confirmation link has expired. Sign in with your email and password and we’ll send a new one.';
  if (error === 'INVALID_USER') return 'That confirmation link is for another account. Sign out of this one, then open it again.';
  if (/^[A-Z_]+$/.test(error)) return 'That confirmation link doesn’t work. Sign in with your email and password and we’ll send a new one.';
  return 'Google sign-in didn’t finish. Try again, or use your email.';
}

/** Where to go after signing in (?next=/settings): only a page of this website, else null. */
export function nextPage(next: string | null, own: string): string | null {
  if (!next?.startsWith('/')) return null;
  try {
    const url = new URL(next, own);
    return url.origin === own ? url.pathname + url.search : null;
  } catch {
    return null;
  }
}
