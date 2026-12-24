// Enforces the portability rules from docs/architecture.md:
// core has no Bun/Node APIs or I/O, and web never imports server.
import { describe, expect, test } from 'bun:test';
import { Glob } from 'bun';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');

function importsIn(dir: string): { file: string; spec: string }[] {
  if (!existsSync(dir)) return [];
  const out: { file: string; spec: string }[] = [];
  for (const file of new Glob('**/*.{ts,tsx}').scanSync(dir)) {
    const text = readFileSync(join(dir, file), 'utf8');
    for (const m of text.matchAll(/(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      out.push({ file, spec: m[1] ?? m[2] ?? m[3]! });
    }
  }
  return out;
}

const NODE_BUILTINS = ['fs', 'path', 'os', 'child_process', 'net', 'http', 'https', 'crypto', 'process', 'stream', 'worker_threads'];

describe('architecture', () => {
  test('core/src imports no Bun, Node or server modules', () => {
    const bad = importsIn(join(ROOT, 'packages/core/src')).filter(
      ({ spec }) =>
        spec === 'bun' ||
        spec.startsWith('bun:') ||
        spec.startsWith('node:') ||
        NODE_BUILTINS.includes(spec.split('/')[0]!) ||
        spec.includes('@app/server') ||
        spec.includes('@app/web'),
    );
    expect(bad).toEqual([]);
  });

  test('web never imports server', () => {
    const bad = importsIn(join(ROOT, 'packages/web/src')).filter(
      ({ spec }) => spec.includes('@app/server') || spec.includes('packages/server') || spec.includes('../server'),
    );
    expect(bad).toEqual([]);
  });

  test('the scanner actually finds imports', () => {
    expect(importsIn(join(ROOT, 'packages/core/src')).some(({ spec }) => spec === 'chessops')).toBe(true);
  });
});
