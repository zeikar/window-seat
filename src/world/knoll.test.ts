import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, FORECOURT, KNOLL, LOOP_TRACK_SPACING_M, PLATFORM_BACK_LATERAL_M, PLATFORM_HEIGHT_M, STATION_EXIT_OFFSET_M, STATION_YARD_LATERAL_M } from '../config';
import { generateChunk } from './generate';
import { knollHeight, STONE_HALF_M, type Knoll } from './knoll';
import { landUseIn } from './landuse';
import { nextStop, type StationFeature } from './line';
import { stationLook, type StationLook } from './stationLooks';
import { backGaps, greatTreeOf, stationKnoll } from './stations';

// The rise behind some great trees (#300): only where the land has room for it and is no open field, with a stair that only climbs.

const TREES: { seed: number; f: StationFeature; look: StationLook; knoll: Knoll | null }[] = [];
for (let i = 0; i < 24; i++) {
  const seed = (i * 2654435761 + 7) >>> 0;
  let after = -1;
  for (let n = 0; n < 12; n++) {
    const f = nextStop(seed, after);
    after = f.stop;
    const look = stationLook(seed, f.segment);
    if (look.tree) TREES.push({ seed, f, look, knoll: stationKnoll(seed, f.segment, f.stop, look) });
    else if (stationKnoll(seed, f.segment, f.stop, look)) throw new Error('a rise with no tree');
  }
}
const RISES = TREES.filter((t): t is (typeof TREES)[number] & { knoll: Knoll } => t.knoll !== null);

