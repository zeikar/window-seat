import { describe, expect, it } from 'vitest';
import { flicker, lumas, unlike } from './flicker';

const frames = (count: number, pixels: number, at: (k: number, i: number) => number): Float32Array[] =>
  Array.from({ length: count }, (_, k) => Float32Array.from({ length: pixels }, (_, i) => at(k, i)));

describe('what flickers (#267)', () => {
  it('is nothing in a picture that stands still or changes evenly', () => {
    for (const at of [(_: number, i: number) => i, (k: number, i: number) => 10 * k + i]) {
      const { mean, blinking } = flicker(frames(6, 50, at));
      expect([mean, blinking]).toEqual([0, 0]);
    }
  });

  it('is what goes there and back, by as many levels as it goes', () => {
    const { mean, blinking, most } = flicker(frames(7, 10, (k, i) => (i === 3 ? 100 + 20 * (k % 2) : 50)));
    expect(mean).toBeCloseTo(2);
    expect(blinking).toBeCloseTo(0.1);
    expect([most[3], most[4]]).toEqual([20, 0]);
  });

  it('tells two frames of one view apart, and a colour’s brightness', () => {
    expect(unlike(Float32Array.of(1, 2, 3, 4), Float32Array.of(1, 2, 3, 5))).toBe(0.25);
    expect(lumas([255, 255, 255, 255, 0, 0, 0, 255])[0]).toBeCloseTo(255, 3);
  });
});
