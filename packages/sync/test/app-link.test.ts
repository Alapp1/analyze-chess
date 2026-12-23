import { expect, test } from 'bun:test';
import { appOrigin, isLocalApp, nextPage } from '../web/app-link.ts';

const SITE = 'https://x.fly.dev';

test('leads back to the website or the app on this computer, and nowhere else', () => {
  expect(appOrigin('http://localhost:5173', 'http://localhost:4321', SITE)).toBe('http://localhost:5173');
  expect(appOrigin(null, 'http://127.0.0.1:4321', SITE)).toBe('http://127.0.0.1:4321');
  expect(appOrigin(SITE, 'http://localhost:4321', SITE)).toBe(SITE);
  expect(appOrigin(null, null, SITE)).toBe(SITE);
  for (const bad of ['https://evil.example', 'http://localhost.evil.example', 'http://localhost:1@evil.example', 'javascript:alert(1)', 'http://localhost:4321/path', ''])
    expect(appOrigin(bad, null, SITE)).toBe(SITE);
  expect(isLocalApp('http://localhost:4321', SITE)).toBe(true);
  expect(isLocalApp('http://localhost:4400', 'http://localhost:4400')).toBe(false);
});

test('after signing in, only goes to a page of this website', () => {
  expect(nextPage('/settings?account=connected', SITE)).toBe('/settings?account=connected');
  for (const bad of [null, '', 'settings', 'https://evil.example', '//evil.example', '/\\evil.example', '/\t/evil.example', 'javascript:alert(1)']) expect(nextPage(bad, SITE)).toBeNull();
});
