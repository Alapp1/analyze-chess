import { expect, test } from 'bun:test';
import { join } from 'node:path';

test('the account pages bundle', async () => {
  const result = await Bun.build({ entrypoints: [join(import.meta.dir, '..', 'web', 'index.html')], minify: false });
  expect(result.success).toBe(true);
  expect(result.outputs.some((o) => o.path.endsWith('.js'))).toBe(true);
}, 30_000);
