import { describe, expect, it } from 'vitest';
import { LEVEE_LILIES, LEVEE_WIDTH_M, RACKS } from '../config';
import { generateChunk, type GroundStrip } from './generate';
import { isCut, leveeLilies, racksIn } from './racks';

const SEEDS = [7, 11, 2024];
/** 20 km of each. */
const LINES = SEEDS.map((seed) => Array.from({ length: 100 }, (_, i) => generateChunk(seed, i)));
const CHUNKS = LINES.flat();
const within = (s: GroundStrip, x: number, lateral: number): boolean => x >= s.parcelX0 && x <= s.parcelX1 && lateral >= s.lateral0 && lateral <= s.lateral1;
const paddies = (c: (typeof CHUNKS)[number]): GroundStrip[] => c.middle.groundStrips.filter((s) => s.cover === 'paddy');

describe('the racks of autumn’s cut paddies (#366)', () => {
  it('stand in cut paddies and nowhere else, clear of their levees from end to end', () => {
    let count = 0;
    for (const c of CHUNKS) for (const { x, lateral, half } of racksIn(c)) {
      const field = paddies(c).find((s) => within(s, x, lateral))!;
      expect(isCut(field)).toBe(true);
      expect(Math.min(x - half - field.parcelX0, field.parcelX1 - x - half)).toBeGreaterThan(LEVEE_WIDTH_M);
      expect(Math.min(lateral - field.lateral0, field.lateral1 - lateral)).toBeGreaterThan(LEVEE_WIDTH_M + 1);
      count++;
    }
    expect(count).toBeGreaterThan(1000);
  });

  it('are in a fifth of the paddies, and in every cut one as far out as they go that has room', () => {
    for (const line of LINES) {
      const [all, cut, racked] = [new Set<number>(), new Set<number>(), new Set<number>()];
      for (const c of line) {
        for (const s of paddies(c)) if (s.lateral0 < RACKS.toM) {
          all.add(s.parcel!);
          // (Of a field that reaches past the 20 km half its racks may stand beyond them.)
          if (isCut(s) && s.lateral1 - s.lateral0 > 2 * (LEVEE_WIDTH_M + RACKS.edgeM) && s.parcelX1 - s.parcelX0 > 20 && c.start + s.parcelX0 > 0 && c.start + s.parcelX1 < 20_000) cut.add(s.parcel!);
        }
        for (const { x, lateral } of racksIn(c)) racked.add(paddies(c).find((s) => within(s, x, lateral))!.parcel!);
      }
      for (const p of cut) expect(racked.has(p), `${line[0]!.seed}: ${p}`).toBe(true);
      expect(racked.size / all.size).toBeGreaterThan(0.1);
      expect(racked.size / all.size).toBeLessThan(0.3);
    }
  });

  it('come once each, in the chunk their middle lies in, and the same each time', () => {
    for (const c of CHUNKS) expect(racksIn(c)).toEqual(racksIn(c));
    for (const line of LINES) {
      const at = line.flatMap((c) => racksIn(c).map(({ x, lateral }) => ({ x: c.start + x, lateral }))).sort((a, b) => a.lateral - b.lateral || a.x - b.x);
      // Along one row each span begins where the last ended, or after a gap.
      at.forEach((p, i) => {
        const next = at[i + 1];
        if (next?.lateral === p.lateral) expect(next.x - p.x).toBeGreaterThan(RACKS.spanM - 1e-6);
      });
    }
  });
});

describe('the spider lilies on the levees (#366)', () => {
  it('stand on a paddy’s levee, in drifts that leave a good part of it bare', () => {
    let count = 0;
    let along = 0;
    for (const c of CHUNKS) {
      for (const s of paddies(c)) if (s.lateral0 < LEVEE_LILIES.toM) along += s.x1 - s.x0;
      for (const { x, lateral } of leveeLilies(c)) {
        expect(paddies(c).some((s) => within(s, x, lateral) && Math.min(x - s.parcelX0, s.parcelX1 - x, lateral - s.lateral0) < LEVEE_WIDTH_M), `${c.seed}: ${c.start + x}, ${lateral}`).toBe(true);
        count++;
      }
    }
    expect(count).toBeGreaterThan(1000);
    expect((count * LEVEE_LILIES.pitchM) / along).toBeLessThan(0.9);
  });
});
