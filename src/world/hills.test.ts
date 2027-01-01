import { describe, expect, it } from 'vitest';
import { CAMERA_HEIGHT, RIDGE_CREST, RIDGE_CROWNS, RIDGE_LAYERS, SUN_DISC_RADIUS_DEG, TRACK_POLES, WOODED_HILLS } from '../config';
import { GOLDEN_HOUR, NIGHT } from '../palette';
import { hash } from '../sim/random';
import { ridgeScale } from './coast';
import { generateChunkRidges, ridgeHeight } from './generate';
import { hillsAt, spurAt } from './hills';
import { mountainShare } from './mountains';
import { plainRidge } from './ridges';
import { mountainRidgeScale } from './tunnel';

const SEEDS = Array.from({ length: 16 }, (_, i) => hash(0, i + 1));
const WOODED = [0, 1] as const;
/** How far to either side the window shows (a tangent), and the pixels of a tangent of 1 in a window 720 high. */
const SIDE = 0.76;
const PX = 772;
/** The ridge that stood there by noise alone, before which the ranges were placed. */
const before = (seed: number, layer: number, d: number): number => plainRidge(seed, layer, d) * mountainRidgeScale(seed, layer, d) * ridgeScale(seed, d, layer);
/** How high a crest stands over the horizon (a tangent), seen from `at` on the bearing `tan`. */
const seen = (height: (d: number) => number, layer: number, at: number, tan: number): number => (height(at + tan * RIDGE_LAYERS[layer]!.depth) - CAMERA_HEIGHT) / RIDGE_LAYERS[layer]!.depth;
const woods = (seed: number, at: number, tan: number, of = ridgeHeight): number => Math.max(...WOODED.map((l) => seen((d) => of(seed, l, d), l, at, tan)));
const inland = (seed: number, at: number): boolean => WOODED.every((l) => [-400, 0, 400].every((x) => ridgeScale(seed, at + x, l) === 1));

/** The wooded skyline of a view (px over the horizon), in 31 columns. */
const skyline = (seed: number, at: number, of = ridgeHeight): number[] => Array.from({ length: 31 }, (_, i) => PX * woods(seed, at, (i / 15 - 1) * SIDE, of));
const relief = (line: readonly number[]): number => Math.max(...line) - Math.min(...line);

/** Views of every seed, clear of the coasts. */
const VIEWS = SEEDS.flatMap((seed) => Array.from({ length: 24 }, (_, i) => ({ seed, at: 700 + i * 1030 })).filter(({ at }) => inland(seed, at)));

