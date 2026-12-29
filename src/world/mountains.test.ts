import { describe, expect, it } from 'vitest';
import { CAMERA_HEIGHT, MOUNTAINS, RIDGE_LAYERS } from '../config';
import { GOLDEN_HOUR, NIGHT } from '../palette';
import { segmentIndexAt, segmentStretches } from './biomes';
import { ridgeScale } from './coast';
import { generateChunkRidges, ridgeHeight } from './generate';
import { rangeIn, withMountains, type MountainRange } from './mountains';

const SEEDS = [1, 7, 319, 451, 1999, 4108642548, 2900000017, 4294967295];
const RISING = MOUNTAINS.layers.map(({ layer }) => layer);
const FARTHEST = RIDGE_LAYERS.length - 1;

/** The ranges of the first cells of every seed, on either side of the line's zero. */
function ranges(): { seed: number; cell: number; range: MountainRange }[] {
  return SEEDS.flatMap((seed) => [-2, -1, 0, 1, 2].flatMap((cell) => {
    const range = rangeIn(seed, cell);
    return range ? [{ seed, cell, range }] : [];
  }));
}

/** The highest point of a ridge in a range, away from the coast's pull. */
function crest(seed: number, layer: number, range: MountainRange): { at: number; height: number } {
  const best = { at: 0, height: 0 };
  for (let d = range.from; d <= range.to; d += 10) {
    const height = withMountains(seed, layer, d, RIDGE_LAYERS[layer]!.minHeight);
    if (height > best.height) Object.assign(best, { at: d, height });
  }
  return best;
}

describe('the mountains (#272)', () => {
  it('stand along stretches kilometres long, each within its own cell, with open plain between', () => {
    const found = ranges();
    expect(found.length).toBeGreaterThan(SEEDS.length * 2);
    for (const { cell, range } of found) {
      expect(range.to - range.from).toBeGreaterThan(5000);
      expect(range.from).toBeGreaterThanOrEqual(cell * MOUNTAINS.cellM);
      expect(range.to).toBeLessThanOrEqual((cell + 1) * MOUNTAINS.cellM);
    }
    // How much of the line has a head clear of the woods before the window.
    let places = 0;
    let seen = 0;
    for (const seed of SEEDS) {
      for (let at = 0; at < 60_000; at += 500) {
        places++;
        for (let x = -1500; x <= 1500; x += 100) {
          if (ridgeHeight(seed, FARTHEST, at + x) < 205) continue;
          seen++;
          break;
        }
      }
    }
    expect(seen / places).toBeGreaterThan(0.2);
    expect(seen / places).toBeLessThan(0.45);
  });

  it('are the same whatever was asked before, and in every chunk they reach', () => {
    const asked = ranges().map(({ seed, cell }) => JSON.stringify(rangeIn(seed, cell)));
    expect(ranges().reverse().map(({ seed, cell }) => JSON.stringify(rangeIn(seed, cell))).reverse()).toEqual(asked);
    const { seed, range } = ranges()[0]!;
    const middle = Math.floor((range.from + range.to) / 2 / 200);
    const there = generateChunkRidges(seed, middle);
    generateChunkRidges(seed + 1, middle);
    expect(generateChunkRidges(seed, middle)).toEqual(there);
    for (const layer of RISING) expect(there.ridges[layer]!.heights[3]).toBe(ridgeHeight(seed, layer, there.start + 3 * there.ridges[layer]!.step));
  });

  it('leave the two wooded ridges, and all of them between the ranges, as they are', () => {
    for (const { seed, range } of ranges()) {
      for (const layer of RIDGE_LAYERS.keys()) {
        for (const d of [range.from, range.to]) expect(withMountains(seed, layer, d, 50)).toBe(50);
        if (RISING.some((l) => l === layer)) continue;
        for (let d = range.from; d < range.to; d += 97) expect(withMountains(seed, layer, d, 50)).toBe(50);
      }
    }
  });

  it('rise out of the plain without a step, and are nowhere a wall', () => {
    for (const { seed, range } of ranges()) {
      for (const layer of RISING) {
        const plain = 40;
        // The foot of the rise: nothing for the first hundred metres.
        expect(Math.abs(withMountains(seed, layer, range.from + 100, plain) - plain)).toBeLessThan(1);
        expect(Math.abs(withMountains(seed, layer, range.to - 100, plain) - plain)).toBeLessThan(1);
        let previous = plain;
        for (let d = range.from; d <= range.to; d += 5) {
          const h = withMountains(seed, layer, d, plain);
          expect(Math.abs(h - previous) / 5, `seed ${seed}, layer ${layer} at ${d}`).toBeLessThan(0.75);
          previous = h;
        }
      }
    }
  });

  it('have one leading peak, over saddles and foothills that look lower', () => {
    for (const { seed, range } of ranges()) {
      const [lead, ...others] = range.peaks[FARTHEST]!;
      const top = crest(seed, FARTHEST, range);
      expect(Math.abs(top.at - lead!.at), `seed ${seed}`).toBeLessThan(120);
      const height = (d: number): number => withMountains(seed, FARTHEST, d, RIDGE_LAYERS[FARTHEST]!.minHeight);
      for (const peak of others) expect(height(peak.at)).toBeLessThan(0.95 * top.height);
      // To either side the crest comes down by a quarter and more within its flank's length.
      for (const side of [-1, 1]) {
        const low = Math.min(...Array.from({ length: 40 }, (_, i) => height(lead!.at + side * i * 40)));
        expect(low).toBeLessThan(0.75 * top.height);
      }
      // As the eye sees them, by height over distance.
      const nearer = crest(seed, FARTHEST - 1, range);
      expect((nearer.height - CAMERA_HEIGHT) / RIDGE_LAYERS[FARTHEST - 1]!.depth).toBeLessThan((top.height - CAMERA_HEIGHT) / RIDGE_LAYERS[FARTHEST]!.depth);
    }
  });

  it('never hide the moon, whose middle stands over the highest peak, nor the golden hour’s sun', () => {
    // How high a light stands in the window's plane, over the distance to a ridge.
    const rise = ({ sunElevationDeg, sunAzimuthDeg }: typeof NIGHT): number => Math.tan((sunElevationDeg * Math.PI) / 180) / Math.cos((sunAzimuthDeg * Math.PI) / 180);
    for (const { seed, range } of ranges()) {
      for (const layer of RISING) {
        const seen = (crest(seed, layer, range).height - CAMERA_HEIGHT) / RIDGE_LAYERS[layer]!.depth;
        expect(seen, `seed ${seed}, layer ${layer}`).toBeLessThan(rise(NIGHT));
        expect(seen).toBeLessThan(0.4 * rise(GOLDEN_HOUR));
      }
    }
  });

  it('have their middle clear of the coasts, and go down to the sea with the other ridges', () => {
    let coasts = 0;
    for (const { seed, range } of ranges()) {
      expect(ridgeScale(seed, (range.from + range.to) / 2, FARTHEST), `seed ${seed}`).toBeGreaterThan(0.6);
      for (let k = segmentIndexAt(seed, range.from); k <= segmentIndexAt(seed, range.to); k++) {
        for (const { biome, start, end } of segmentStretches(seed, k)) {
          if (biome !== 'coast') continue;
          coasts++;
          for (const layer of RISING) expect(ridgeHeight(seed, layer, (start + end) / 2)).toBe(0);
        }
      }
    }
    expect(coasts).toBeGreaterThan(0);
  });
});
