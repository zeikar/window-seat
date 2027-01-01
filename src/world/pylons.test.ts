import { describe, expect, it } from 'vitest';
import { CAMERA_HEIGHT, PYLON, RIDGE_LAYERS, VIEW_HALF_WIDTH_TAN } from '../config';
import { biomeWeights } from './biomes';
import { openSea } from './coast';
import { ridgeHeight } from './generate';
import { featuresIn } from './line';
import { pylonsIn } from './pylons';

const SEEDS = Array.from({ length: 60 }, (_, i) => i * 7919 + 3);

describe('the power lines', () => {
  it('run on whole across chunks: every wire has a tower at both its ends, whatever the span asked for', () => {
    let wires = 0;
    for (const seed of SEEDS) {
      const whole = pylonsIn(seed, 0, 48_000);
      const parts = Array.from({ length: 30 }, (_, i) => pylonsIn(seed, i * 1600, (i + 1) * 1600)).flat();
      expect(parts).toEqual(whole);
      const at = new Set(whole.map(({ tower }) => `${tower.x} ${tower.lateral}`));
      for (const { next } of whole) {
        if (!next || next.x >= 48_000 || next.x < 0) continue;
        wires++;
        expect(at.has(`${next.x} ${next.lateral}`)).toBe(true);
      }
    }
    expect(wires).toBeGreaterThan(200);
  });

  it('come in from far out and go back there, never near the track, with no tower alone', () => {
    let runs = 0;
    for (const seed of SEEDS) {
      const all = pylonsIn(seed, 0, 48_000);
      for (const { tower, next } of all) {
        expect(tower.lateral).toBeGreaterThanOrEqual(PYLON.nearM[0] - 1);
        expect(tower.height).toBeGreaterThanOrEqual(PYLON.heightM[0] * 0.95);
        expect(tower.height).toBeLessThanOrEqual(PYLON.heightM[1] * 1.05);
        if (!next) {
          runs++;
          // A run ends only out of sight, far off.
          expect(tower.lateral).toBeGreaterThan(RIDGE_LAYERS[2]!.depth);
        }
        expect(next !== null || all.some((o) => o.next?.x === tower.x)).toBe(true);
      }
    }
    expect(runs).toBeGreaterThan(30);
  });

  it('are not seen to end: the hills stand before both ends of nearly every run, and no end shows more than a few pixels (#353)', () => {
    let ends = 0;
    let seen = 0;
    for (const seed of SEEDS) {
      const all = pylonsIn(seed, 0, 48_000);
      const after = new Set(all.map(({ next }) => next?.x));
      for (const { tower, next } of all) {
        if (next && after.has(tower.x)) continue;
        ends++;
        let most = 0;
        for (let tan = -VIEW_HALF_WIDTH_TAN; tan <= VIEW_HALF_WIDTH_TAN; tan += 0.04) {
          const at = tower.x - tan * tower.lateral;
          const hills = Math.max(...RIDGE_LAYERS.filter((l) => l.depth < tower.lateral).map((l, layer) => (ridgeHeight(seed, layer, at + tan * l.depth) - CAMERA_HEIGHT) / l.depth));
          most = Math.max(most, 772 * ((tower.height - CAMERA_HEIGHT) / tower.lateral - hills));
        }
        // In a window 720 pixels high.
        expect(most, `seed ${seed} at ${tower.x}`).toBeLessThan(8);
        if (most > 0) seen++;
      }
    }
    expect(seen / ends).toBeLessThan(0.1);
  });

  it('never stand in the sea beyond a coast, nor at its edge (#301)', () => {
    for (const seed of SEEDS) for (const { tower } of pylonsIn(seed, 0, 48_000)) expect(tower.lateral).toBeLessThan((openSea(seed, tower.x) ?? Infinity) - 30);
  });

  it('come close only in open land: no village, and nothing over a bridge’s valley', () => {
    for (const seed of SEEDS) {
      for (const { tower } of pylonsIn(seed, 0, 48_000)) {
        if (tower.lateral > PYLON.nearM[1]) continue;
        expect(biomeWeights(seed, tower.x).village).toBe(0);
        expect(featuresIn(seed, tower.x - 5, tower.x + 5).some((f) => f.kind === 'bridge' || f.kind === 'tunnel')).toBe(false);
      }
    }
  });
});
