import { describe, expect, it } from 'vitest';
import { atlasSize, posterUv } from './atlas';
import { fitBeside, hangPosters, POSTER_PLACES, ROW_PLACES } from './hang';
import { SHEETS, type Sheet } from './sheets';

const SEEDS = Array.from({ length: 400 }, (_, i) => i * 7919);

describe('hangPosters', () => {
  it('hangs a sheet of its own in every place, the same for a seed each time', () => {
    for (const seed of SEEDS) {
      const hung = hangPosters(seed);
      expect(hung).toHaveLength(POSTER_PLACES);
      expect(new Set(hung).size, `seed ${seed}`).toBe(POSTER_PLACES);
    }
    expect(hangPosters(7)).toEqual(hangPosters(7));
    expect(new Set(SEEDS.map((seed) => hangPosters(seed).join())).size).toBe(SEEDS.length);
  });

  it('hangs no two of a kind or of a tone beside each other', () => {
    for (const seed of SEEDS) {
      const hung = hangPosters(seed);
      for (let i = 1; i < ROW_PLACES; i++) expect(fitBeside(hung[i - 1]!, hung[i]!), `seed ${seed}: ${hung[i - 1]}, ${hung[i]}`).toBe(true);
      expect(fitBeside(hung[ROW_PLACES]!, hung[ROW_PLACES + 1]!)).toBe(true);
    }
  });

  it('hangs beside the window a sheet full enough to be seen whole', () => {
    for (const seed of SEEDS) for (const name of hangPosters(seed).slice(ROW_PLACES)) expect((SHEETS[name] as Sheet).whole, name).toBe(true);
  });

  it('lets every sheet come over the middle of the window', () => {
    const middle = new Set(SEEDS.flatMap((seed) => hangPosters(seed).slice(ROW_PLACES / 2 - 4, ROW_PLACES / 2 + 4)));
    expect(middle.size).toBe(Object.keys(SHEETS).length);
  });
});

describe('posterUv', () => {
  it('gives every place a cell of its own, three by two, clear of the others', () => {
    const [width, height] = atlasSize(480);
    const cells = Array.from({ length: POSTER_PLACES }, (_, place) => posterUv(place));
    for (const [u0, v0, u1, v1] of cells) {
      expect(Math.min(u0, v0)).toBeGreaterThan(0);
      expect(Math.max(u1, v1)).toBeLessThan(1);
      expect((u1 - u0) * width).toBeCloseTo(480, 0);
      expect((v1 - v0) * height).toBeCloseTo(320, 0);
    }
    const gap = 15 / width;
    for (const [i, a] of cells.entries()) {
      for (const b of cells.slice(i + 1)) {
        const apart = Math.max(b[0] - a[2], a[0] - b[2], ((b[1] - a[3]) * height) / width, ((a[1] - b[3]) * height) / width);
        expect(apart).toBeGreaterThan(gap);
      }
    }
  });
});
