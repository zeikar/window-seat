import { describe, expect, it } from 'vitest';
import { CAMERA_HEIGHT, CHUNK_LENGTH } from '../config';
import { farVillageFrom } from '../world/farVillages';
import { generateChunk, paddyShade } from '../world/generate';
import { landUseAt, landUseIn } from '../world/landuse';
import { channelEdges, riverValley, waterHeight } from '../world/river';
import { featuresIn } from '../world/line';
import { hidden, litWindows, strokeSpan, WATER_LAMP, watersIn, watersUnder } from './waterLamps';
import { riceGrowth } from './vegetation/riceRows';

describe('the water a lamp stands over (#305)', () => {
  it('is flooded paddy, never a full field, a levee, a track or dry land', () => {
    let seen = 0;
    for (const seed of [7, 42, 71]) {
      for (const w of watersIn(seed, 0, 6000).filter((w) => w.level === 0)) {
        seen++;
        for (let k = 0; k <= 10; k++) {
          for (const lateral of [w.lateral0, (w.lateral0 + w.lateral1) / 2, w.lateral1]) {
            const x = w.x0 + (w.x1 - w.x0) * (k / 10);
            const at = landUseAt(seed, x, lateral);
            expect(at?.kind, `${x}, ${lateral}`).toBe('paddy');
            expect(riceGrowth(paddyShade(seed, at as Parameters<typeof paddyShade>[1], 0))).toBeLessThanOrEqual(WATER_LAMP.covered);
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(30);
  });

  it('has every flooded paddy in it, whichever stretch is asked for', () => {
    const [from, to] = [16_000, 20_000];
    const waters = watersIn(71, from, to);
    for (const p of landUseIn(71, from, to).parcels) {
      if (p.kind !== 'paddy' || riceGrowth(paddyShade(71, p, 0)) > WATER_LAMP.covered) continue;
      const [x, lateral] = [(p.x0 + p.x1) / 2, (p.lateral0 + p.lateral1) / 2];
      expect(waters.filter((w) => w.x0 < x && x < w.x1 && w.lateral0 < lateral && lateral < w.lateral1)).toHaveLength(1);
    }
  });

  it('is a river between its banks, at its own height', () => {
    const bridge = featuresIn(42, 12_600, 13_000).find((f) => f.kind === 'bridge')!;
    const valley = riverValley(42, bridge);
    const river = watersIn(42, bridge.start, bridge.end).filter((w) => w.level !== 0);
    expect(river.length).toBeGreaterThan(8);
    for (const w of river) {
      const middle = (w.lateral0 + w.lateral1) / 2;
      const [e0, e1] = channelEdges(valley, middle);
      expect(w.x0).toBeGreaterThan(e0);
      expect(w.x1).toBeLessThan(e1);
      expect(w.level).toBe(waterHeight(valley, middle));
    }
  });
});

describe('a lamp’s stroke', () => {
  const lamp = { x: 100, lateral: 120, y: 2, w: 0.8 };
  it('lies between the lamp and the train, about where the lamp is mirrored, and is longer in the rain', () => {
    const [far, near] = strokeSpan(lamp, 0, CAMERA_HEIGHT, 0);
    const mirrored = (lamp.lateral * CAMERA_HEIGHT) / (CAMERA_HEIGHT + lamp.y);
    expect(far).toBeLessThan(lamp.lateral);
    expect(far).toBeGreaterThan(mirrored);
    expect(near).toBeLessThan(mirrored);
    expect(near).toBeGreaterThan(0);
    const wet = strokeSpan(lamp, 0, CAMERA_HEIGHT, 1);
    expect(wet[0]).toBe(far);
    expect(wet[1]).toBeLessThan(near);
  });

  it('finds the waters it falls on, and none behind the lamp, too near the train or too far aside', () => {
    const water = (x0: number, x1: number, lateral0: number, lateral1: number) => ({ x0, x1, lateral0, lateral1, level: 0, share: 1 });
    const before = water(60, 140, 50, 90);
    const all = [before, water(60, 140, 125, 150), water(60, 140, 20, 24), water(300, 380, 50, 90)];
    expect(watersUnder(lamp, all, CAMERA_HEIGHT)).toEqual([before]);
  });

  it('is not there for a window behind another house', () => {
    const house = { x: 100, lateral: 90, halfX: 6, halfLateral: 4, height: 6 };
    expect(hidden(lamp, [house])).toBe(true);
    expect(hidden({ ...lamp, x: 120 }, [house])).toBe(false);
    expect(hidden({ ...lamp, lateral: 88 }, [house])).toBe(false);
    expect(hidden({ ...lamp, y: 5.5 }, [house])).toBe(false);
  });
});

describe('a house’s lit windows', () => {
  it('stand on it and look out at the line, each with its own moment, the same every time', () => {
    let found = 0;
    const chunks = [12, 13, 14].map((i) => generateChunk(7, i).middle.houses);
    const far = Array.from({ length: 12 }, (_, i) => farVillageFrom(71, i * 8 * CHUNK_LENGTH)?.houses ?? []);
    for (const h of [...chunks, ...far].flat()) {
      const windows = litWindows(h);
      expect(litWindows(h)).toEqual(windows);
      for (const w of windows) {
        found++;
        expect(Math.hypot(w.x - h.x, w.z + h.lateral)).toBeLessThan(Math.hypot(h.halfX, h.halfLateral) + 1);
        expect(w.y).toBeGreaterThan(0);
        expect(w.y).toBeLessThan(h.height);
        expect(w.w).toBeGreaterThan(0.1);
        expect(w.on).toBeLessThanOrEqual(1);
      }
    }
    expect(found).toBeGreaterThan(60);
  });
});
