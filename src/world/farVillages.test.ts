import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, FAR_CHUNK_SPAN, FAR_VILLAGE, MIDDLE_BAND_MAX, RIDGE_LAYERS } from '../config';
import { farVillageAt, farVillageFrom } from './farVillages';
import { featuresIn } from './line';
import { landReachOver } from './coast';

const SLOT_M = FAR_CHUNK_SPAN * CHUNK_LENGTH;
const SEEDS = [7, 11, 3, 20, 21, 22, 23, 24];
const SLOTS = 20;
const ALL = SEEDS.flatMap((seed) => Array.from({ length: SLOTS }, (_, m) => ({ seed, start: m * SLOT_M, v: farVillageFrom(seed, m * SLOT_M) }))).flatMap(({ seed, start, v }) => (v ? [{ seed, start, v }] : []));

describe('the villages beyond the fields (#302)', () => {
  it('lie along some stretches and leave most of the plain open', () => {
    const covered = ALL.reduce((s, { v }) => s + v.to - v.from, 0) / (SEEDS.length * SLOTS * SLOT_M);
    expect(ALL.length).toBeGreaterThan(15);
    expect(covered).toBeGreaterThan(0.02);
    expect(covered).toBeLessThan(0.25);
  });

  it('stand between the middle band and the hills, whole within their own slot', () => {
    for (const { start, v } of ALL) {
      expect(v.from).toBeGreaterThan(start);
      expect(v.to).toBeLessThan(start + SLOT_M);
      expect(v.houses.length).toBeGreaterThan(12);
      for (const h of v.houses) {
        expect(h.lateral - h.halfLateral).toBeGreaterThan(MIDDLE_BAND_MAX + 10);
        expect(h.lateral + h.halfLateral).toBeLessThan(RIDGE_LAYERS[0]!.depth - 20);
        expect(h.x - h.halfX).toBeGreaterThan(start);
        expect(h.x + h.halfX).toBeLessThan(start + SLOT_M);
      }
      for (const t of v.trees) expect(t.lateral).toBeGreaterThan(MIDDLE_BAND_MAX + 10);
    }
  });

  it('are by no sea, river or tunnel', () => {
    for (const { seed, v } of ALL) {
      expect(landReachOver(seed, v.from, v.to)).toBe(Infinity);
      expect(featuresIn(seed, v.from, v.to).filter((f) => f.kind === 'tunnel' || f.kind === 'bridge')).toEqual([]);
    }
  });

  it('have trees between and behind their houses, and a few in flower', () => {
    const kinds = new Set(ALL.flatMap(({ v }) => v.trees.map((t) => t.kind)));
    expect([...kinds].sort()).toEqual(['blossom', 'bush', 'crowns']);
    for (const { v } of ALL) expect(v.trees.length).toBeGreaterThan(v.houses.length);
    // None floats before the first row by more than its garden.
    for (const { v } of ALL) for (const t of v.trees) expect(t.lateral).toBeGreaterThan(v.lateral - FAR_VILLAGE.rowM * 1.3);
  });

  it('are found from any place along them, and nowhere else', () => {
    for (const { seed, v } of ALL) {
      expect(farVillageAt(seed, (v.from + v.to) / 2)).toStrictEqual(v);
      expect(farVillageAt(seed, v.from - 1)).toBeNull();
      expect(farVillageAt(seed, v.to + 1)).toBeNull();
    }
  });
});
