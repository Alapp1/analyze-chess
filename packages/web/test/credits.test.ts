import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { ARTWORK, DATA, SOFTWARE } from '../src/credits.ts';

const creditsMd = await Bun.file(join(import.meta.dir, '..', '..', '..', 'CREDITS.md')).text();

describe('About screen credits', () => {
  test('every credit also appears in CREDITS.md', () => {
    for (const c of [...SOFTWARE, ...ARTWORK, ...DATA]) expect(creditsMd).toContain(c.name);
  });

  test('every link is https', () => {
    for (const c of [...SOFTWARE, ...ARTWORK, ...DATA]) expect(c.url).toStartWith('https://');
  });
});
