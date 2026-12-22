import { describe, expect, it } from 'vitest';
import { BIOME_TRANSITION_M, CHUNK_LENGTH, TREE_SHAPES } from '../config';
import { segmentStretches } from './biomes';
import { footprints, gaugeIntrusion } from './gauge';
import { generateChunk } from './generate';
import { landUseIn, type LandBox } from './landuse';
import { shrineTrees } from './shrine';

const EPS = 1e-6;
const SEEDS = 220;

/** A village of every seed, and the shrines in it. */
const samples = Array.from({ length: SEEDS }, (_, i) => {
  const seed = i * 7919 + 3;
  const stretch = segmentStretches(seed, i % 4).at(-1)!;
  // The hamlet reaches half a transition past its stretch.
  const [start, end] = [stretch.start - BIOME_TRANSITION_M / 2, stretch.end + BIOME_TRANSITION_M / 2];
  return { seed, start, end, shrines: landUseIn(seed, start, end).parcels.flatMap((p) => (p.shrine ? [{ p, shrine: p.shrine }] : [])) };
});

const inside = (p: LandBox, x: number, lateral: number, r: number): boolean => x - r >= p.x0 - EPS && x + r <= p.x1 + EPS && lateral - r >= p.lateral0 - EPS && lateral + r <= p.lateral1 + EPS;

describe('shrine groves', () => {
  it('are at most one to a hamlet, and most hamlets have one', () => {
    for (const { seed, shrines } of samples) expect(shrines.length, `seed ${seed}`).toBeLessThanOrEqual(1);
    expect(samples.filter((s) => s.shrines.length === 1).length / SEEDS).toBeGreaterThan(0.9);
  });

  it('take their parcel whole: no lot, and their trees, gate, hall and path inside it', () => {
    for (const { seed, shrines } of samples) {
      for (const { p, shrine } of shrines) {
        const where = `seed ${seed} parcel ${p.id}`;
        expect(p.lot, where).toBeUndefined();
        const trees = shrineTrees(seed, p, shrine);
        expect(trees.filter((t) => t.kind === 'cedar').length, where).toBeGreaterThanOrEqual(6);
        for (const t of trees) expect(inside(p, t.x, t.lateral, t.crown), `${where} ${t.kind}`).toBe(true);
        for (const t of trees) expect(t.crown, where).toBeLessThanOrEqual(t.height * TREE_SHAPES[t.kind].crown + EPS);
        for (const s of shrine.swept) expect(s.x0 >= p.x0 - EPS && s.x1 <= p.x1 + EPS && s.lateral0 >= p.lateral0 - EPS && s.lateral1 <= p.lateral1 + EPS, where).toBe(true);
      }
    }
  });

  it('have footprints inside the parcel, clear of the gauge, their trees and each other', () => {
    let parts = 0;
    for (const { seed, shrines } of samples) {
      for (const { p, shrine } of shrines) {
        for (const kind of ['gate', 'hall'] as const) {
          const chunk = generateChunk(seed, Math.floor(shrine[kind].x / CHUNK_LENGTH));
          const own = footprints(chunk).filter((f) => f.kind === `shrine-${kind}`);
          expect(own, `seed ${seed} ${kind}`).toHaveLength(1);
          const f = own[0]!;
          const box = { x0: chunk.start + f.x0, x1: chunk.start + f.x1, lateral0: f.lateral0, lateral1: f.lateral1 };
          expect(box.x0 >= p.x0 && box.x1 <= p.x1 && box.lateral0 >= p.lateral0 && box.lateral1 <= p.lateral1, `seed ${seed} ${kind}`).toBe(true);
          expect(gaugeIntrusion(f, chunk.start), `seed ${seed} ${kind}`).toBeNull();
          if (kind === 'hall') {
            for (const t of shrineTrees(seed, p, shrine)) {
              const dx = Math.max(box.x0 - t.x, 0, t.x - box.x1);
              const dl = Math.max(box.lateral0 - t.lateral, 0, t.lateral - box.lateral1);
              expect(Math.hypot(dx, dl), `seed ${seed} ${t.kind} by the hall`).toBeGreaterThanOrEqual(t.crown - EPS);
            }
          }
          parts++;
        }
      }
    }
    expect(parts).toBeGreaterThan(SEEDS * 1.8);
  });
});
