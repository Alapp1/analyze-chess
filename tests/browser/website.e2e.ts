// What a visitor does first, on the real server with the real browser Stockfish. The unit tests
// cover the details; these notice when a page doesn't load or the parts don't work together.
import { expect, test as base, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

/** Every test also fails on an uncaught error in the page. */
const test = base.extend<{ pageErrors: void }>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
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