describe('the wooded hills (#353)', () => {
  it('are the same whatever was asked before, and in every chunk they reach', () => {
    for (const layer of WOODED) {
      const asked = SEEDS.map((seed) => [hillsAt(seed, layer, 5000), spurAt(seed, layer, 5000, 20)]);
      for (const seed of SEEDS) for (let d = 0; d < 9000; d += 500) hillsAt(seed, layer, d);
      expect([...SEEDS].reverse().map((seed) => [hillsAt(seed, layer, 5000), spurAt(seed, layer, 5000, 20)]).reverse()).toEqual(asked);
    }
    const [a, b] = [generateChunkRidges(7, 20), generateChunkRidges(7, 21)];
    for (const layer of WOODED) {
      expect(a.ridges[layer]!.spurs.length).toBe(a.ridges[layer]!.heights.length);
      expect(a.ridges[layer]!.spurs.at(-1)).toBe(b.ridges[layer]!.spurs[0]);
    }
    for (const ridge of a.ridges.slice(WOODED.length)) expect(ridge.spurs).toEqual([]);
  });

  it('rise and fall without a step, and are nowhere a wall', () => {
    for (const [i, seed] of SEEDS.entries()) {
      for (const layer of WOODED) {
        // A kilometre and a half of each seed, in steps of a metre.
        const from = i * 1500;
        let h = ridgeHeight(seed, layer, from);
        let s = spurAt(seed, layer, from, h);
        for (let d = from + 1; d < from + 1500; d++) {
          const now = ridgeHeight(seed, layer, d);
          const spur = spurAt(seed, layer, d, now);
          expect(Math.abs(now - h), `seed ${seed}, layer ${layer} at ${d}`).toBeLessThan(1.5);
          expect(Math.abs(spur - s), `seed ${seed}, layer ${layer} at ${d}`).toBeLessThan(1.5);
          expect(spur).toBeLessThanOrEqual(WOODED_HILLS.spur * now);
          [h, s] = [now, spur];
        }
      }
    }
  });

  it('give each view a skyline of its own, where two level bands stood: about a third stay low', () => {
    const lines = VIEWS.map(({ seed, at }) => skyline(seed, at));
    const old = VIEWS.map(({ seed, at }) => skyline(seed, at, before));
    const median = (v: readonly number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1]!;
    // Level within a crown's height and no higher than the line of trees; before, hardly one was.
    const low = (line: readonly number[]): boolean => Math.max(...line) < 36;
    expect(lines.filter(low).length / lines.length).toBeGreaterThan(0.2);
    expect(lines.filter(low).length / lines.length).toBeLessThan(0.45);
    const hilly = lines.filter((line) => !low(line));
    expect(median(hilly.map(relief))).toBeGreaterThan(1.4 * median(old.map(relief)));
    // No two of a dozen of them alike: column for column they stand some crowns apart.
    const dozen = lines.filter((_, i) => i % 7 === 0).slice(0, 12).filter((line) => !low(line));
    for (const [i, a] of dozen.entries()) for (const b of dozen.slice(i + 1)) expect(a.reduce((sum, v, k) => sum + Math.abs(v - b[k]!), 0) / a.length).toBeGreaterThan(4);
  });

  it('keep clear of the night’s moon, treetops and all, and far under the golden hour’s sun', () => {
    const rise = (deg: number, aside: number): number => Math.tan((deg * Math.PI) / 180) / Math.cos((aside * Math.PI) / 180);
    const moon = rise(NIGHT.sunElevationDeg - SUN_DISC_RADIUS_DEG, NIGHT.sunAzimuthDeg);
    const sun = rise(GOLDEN_HOUR.sunElevationDeg - SUN_DISC_RADIUS_DEG, GOLDEN_HOUR.sunAzimuthDeg);
    expect(moon).toBeLessThan(sun);
    for (const layer of WOODED) {
      // The tallest crown of the old stands, on Low, whose cards are larger, as far as its card stands over the crest (render/vegetation/ridgeCrowns.ts).
      const crown = RIDGE_CREST.taller * RIDGE_CROWNS[layer]!.heightM[1] * (0.85 + 0.55) * 0.38;
      let top = 0;
      for (const seed of SEEDS) for (let d = 0; d < 30_000; d += 10) top = Math.max(top, ridgeHeight(seed, layer, d));
      expect((top + crown - CAMERA_HEIGHT) / RIDGE_LAYERS[layer]!.depth, `layer ${layer}, ${top} m`).toBeLessThan(moon);
    }
  });

  it('cover nothing of a range that showed over the woods before', () => {
    let shown = 0;
    for (const seed of SEEDS) {
      for (let at = 0; at < 30_000; at += 130) {
        for (let tan = -SIDE; tan <= SIDE; tan += 0.08) {
          for (const layer of [2, 3]) {
            if (mountainShare(seed, layer, at + tan * RIDGE_LAYERS[layer]!.depth) < 0.5) continue;
            const range = seen((d) => ridgeHeight(seed, layer, d), layer, at, tan);
            const was = woods(seed, at, tan, before);
            if (range < was + 2 / PX) continue;
            shown++;
            expect(woods(seed, at, tan), `seed ${seed} at ${at}, ${tan}`).toBeLessThan(was + 1 / PX);
          }
        }
      }
    }
    expect(shown).toBeGreaterThan(5000);
  });

  it('leave a line of trees wherever one stood, as high as the field poles’ last wires need', () => {
    expect(WOODED_HILLS.layers[0].lineM).toBeGreaterThanOrEqual(TRACK_POLES.hideM);
    for (const seed of SEEDS) {
      for (let d = 0; d < 20_000; d += 37) {
        for (const layer of WOODED) expect(ridgeHeight(seed, layer, d)).toBeGreaterThanOrEqual(Math.min(before(seed, layer, d), WOODED_HILLS.layers[layer].lineM * ridgeScale(seed, d, layer)) - 1e-9);
      }
    }
  });
});
