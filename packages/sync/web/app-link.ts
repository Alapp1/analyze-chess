// Where the chess app is, so these pages can lead back to it: the website they're part of, or the
// app on this computer. The app says so when it opens them (?app=…), and it's remembered.

const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

export const isLocalApp = (app: string, own: string): boolean => app !== own && LOOPBACK.test(app);

/** The app's address. Only this website and this computer's own addresses count, so a crafted link can't turn the header into a way to another site. */
export function appOrigin(given: string | null, remembered: string | null, own: string): string {
  for (const v of [given, remembered]) if (v && (v === own || LOOPBACK.test(v))) return v;
  return own;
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
