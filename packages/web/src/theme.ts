// Dark, light, or whatever the system uses. Stored per browser; index.html applies it before the first paint.
export type Theme = 'dark' | 'light' | 'system';
export const THEMES: { id: Theme; label: string }[] = [
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'system', label: 'Match system' },
];

export function parseTheme(value: string | null | undefined): Theme {
  return value === 'light' || value === 'system' ? value : 'dark';
}

export const currentTheme = (): Theme => parseTheme(document.documentElement.dataset.theme);

export function setTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem('theme', theme);
  } catch {
    // Storage is blocked: the choice lasts until the page is reloaded.
  }
}

/** An account page's address, telling it the current theme and where this app is, so it looks the same and leads back here. */
export function accountPageUrl(url: string, theme: Theme = currentTheme(), app = location.origin): string {
  const u = new URL(url);
  u.searchParams.set('theme', theme);
  u.searchParams.set('app', app);
  return u.toString();
}
