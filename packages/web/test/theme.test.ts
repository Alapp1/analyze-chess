import { describe, expect, test } from 'bun:test';
import { accountPageUrl, parseTheme } from '../src/theme.ts';
import { LABEL_META, LABEL_ORDER } from '../src/viewmodel.ts';

describe('theme', () => {
  test('and the app’s address are passed to the account pages without losing the rest of the address', () => {
    expect(accountPageUrl('https://a.example/app-login?state=x%26y', 'light', 'http://localhost:4321')).toBe('https://a.example/app-login?state=x%26y&theme=light&app=http%3A%2F%2Flocalhost%3A4321');
  });

  test('keeps a known choice, and is dark otherwise', () => {
    expect(parseTheme('light')).toBe('light');
    expect(parseTheme('system')).toBe('system');
    for (const v of ['dark', 'nope', '', null, undefined]) expect(parseTheme(v)).toBe('dark');
  });
});

describe('move labels', () => {
  const contrastWithWhite = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
  };

  test('every color is distinct and readable under its white symbol', () => {
    expect(new Set(LABEL_ORDER.map((l) => LABEL_META[l].color)).size).toBe(LABEL_ORDER.length);
    for (const l of LABEL_ORDER) expect(contrastWithWhite(LABEL_META[l].color)).toBeGreaterThan(2);
  });
});
