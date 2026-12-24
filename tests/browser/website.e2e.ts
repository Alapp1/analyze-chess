// What a visitor does first, on the real server with the real browser Stockfish. The unit tests
// cover the details; these notice when a page doesn't load or the parts don't work together.
import { expect, test as base, type Browser, type Page } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';

/** Uncaught errors in the pages of the current test (a worker runs one test at a time). */
const errors: string[] = [];

/** Every test also fails on an uncaught error in a page. */
const test = base.extend<{ pageErrors: void }>({
  pageErrors: [
    async ({ page }, use) => {
      errors.length = 0;
      page.on('pageerror', (e) => errors.push(e.message));
      await use();
      expect(errors, 'uncaught errors in the page').toEqual([]);
    },
    { auto: true },
  ],
});

/** Continues without an account, with a chess.com username but without asking chess.com about it. */
async function startAsGuest(page: Page) {
  await page.route(/\/api\/(games\/recent|months)(\?|$)/, (route) => route.fulfill({ json: [] }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Continue without an account' }).click();
  await expect(page.getByRole('heading', { name: /username/i })).toBeVisible();
  const status = await page.evaluate(async () => (await fetch('/api/settings', { method: 'PUT', body: JSON.stringify({ username: 'test-player' }) })).status);
  expect(status).toBe(200);
}

/**
 * Makes an account, and signs in to it in as many separate browsers as asked. The link that confirms
 * the address is made here instead of read from an email: a server on localhost signs with the
 * development secret (packages/sync/src/main.ts).
 */
async function signedInBrowsers(browser: Browser, count: number): Promise<Page[]> {
  const email = `test-${crypto.randomUUID()}@example.com`;
  const password = 'correct horse battery';
  const part = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const seconds = Math.floor(Date.now() / 1000);
  const unsigned = `${part({ alg: 'HS256' })}.${part({ email, iat: seconds, exp: seconds + 600 })}`;
  const token = `${unsigned}.${createHmac('sha256', 'development-only-secret-do-not-use-in-production').update(unsigned).digest('base64url')}`;
  const pages: Page[] = [];
  for (let i = 0; i < count; i++) {
    const page = await (await browser.newContext()).newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(/\/api\/(games\/recent|months)(\?|$)/, (route) => route.fulfill({ json: [] }));
    await page.goto('/privacy');
    const status = await page.evaluate(
      async ({ first, email, password, token }) => {
        const post = async (path: string, body: object): Promise<Response> => {
          const res = await fetch(`/api/auth/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
          if (res.status !== 429) return res;
          await new Promise((r) => setTimeout(r, 2000)); // attempts are limited to a few in ten seconds
          return post(path, body);
        };
        if (first) {
          await post('sign-up/email', { email, password, name: 'Test' });
          await fetch(`/api/auth/verify-email?token=${token}`);
        }
        const res = await post('sign-in/email', { email, password });
        if (first) await fetch('/api/settings', { method: 'PUT', body: JSON.stringify({ username: 'test-player' }) });
        return res.status;
      },
      { first: i === 0, email, password, token },
    );
    expect(status).toBe(200);
    pages.push(page);
  }
  return pages;
}

/** Hides the page, as when switching to another tab, or shows it again. */
async function setHidden(page: Page, hidden: boolean) {
  await page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { value: h, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

type Side = 'white' | 'black';

/** The middle of a square on the screen, with `bottom` at the bottom of the board. */
async function squareCenter(page: Page, square: string, bottom: Side) {
  const box = (await page.locator('.board').boundingBox())!;
  const size = box.width / 8;
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const [col, row] = bottom === 'white' ? [file, 7 - rank] : [7 - file, rank];
  return { x: box.x + (col + 0.5) * size, y: box.y + (row + 0.5) * size };
}

/** Moves a piece by clicking its square and then the target. */
async function move(page: Page, uci: string, bottom: Side) {
  for (const square of [uci.slice(0, 2), uci.slice(2, 4)]) {
    const { x, y } = await squareCenter(page, square, bottom);
    await page.mouse.click(x, y);
  }
}

/** Waits until the board highlights this move as the last one played. */
async function expectLastMove(page: Page, uci: string, bottom: Side) {
  await expect
    .poll(async () => {
      const target = await squareCenter(page, uci.slice(2, 4), bottom);
      const boxes = await page.locator('.board square.last-move').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
      return boxes.some((b) => target.x > b.left && target.x < b.right && target.y > b.top && target.y < b.bottom);
    }, `${uci} on the board`)
    .toBe(true);
}

test('reviews a pasted game with Stockfish in the browser', async ({ page }) => {
  await startAsGuest(page);
  await page.goto('/games');
  await page.getByRole('button', { name: 'Import PGN' }).click();
  await page.getByPlaceholder('Paste PGN here…').fill('[White "test-player"]\n[Black "Opponent"]\n[Result "1-0"]\n\n1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0');
  await page.getByRole('button', { name: 'Review', exact: true }).click();

  // The full analysis is done once the progress bar is gone and both players have an accuracy.
  const accuracies = page.getByTitle('Accuracy', { exact: true });
  await expect(accuracies).toHaveCount(2, { timeout: 60_000 });
  await expect(page.locator('.progress')).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Nf6' }).getByTitle('Blunder')).toBeVisible();

  // It's kept in this browser, so opening it again doesn't start over.
  const before = await accuracies.allInnerTexts();
  await page.reload();
  await expect(accuracies).toHaveText(before);
  await expect(page.locator('.progress')).toHaveCount(0);
});

test('solves a puzzle and gains rating', async ({ page }) => {
  await startAsGuest(page);
  const loaded = page.waitForResponse((r) => r.url().includes('/api/puzzles/next'));
  await page.goto('/puzzles');
  const { fen, moves } = (await (await loaded).json()) as { fen: string; moves: string[] };
  const player = fen.split(' ')[1] === 'w' ? 'black' : 'white'; // the first move is the opponent's
  for (let i = 1; i < moves.length; i += 2) {
    await expectLastMove(page, moves[i - 1]!, player); // the prompt alone can still be the previous one
    await expect(page.getByText('Find the best move.')).toBeVisible();
    await move(page, moves[i]!, player);
  }
  await expect(page.getByText('Solved!')).toBeVisible();
  await expect(page.locator('.delta.up')).toBeVisible();
});

test('continues a Climb run after leaving it', async ({ page }) => {
  await startAsGuest(page);
  const loaded = page.waitForResponse((r) => r.url().includes('/api/puzzles/next'));
  await page.goto('/climb');
  await page.getByRole('button', { name: '3 minutes' }).click();
  const { fen, moves } = (await (await loaded).json()) as { fen: string; moves: string[] };
  const player = fen.split(' ')[1] === 'w' ? 'black' : 'white';
  for (let i = 1; i < moves.length; i += 2) {
    await expectLastMove(page, moves[i - 1]!, player);
    await expect(page.getByText(`${player === 'white' ? 'White' : 'Black'} to move`)).toBeVisible();
    await move(page, moves[i]!, player);
  }
  const score = page.locator('.rush-hud .big').first();
  const secondsLeft = async () => {
    const [minutes, seconds] = (await page.locator('.rush-hud .big').last().innerText()).split(':');
    return Number(minutes) * 60 + Number(seconds);
  };
  await expect(score).toHaveText('1');

  await page.getByRole('link', { name: 'Saved' }).click();
  await expect(page.getByText('Nothing saved yet')).toBeVisible();
  await page.goto('/climb'); // a full page load, as after closing the tab
  await expect(score).toHaveText('1');
  const left = await secondsLeft();
  await page.goto('/saved');
  await page.waitForTimeout(4000);
  await page.goto('/climb');
  await expect(score).toHaveText('1');
  expect(await secondsLeft()).toBeGreaterThanOrEqual(left - 2); // the clock stood still

  // An ended run doesn't come back.
  await page.getByRole('button', { name: 'End run' }).click();
  await expect(page.getByText('Run ended.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: '3 minutes' })).toBeVisible();
  await expect(score).toHaveCount(0);
});

test('a review made in one browser is there in another with the same account', async ({ browser }) => {
  const [one, two] = (await signedInBrowsers(browser, 2)) as [Page, Page];
  await one.goto('/games');
  await one.getByRole('button', { name: 'Import PGN' }).click();
  await one.getByPlaceholder('Paste PGN here…').fill('[White "test-player"]\n[Black "Opponent"]\n[Result "1-0"]\n\n1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0');
  const saved = one.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/api/kept/game/') && r.ok(), { timeout: 60_000 });
  await one.getByRole('button', { name: 'Review', exact: true }).click();
  await saved;
  const accuracies = (page: Page) => page.getByTitle('Accuracy', { exact: true });
  await expect(one.locator('.progress')).toHaveCount(0);
  const expected = await accuracies(one).allInnerTexts();

  // Without an engine, the second browser can only show what the account has.
  await two.route('**/engine/**', (route) => route.abort());
  await two.goto(new URL(one.url()).pathname);
  await expect(accuracies(two)).toHaveText(expected);
  await expect(two.locator('.progress')).toHaveCount(0);
});

test('a Climb run moves to another browser and back, and counts once', async ({ browser }) => {
  const [one, two] = (await signedInBrowsers(browser, 2)) as [Page, Page];
  const kept = (page: Page) => page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/api/kept/climb/') && r.ok());
  const score = (page: Page) => page.locator('.rush-hud .big').first();
  const loaded = one.waitForResponse((r) => r.url().includes('/api/puzzles/next'));
  await one.goto('/climb');
  await one.getByRole('button', { name: '3 minutes' }).click();
  const { fen, moves } = (await (await loaded).json()) as { fen: string; moves: string[] };
  const player = fen.split(' ')[1] === 'w' ? 'black' : 'white';
  for (let i = 1; i < moves.length; i += 2) {
    await expectLastMove(one, moves[i - 1]!, player);
    await expect(one.getByText(`${player === 'white' ? 'White' : 'Black'} to move`)).toBeVisible();
    await move(one, moves[i]!, player);
  }
  await expect(score(one)).toHaveText('1');
  const left = kept(one);
  await setHidden(one, true);
  await left;

  const taken = kept(two);
  await two.goto('/climb');
  await expect(score(two)).toHaveText('1');
  await taken;
  const ended = kept(two);
  await two.getByRole('button', { name: 'End run' }).click();
  await expect(two.getByText('Run ended.')).toBeVisible();
  await ended;

  // Back in the first browser, the run is over there too.
  await setHidden(one, false);
  await expect(one.getByRole('button', { name: '3 minutes' })).toBeVisible();
  await expect(score(one)).toHaveCount(0);
  const runs = await one.evaluate(async () => ((await (await fetch('/api/rush/stats')).json()) as { recent: unknown[] }).recent.length);
  expect(runs).toBe(1);
});

test('shows what was saved elsewhere on returning to the page', async ({ browser }) => {
  const [one, two] = (await signedInBrowsers(browser, 2)) as [Page, Page];
  await one.goto('/saved');
  await expect(one.getByText('Nothing saved yet')).toBeVisible();
  await setHidden(one, true);
  await two.evaluate(async () => {
    const id = crypto.randomUUID();
    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    await fetch(`/api/saved/${id}`, { method: 'PUT', body: JSON.stringify({ id, kind: 'line', startFen, moves: ['e2e4'], name: 'From my phone', note: '' }) });
  });
  await one.waitForTimeout(10_000); // a quick look elsewhere doesn't reload anything
  await setHidden(one, false);
  await expect(one.getByText('From my phone')).toBeVisible();
});

test('exports saved lines as PGN', async ({ page }) => {
  await startAsGuest(page);
  await page.evaluate(async () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    for (const [name, moves] of [['King’s pawn', ['e2e4', 'e7e5']], ['Queen’s pawn', ['d2d4']]] as const) {
      const id = crypto.randomUUID();
      await fetch(`/api/saved/${id}`, { method: 'PUT', body: JSON.stringify({ id, kind: 'line', startFen, moves, name, note: 'A note.' }) });
    }
  });
  await page.goto('/saved');
  const download = async (button: ReturnType<Page['getByRole']>) => {
    const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
    return { name: file.suggestedFilename(), text: await readFile(await file.path(), 'utf8') };
  };
  const card = page.getByRole('article').filter({ hasText: 'King’s pawn' });
  const one = await download(card.getByRole('button', { name: 'Export PGN' }));
  expect(one.name).toBe('king-s-pawn.pgn');
  expect(one.text).toContain('{ A note. } 1. e4 e5 *');
  const all = await download(page.getByRole('button', { name: 'Export all' }));
  expect(all.text.match(/\[Event /g)).toHaveLength(2);
});

test('shows the account and privacy pages', async ({ page }) => {
  await page.goto('/account');
  await expect(page.getByPlaceholder('Email')).toBeVisible();
  await expect(page.getByPlaceholder('Password')).toBeVisible();
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

/** On a phone the board spans the page, with nothing to its left or right. */
async function expectBoardAlone(page: Page, where: string) {
  await expect(page.locator('.board')).toBeVisible();
  const seen = await page.evaluate(() => {
    const board = document.querySelector('.board')!.getBoundingClientRect();
    const wrap = document.querySelector('.board-wrap')!;
    const beside = [...document.querySelectorAll('main *')]
      .filter((el) => !wrap.contains(el) && !el.contains(wrap))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        let { top, bottom } = r;
        // What a scrolling list hides has a place on the page too, but isn't seen there.
        for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
          if (getComputedStyle(up).overflowY === 'visible') continue;
          const box = up.getBoundingClientRect();
          [top, bottom] = [Math.max(top, box.top), Math.min(bottom, box.bottom)];
        }
        return r.width > 0 && bottom > top && top < board.bottom - 1 && bottom > board.top + 1;
      })
      .map((el) => el.className);
    // Measured from the page, not the window: `scrollbar-gutter` keeps space for a scrollbar that phones
    // don't have, and neither innerWidth nor clientWidth leaves it out while scrollbars are hidden.
    const body = document.body.getBoundingClientRect();
    return { left: board.left - body.left, right: body.right - board.right, sizes: `board ${board.width}, page ${body.width}, window ${innerWidth}`, beside };
  });
  expect(seen.beside, `${where}: beside the board`).toEqual([]);
  expect(seen.left, `${where}: left of the board (${seen.sizes})`).toBeLessThanOrEqual(20);
  expect(seen.right, `${where}: right of the board (${seen.sizes})`).toBeLessThanOrEqual(20);
}

test('a first visit opens on signing in, and leads back to the page that was asked for', async ({ page }) => {
  await page.goto('/explore');
  await expect(page.getByRole('heading', { name: 'Postblunder' })).toBeVisible();
  await expect(page.getByPlaceholder('Password', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByPlaceholder('Name (optional)')).toBeVisible();
  await page.getByRole('button', { name: 'Continue without an account' }).click();
  await expect(page).toHaveURL(/\/explore$/);
  await expect(page.getByRole('heading', { name: /username/i })).toBeVisible();
  // Known from now on: no sign-in page the next time.
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /username/i })).toBeVisible();
});

test('only accounts with a password are offered to change it', async ({ browser }) => {
  const [page] = await signedInBrowsers(browser, 1);
  await page!.goto('/account');
  await expect(page!.getByRole('button', { name: 'Change password' })).toBeVisible();
  await expect(page!.getByRole('heading', { name: 'Two-factor authentication' })).toBeVisible();
  // The same account, as if it had been made with Google.
  await page!.route('**/api/auth/list-accounts', (route) => route.fulfill({ json: [{ id: '1', providerId: 'google', accountId: '1', scopes: [] }] }));
  await page!.reload();
  await expect(page!.getByText('you sign in with Google')).toBeVisible();
  await expect(page!.getByRole('button', { name: 'Change password' })).toHaveCount(0);
  await expect(page!.getByRole('heading', { name: 'Two-factor authentication' })).toHaveCount(0);
});

test('every move category shows without scrolling, at any window size', async ({ page }) => {
  await startAsGuest(page);
  await page.goto('/games');
  await page.getByRole('button', { name: 'Import PGN' }).click();
  await page.getByPlaceholder('Paste PGN here…').fill('[White "test-player"]\n[Black "Opponent"]\n[Result "1-0"]\n\n1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0');
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  const counts = page.getByRole('list', { name: 'Moves by category' });
  await expect(counts).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.progress')).toHaveCount(0, { timeout: 60_000 });
  for (const [width, height] of [[1920, 1080], [1440, 900], [1440, 860], [1366, 768], [1280, 720], [1024, 768], [390, 664], [360, 640]] as const) {
    await page.setViewportSize({ width, height });
    const seen = await counts.evaluate((ul) => {
      scrollTo(0, 0);
      const items = [...ul.children].map((li) => li.getBoundingClientRect());
      const moves = document.querySelector('.moves')!.getBoundingClientRect();
      return {
        items: items.length,
        right: innerWidth - Math.max(...items.map((r) => r.right)),
        below: innerHeight - Math.max(...items.map((r) => r.bottom)),
        scrolls: ul.scrollHeight > ul.clientHeight + 1 || ul.scrollWidth > ul.clientWidth + 1,
        covered: items.some((r) => r.left < moves.right - 1 && r.right > moves.left + 1 && r.top < moves.bottom - 1 && r.bottom > moves.top + 1),
      };
    });
    const at = `${width}×${height}`;
    expect(seen.items, at).toBe(11); // the heading and ten categories
    expect(seen.scrolls, `${at}: the counts scroll`).toBe(false);
    expect(seen.covered, `${at}: the moves overlap the counts`).toBe(false);
    expect(seen.right, `${at}: space on the right`).toBeGreaterThanOrEqual(20);
    expect(seen.below, `${at}: space below`).toBeGreaterThanOrEqual(0);
  }
  // Still on the review, at the last phone size.
  await expectBoardAlone(page, 'review');
});

test('on a phone, nothing touches the edges of the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startAsGuest(page);
  for (const path of ['/', '/games', '/players', '/explore', '/openings', '/puzzles', '/climb', '/saved', '/settings', '/about', '/privacy', '/account']) {
    await page.goto(path);
    await expect(page.locator('main')).toBeVisible();
    await page.waitForLoadState('networkidle');
    const problems = await page.evaluate(() => {
      const found: string[] = [];
      if (document.documentElement.scrollWidth > innerWidth) found.push(`the page is ${document.documentElement.scrollWidth}px wide`);
      const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        const el = node.parentElement!;
        // The tabs may scroll sideways, and the board has its own letters and numbers.
        if (!node.textContent!.trim() || el.closest('script, style, .tabs, .app-tabs, .board') || !el.checkVisibility()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        let { left, right } = range.getBoundingClientRect();
        if (right <= left) continue;
        // Text cut off with "…" ends where its box does.
        for (let up: Element | null = el; up && up !== document.body; up = up.parentElement) {
          if (getComputedStyle(up).overflowX === 'visible') continue;
          const box = up.getBoundingClientRect();
          [left, right] = [Math.max(left, box.left), Math.min(right, box.right)];
        }
        if (left < 16 || right > innerWidth - 16) found.push(`“${node.textContent!.trim().slice(0, 40)}” from ${Math.round(left)} to ${Math.round(right)}`);
      }
      return found;
    });
    expect(problems, path).toEqual([]);
  }
});

test('on a phone, the board has the full width to itself', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await startAsGuest(page);
  for (const path of ['/explore', '/openings', '/puzzles']) {
    await page.goto(path);
    await expectBoardAlone(page, path);
  }

  // Openings: the list comes first, and picking an opening goes down to the board.
  await page.goto('/openings');
  const opening = page.getByRole('button', { name: /^Ruy Lopez/ }).first();
  await expect(opening).toBeInViewport();
  await expect(page.locator('.board')).not.toBeInViewport({ ratio: 1 });
  await opening.click();
  await expect(page.locator('.board')).toBeInViewport({ ratio: 1 });
});
