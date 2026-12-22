import { describe, expect, it } from 'vitest';
import { panelVariant } from './panels';

describe('panelVariant', () => {
  it('is the same for a place whenever it is asked, and differs between seeds and rows', () => {
    const at = (seed: number, row: number) => Array.from({ length: 64 }, (_, i) => panelVariant(seed, i - 32, row, 4));
    expect(at(7, 0)).toEqual(at(7, 0));
    expect(at(7, 0)).not.toEqual(at(8, 0));
    expect(at(7, 0)).not.toEqual(at(7, 1));
  });

  it('draws on every panel, turned every way, about evenly, whatever the sign of the place', () => {
    const seen = new Map<string, number>();
    const n = 4000;
    for (let i = -n / 2; i < n / 2; i++) {
      const v = panelVariant(7, i, 0, 4);
      expect(v.panel).toBeGreaterThanOrEqual(0);
      expect(v.panel).toBeLessThan(4);
      const key = `${v.panel}${v.flipU}${v.flipV}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    expect(seen.size).toBe(16);
    for (const [key, count] of seen) expect(count / (n / 16), key).toBeGreaterThan(0.7);
  });
});
