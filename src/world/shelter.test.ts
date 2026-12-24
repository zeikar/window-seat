import { describe, expect, it } from 'vitest';
import { PLATFORM_BACK_LATERAL_M, PLATFORM_HEIGHT_M } from '../config';
import { nextFeature, nextStop } from './line';
import { createShelter, shelterAt } from './shelter';

const SEED = 7;

describe('shelter (#190)', () => {
  it('is the whole of a tunnel, all round', () => {
    const t = nextFeature(SEED, 'tunnel', 0)!;
    const s = shelterAt(SEED, (t.start + t.end) / 2, createShelter());
    expect(s).toMatchObject({ from: t.start, to: t.end });
    expect(s.top).toBeGreaterThan(100);
  });

  it('is a roof over part of a platform, whichever side its doors open on', () => {
    const seen = new Set<string>();
    for (let stop = nextStop(SEED, 0), i = 0; i < 12; i++, stop = nextStop(SEED, stop.end)) {
      const s = shelterAt(SEED, stop.stop, createShelter());
      seen.add(stop.doors);
      expect(s.from).toBeGreaterThanOrEqual(stop.start);
      expect(s.to).toBeLessThanOrEqual(stop.end);
      expect(s.to - s.from).toBeGreaterThan(4);
      expect(s.top).toBeGreaterThan(PLATFORM_HEIGHT_M + 2);
      if (stop.doors === 'right') expect(s.lateral1).toBe(PLATFORM_BACK_LATERAL_M);
      else expect(s.lateral0).toBeGreaterThan(PLATFORM_BACK_LATERAL_M);
    }
    expect([...seen].sort()).toEqual(['left', 'right']);
  });

  it('is nothing on the open line, whatever was there before', () => {
    const s = createShelter();
    shelterAt(SEED, nextStop(SEED, 0).stop, s);
    shelterAt(SEED, 500, s);
    expect(s.to - s.from).toBe(0);
  });
});
