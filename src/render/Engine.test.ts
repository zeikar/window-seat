import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('Engine', () => {
  it('imports nothing from src/ui/', () => {
    const source = readFileSync(new URL('./Engine.ts', import.meta.url), 'utf8');
    const specifiers = [
      ...source.matchAll(
        /\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g,
      ),
    ].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
    expect(specifiers.length).toBeGreaterThan(0);
    for (const spec of specifiers) expect(spec, spec).not.toMatch(/(^|\/)ui(\/|$)/);
  });
});
