import { describe, expect, it } from 'vitest';
import { CARD_STEPS, CardDepths, depthStep } from './depthSteps';

describe('the depths of cards that overlap (#240)', () => {
  it('knows what a 24-bit depth buffer tells apart', () => {
    // The window depth of a point `z` away, for near 0.1 m and a far plane without end.
    const depth = (z: number): number => (1 - 0.1 / z) * 2 ** 24;
    for (const m of [20, 100, 300, 450]) expect(depth(m + depthStep(m)) - depth(m)).toBeCloseTo(1, 1);
  });

  it('sets a row of them apart, leaves the others where they stand, and keeps clear of the next chunk\'s', () => {
    const row = (other: boolean): { from: number; depth: number }[] => {
      const cards = new CardDepths(64, 3);
      cards.start(other);
      return Array.from({ length: 40 }, (_, i) => ({ from: i * 2, depth: cards.place(100, i * 2, i * 2 + 5) }));
    };
    const [here, next] = [row(false), row(true)];
    const least = CARD_STEPS * depthStep(100) * 0.99;
    for (const [i, a] of here.entries()) {
      for (const b of [...here.slice(i + 1), ...next]) if (Math.abs(a.from - b.from) < 5) expect(Math.abs(a.depth - b.depth)).toBeGreaterThan(least);
      // However long the row, no card is far from where it was put.
      expect(a.depth - 100).toBeLessThan(0.3);
    }
    const alone = new CardDepths(4, 3);
    alone.start(false);
    expect(alone.place(50, 0, 5)).toBe(50);
    expect(alone.place(50, 5, 10)).toBe(50);
    expect(alone.place(51, 0, 5)).toBe(51);
    // A new chunk's cards know nothing of the last one's.
    alone.start(false);
    expect(alone.place(50, 0, 5)).toBe(50);
  });
});
