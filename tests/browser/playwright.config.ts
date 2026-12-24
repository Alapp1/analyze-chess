// The website in a real browser.  `bun run test:browser` (after `bun run build`)
//
// Starts its own server with an empty database, or tests the one at BASE_URL.
// CHROMIUM=/usr/bin/chromium uses that browser instead of the one Playwright downloads.
import { defineConfig } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 4499;
const external = process.env.BASE_URL;

function ownServer() {
  const dir = mkdtempSync(join(tmpdir(), 'postblunder-test-'));
  return {
    // Without .env, so a test can never use the real email or Google keys.
    command: 'bun --no-env-file tests/browser/make-puzzles.ts "$PUZZLES_DB_PATH" && bun --no-env-file packages/sync/src/main.ts',
    cwd: join(import.meta.dirname, '../..'),
    env: { PORT: String(PORT), SYNC_DB_PATH: join(dir, 'sync.db'), CACHE_DB_PATH: join(dir, 'cache.db'), PUZZLES_DB_PATH: join(dir, 'puzzles.db') },
    url: `http://localhost:${PORT}/api/health`,
  };
}

export default defineConfig({
  testDir: '.',
  testMatch: '*.e2e.ts', // not *.test.ts, which `bun test` would pick up
  outputDir: '../../test-results',
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: external ?? `http://localhost:${PORT}`,
    viewport: { width: 1280, height: 800 },
    launchOptions: { executablePath: process.env.CHROMIUM || undefined },
    trace: 'retain-on-failure',
  },
  webServer: external ? undefined : ownServer(),
});
