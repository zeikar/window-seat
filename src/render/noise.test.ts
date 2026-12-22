import { describe, expect, it } from 'vitest';
import { createRandom } from '../sim/random';
import { fbm } from './noise';

/** The noise by its definition, a texel at a time, in single precision between octaves as {@link fbm} adds them. */
function reference(width: number, height: number, cellsX: number, cellsY: number, octaves: number, seed: number): Float32Array {
  const rng = createRandom(seed);
  const smooth = (t: number): number => t * t * (3 - 2 * t);
  const sums = new Float32Array(width * height);
  let total = 0;
  for (let k = 0; k < octaves; k++) {
    const cx = cellsX << k;
    const cy = cellsY << k;
    const lattice = Float32Array.from({ length: cx * cy }, () => rng.next());
    const at = (i: number, j: number): number => lattice[(((j % cy) + cy) % cy) * cx + (((i % cx) + cx) % cx)]!;
    for (let i = 0; i < sums.length; i++) {
      const fx = (((i % width) + 0.5) / width) * cx;
      const fy = ((Math.floor(i / width) + 0.5) / height) * cy;
      const [x, y] = [Math.floor(fx), Math.floor(fy)];
      const sx = Math.fround(smooth(fx - x));
      const top = at(x, y) + (at(x + 1, y) - at(x, y)) * sx;
      const bottom = at(x, y + 1) + (at(x + 1, y + 1) - at(x, y + 1)) * sx;
      sums[i]! += (top + (bottom - top) * smooth(fy - y)) * 0.5 ** k;
    }
    total += 0.5 ** k;
  }
  return sums.map((v) => v * (1 / total));
}

describe('the baked noise', () => {
  it('is its definition to the bit, for any number of octaves, however many are added at a time', () => {
    for (const octaves of [1, 2, 3, 4, 5]) {
      const drawn = fbm(48, 32, 5, 3, octaves, createRandom(7));
      expect(drawn, `${octaves} octaves`).toEqual(reference(48, 32, 5, 3, octaves, 7));
    }
    // Fewer texels than cells: a row may pass over a lattice row.
    expect(fbm(8, 6, 16, 16, 2, createRandom(3))).toEqual(reference(8, 6, 16, 16, 2, 3));
  });
});
