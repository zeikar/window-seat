import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, PLATFORM_BACK_LATERAL_M, PLATFORM_HEIGHT_M, STATION_BOARD_LATERAL_M } from '../config';
import { generateChunk } from './generate';
import { nextFeature, nextStop } from './line';
import { createShelter, shelterAt } from './shelter';
import { FAR_MAKES, NEAR_MAKES, stationLook } from './stationLooks';

const SEED = 7;

describe('shelter (#190)', () => {
  it('is the whole of a tunnel, all round', () => {
    const t = nextFeature(SEED, 'tunnel', 0)!;
    const s = shelterAt(SEED, (t.start + t.end) / 2, createShelter());
    expect(s).toMatchObject({ from: t.start, to: t.end });
    expect(s.top).toBeGreaterThan(100);
  });

  it('is what the station has over its platform, and nothing at one open to the sky', () => {
    const seen = new Map<string, number>();
    for (let stop = nextStop(SEED, 0), i = 0; i < 40; i++, stop = nextStop(SEED, stop.end)) {
      const look = stationLook(SEED, stop.segment);
      const s = shelterAt(SEED, stop.stop, createShelter());
      seen.set(look.make, (seen.get(look.make) ?? 0) + 1);
      if (['bare', 'old', 'garden'].includes(look.make)) {
        expect(s.to - s.from, look.make).toBe(0);
        continue;
      }
      expect(s.from).toBeGreaterThanOrEqual(stop.start);
      expect(s.to).toBeLessThanOrEqual(stop.end);
      expect(s.to - s.from).toBeGreaterThan(3);
      expect(s.top).toBeGreaterThan(PLATFORM_HEIGHT_M + 2);
      if (stop.doors === 'right') expect(s.lateral0).toBeLessThan(PLATFORM_BACK_LATERAL_M);
      else expect(s.lateral0).toBeGreaterThan(PLATFORM_BACK_LATERAL_M);
      // Before a roof the platform stays dry from its edge to its back; before any other shelter it is wet.
      expect(s.lateral0 < STATION_BOARD_LATERAL_M).toBe(look.roofed || look.make === 'shelter');
      if (look.roofed) expect(s.lateral1).toBe(PLATFORM_BACK_LATERAL_M);
      // It lies where the thing itself is drawn.
      const kind = { roof: 'roof', shelter: 'hut', hut: 'hut', house: 'house', wagon: 'wagon', block: 'block' }[look.make as 'roof'];
      const props = [-1, 0, 1].flatMap((k) => {
        const chunk = generateChunk(SEED, Math.floor(stop.stop / CHUNK_LENGTH) + k);
        return chunk.near.stations.filter((q) => q.kind === kind).map((q) => ({ x0: chunk.start + q.x0, x1: chunk.start + q.x1, lateral0: q.lateral0, lateral1: q.lateral1 }));
      });
      expect(Math.min(...props.map((q) => q.x0)), look.make).toBeCloseTo(s.from, 3);
      expect(Math.max(...props.map((q) => q.x1)), look.make).toBeCloseTo(s.to, 3);
      expect(props[0]!.lateral0, look.make).toBeCloseTo(s.lateral0, 3);
      expect(props[0]!.lateral1, look.make).toBeCloseTo(s.lateral1, 3);
    }
    expect([...seen.keys()].sort()).toEqual([...NEAR_MAKES, ...FAR_MAKES].sort());
  });

  it('is nothing on the open line, whatever was there before', () => {
    const s = createShelter();
    shelterAt(SEED, nextStop(SEED, 0).stop, s);
    shelterAt(SEED, 500, s);
    expect(s.to - s.from).toBe(0);
  });
});