describe('the rise behind a great tree', () => {
  it('is at some of them, and the same each time', () => {
    expect(RISES.length).toBeGreaterThan(TREES.length * 0.3);
    expect(RISES.length).toBeLessThan(TREES.length * 0.85);
    for (const { seed, f, look, knoll } of RISES) expect(stationKnoll(seed, f.segment, f.stop, look)).toEqual(knoll);
  });

  it('keeps off the platform, the lane and the tracks across the land, and away from open paddies', () => {
    for (const { seed, f, knoll } of RISES) {
      expect(knoll.lateral0).toBeCloseTo((f.doors === 'left' ? LOOP_TRACK_SPACING_M : 0) + PLATFORM_BACK_LATERAL_M + KNOLL.offBackM, 9);
      expect(knoll.lateral1).toBeLessThanOrEqual(FORECOURT.outerM);
      const [x0, x1] = knoll.side > 0 ? [f.stop + knoll.from, f.stop + knoll.to] : [f.stop - knoll.to, f.stop - knoll.from];
      const { roads, parcels } = landUseIn(seed, x0, x1);
      for (const r of roads) if (r.lateral0 < knoll.lateral1) expect(r.x1 <= x0 || r.x0 >= x1, `station ${f.segment}, seed ${seed}`).toBe(true);
      const row = parcels.filter((p) => p.lateral0 < STATION_YARD_LATERAL_M + 6 && p.x0 < x1 && p.x1 > x0);
      expect(row.length === 0 || row.some((p) => p.kind !== 'paddy' && p.kind !== 'field')).toBe(true);
    }
  });

  it('comes up out of the ground at its ends and falls back to it by the lane', () => {
    for (const { knoll } of RISES) {
      const { from, to, lateral0, lateral1 } = knoll;
      for (let l = lateral0; l <= lateral1; l += 0.7) for (const out of [from, to]) expect(knollHeight(knoll, out, l)).toBeCloseTo(0, 6);
      for (let out = from; out <= to; out += 0.7) {
        expect(knollHeight(knoll, out, lateral1)).toBeCloseTo(0, 6);
        for (let l = lateral0; l <= lateral1; l += 0.7) {
          expect(knollHeight(knoll, out, l)).toBeGreaterThanOrEqual(0);
          expect(knollHeight(knoll, out, l)).toBeLessThan(KNOLL.topM * 1.1);
        }
      }
    }
  });

  it('has a stair from the platform’s back, level with it, up to over the rider’s eyes: each stone on the ground, higher than the last, and none too high to step up', () => {
    for (const { knoll, f, look } of RISES) {
      const { steps, foot } = knoll;
      const across = f.doors === 'left' ? LOOP_TRACK_SPACING_M : 0;
      expect(steps.length).toBeGreaterThan(12);
      expect(Math.abs(steps[0]!.out - foot)).toBeLessThan(0.3);
      expect(steps[0]!.lateral - across - PLATFORM_BACK_LATERAL_M).toBeLessThan(1.3);
      expect(steps[0]!.top - PLATFORM_HEIGHT_M).toBeCloseTo(0.14, 6);
      expect(steps.at(-1)!.top).toBeGreaterThan(PLATFORM_HEIGHT_M + 2.2);
      // On the way out's own side it is what that leads to; on the other it has a gap of its own in the back.
      const gaps = backGaps(look, knoll).map(([a, b]) => (look.side > 0 ? [a, b] : [-b, -a]) as [number, number]);
      expect(gaps.some(([a, b]) => knoll.side * foot > a + 0.5 && knoll.side * foot < b - 0.5), look.make).toBe(true);
      if (knoll.side === look.side) expect(foot).toBe(STATION_EXIT_OFFSET_M);
      steps.forEach((s, i) => {
        if (i > 0) expect(s.top - steps[i - 1]!.top).toBeGreaterThanOrEqual(KNOLL.riseM - 1e-9);
        if (i > 0) expect(s.top - steps[i - 1]!.top).toBeLessThanOrEqual(KNOLL.mostM + 1e-9);
      });
    }
  });

  it('has no stone in the air nor grass over one: the ground is under every corner of it, and no lower than it goes', () => {
    for (const { knoll } of RISES) {
      for (const s of knoll.steps) {
        // Those of the bank before the rise stand on the ground themselves (render/knollMesh.ts).
        if (s.lateral < knoll.lateral0 + 0.8) continue;
        for (const [a, b] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
          const ground = knollHeight(knoll, s.out + a * Math.cos(s.turn) * STONE_HALF_M + b * 0.2 * Math.sin(s.turn), s.lateral - a * Math.sin(s.turn) * STONE_HALF_M + b * 0.2 * Math.cos(s.turn));
          expect(s.top - ground).toBeGreaterThan(0.03);
          expect(s.top - ground).toBeLessThan(0.9);
        }
      }
    }
  });

  it('has a gate over the stair near its foot, where the window shows it, clear of the trunk', () => {
    for (const { knoll, seed, f, look } of RISES) {
      const tree = greatTreeOf(seed, f.segment, look)!;
      expect(knoll.steps.some((s) => s.out === knoll.gate.out && s.lateral === knoll.gate.lateral)).toBe(true);
      expect(knoll.gate.lateral).toBeLessThan(knoll.lateral0 + 1.2);
      expect(Math.abs(tree.x) - knoll.gate.out).toBeGreaterThan(1.3);
    }
    expect(new Set(RISES.map(({ knoll }) => knoll.gate.painted)).size).toBe(2);
  });

  it('has its own few trees and bushes on it, and none of the forecourt’s', () => {
    for (const { seed, f, knoll } of RISES.slice(0, 12)) {
      const trees = [];
      for (let c = Math.floor((f.stop - 40) / CHUNK_LENGTH); c <= Math.floor((f.stop + 40) / CHUNK_LENGTH); c++) {
        for (const t of generateChunk(seed, c).middle.stationTrees) trees.push({ ...t, out: (t.x + c * CHUNK_LENGTH - f.stop) * knoll.side });
      }
      // The great tree's own clumps are never turned.
      const on = trees.filter((t) => t.out > knoll.from && t.out < knoll.to && t.lateral > knoll.lateral0 && (!t.card || t.rotation > 0));
      expect(on.length).toBe(knoll.plants.length);
      // On its ground, but the cedar well down in it; and the other small trees are leaves alone: no bare stem shows under the great tree's crown.
      for (const t of on) {
        const sunk = knollHeight(knoll, t.out, t.lateral) - (t.ground ?? 0);
        if (t.kind === 'cedar') expect(sunk).toBeCloseTo(0.3 * t.height);
        else expect(Math.abs(sunk)).toBeLessThan(0.35);
        expect(t.card).toBe(t.kind === 'broadleaf' ? 'bough' : undefined);
      }
    }
  });
});
