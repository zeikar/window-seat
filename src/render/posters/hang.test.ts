import { describe, expect, it } from 'vitest';
import { atlasSize, posterUv } from './atlas';
import { fitBeside, hangPosters, OVER_SIDES, POSTER_PLACES, ROW_PLACES, SEEN_PLACES } from './hang';
import { SHEETS, type Sheet } from './sheets';

const SEEDS = Array.from({ length: 400 }, (_, i) => i * 7919);
/** The first lines of all, and as many spread over the seeds there are, to the last one. */
const MANY = [...Array.from({ length: 1000 }, (_, i) => i), ...Array.from({ length: 1000 }, (_, i) => (i * 2654435761) % 2 ** 32), 2 ** 31 - 1, 2 ** 31, 2 ** 32 - 1];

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

  it('finds its order at once: no seed sends it searching through dead ends', () => {
    // The last five took hundreds of thousands of tries, up to half a second, before the search gave up early.
    for (const seed of [...MANY, 27010, 14697, 3826000443, 2718100166, 2552690372]) {
      const work = { tries: 0 };
      hangPosters(seed, work);
      expect(work.tries, `seed ${seed}`).toBeLessThan(2000);
    }
  });

  it('lets every sheet come over the middle of the window', () => {
    const middle = new Set(SEEDS.flatMap((seed) => hangPosters(seed).slice(ROW_PLACES / 2 - 4, ROW_PLACES / 2 + 4)));
    expect(middle.size).toBe(Object.keys(SHEETS).length);
  });
});

describe('the figures in the row', () => {
  const figures = (seed: number): boolean[] => hangPosters(seed).map((name) => (SHEETS[name] as Sheet).picture?.face !== undefined);

  it('has one or two in what an ordinary window shows, for every seed', () => {
    for (const seed of MANY) {
      const row = figures(seed).slice(0, ROW_PLACES);
      const whole = row.slice(SEEN_PLACES.from, SEEN_PLACES.to + 1).filter(Boolean).length;
      const cut = row.slice(SEEN_PLACES.from - 1, SEEN_PLACES.to + 2).filter(Boolean).length;
      expect(whole, `seed ${seed}`).toBeGreaterThanOrEqual(1);
      expect(cut, `seed ${seed}`).toBeLessThanOrEqual(2);
    }
  });

  it('never hangs two side by side, nor one at each side of the window', () => {
    for (const seed of MANY) {
      const all = figures(seed);
      for (let i = 1; i < ROW_PLACES; i++) expect(all[i - 1]! && all[i]!, `seed ${seed}, place ${i}`).toBe(false);
      expect(all.slice(ROW_PLACES).filter(Boolean).length, `seed ${seed}`).toBeLessThanOrEqual(1);
    }
  });

  it('hangs none over one beside the window', () => {
    for (const seed of MANY) {
      const all = figures(seed);
      OVER_SIDES.forEach((places, side) => {
        if (all[ROW_PLACES + side]) expect(places.some((place) => all[place]), `seed ${seed}`).toBe(false);
      });
    }
  });

  it('lets each of them come before an ordinary window', () => {
    const met = new Set(MANY.flatMap((seed) => hangPosters(seed).slice(SEEN_PLACES.from, SEEN_PLACES.to + 1)).filter((name) => (SHEETS[name] as Sheet).picture?.face));
    expect(met.size).toBe(Object.values(SHEETS).filter((sheet) => (sheet as Sheet).picture?.face).length);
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
