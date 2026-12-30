import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, FIELD_GROVE, MIDDLE_BAND_MAX, MIDDLE_BAND_MIN, WOOD_CARDS } from '../config';
import { generateGroves, groveScene, groveTrees } from './fieldGrove';
import { landUseIn, type LandParcel } from './landuse';
import { featuresIn } from './line';

const SPAN_M = 24_000;
const SEEDS = [7, 11, 3, 20, 21, 22, 23, 24];
const grovesOf = (seed: number): LandParcel[] => landUseIn(seed, 0, SPAN_M).parcels.filter((p) => p.sacred);
const ALL = SEEDS.flatMap((seed) => grovesOf(seed).map((p) => ({ seed, p, g: p.sacred! })));

describe('a shrine’s grove in the fields (#302)', () => {
  it('stands once in a few kilometres, never two in a view, and clear of stations, tunnels and bridges', () => {
    const km = (SEEDS.length * SPAN_M) / 1000;
    expect(ALL.length).toBeGreaterThan(km / 9);
    expect(ALL.length).toBeLessThan(km / 3);
    for (const seed of SEEDS) {
      const at = grovesOf(seed).map((p) => (p.x0 + p.x1) / 2).sort((a, b) => a - b);
      for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!).toBeGreaterThan(2 * FIELD_GROVE.endM);
      for (const x of at) {
        const near = featuresIn(seed, x - FIELD_GROVE.clearM, x + FIELD_GROVE.clearM).filter((f) => f.kind !== 'crossing' && f.start < x + FIELD_GROVE.clearM && f.end > x - FIELD_GROVE.clearM);
        expect(near).toEqual([]);
      }
    }
  });

  it('lies whole in the middle band beside its track, and nothing else of the land under it', () => {
    for (const { seed, p, g } of ALL) {
      expect(p.lateral0).toBeGreaterThan(MIDDLE_BAND_MIN + 10);
      expect(p.lateral1).toBeLessThanOrEqual(MIDDLE_BAND_MAX);
      const land = landUseIn(seed, p.x0 - 5, p.x1 + 5);
      expect(land.roads.find((r) => r.id === g.road)!.x0).toBeCloseTo(p.x1, 6);
      const over = [...land.roads, ...land.ditches, ...land.parcels].filter((o) => o.id !== p.id && Math.min(o.x1, p.x1) - Math.max(o.x0, p.x0) > 1e-6 && Math.min(o.lateral1, p.lateral1) - Math.max(o.lateral0, p.lateral0) > 1e-6);
      expect(over).toEqual([]);
    }
  });

  it('has a gate before its steps, a lantern either side, and the hall on the rise beside the stair’s head', () => {
    for (const { seed, p, g } of ALL) {
      const { parts, rise, riseM } = groveScene(seed, p, g);
      const of = (kind: string) => parts.filter((q) => q.kind === kind);
      const gate = parts.find((q) => q.kind === 'torii' || q.kind === 'toriiStone')!;
      const [steps, hall] = [of('steps')[0]!, of('hall')[0]!];
      expect(of('lantern')).toHaveLength(2);
      expect(gate.lateral).toBeLessThan(steps.lateral);
      expect(gate.x).toBe(steps.x);
      expect(steps.lateral).toBe(rise.lateral0);
      expect(hall.y).toBe(riseM);
      expect(Math.abs(hall.x - steps.x)).toBeGreaterThan(5);
      for (const q of parts) {
        expect(q.x).toBeGreaterThan(p.x0);
        expect(q.x).toBeLessThan(p.x1);
        // What stands on the rise stands on it, and what stands before it on the ground.
        expect(q.y).toBe(q.lateral > rise.lateral0 ? riseM : 0);
      }
    }
  });

  it('is one clump of old trees, higher than all round it, over its own land, in few enough cards', () => {
    for (const { seed, p, g } of ALL) {
      const trees = groveTrees(seed, p, g);
      expect(trees.length).toBeGreaterThan(60);
      expect(trees.length).toBeLessThan(120);
      const top = Math.max(...trees.map((t) => (t.ground ?? 0) + t.height));
      expect(top).toBeGreaterThan(15);
      expect(top).toBeLessThan(FIELD_GROVE.treeM[1] + FIELD_GROVE.riseM[1] + 3);
      const heads = trees.filter((t) => t.card === 'bough' || t.card === 'boughShade');
      for (const t of heads) {
        const half = (t.height * WOOD_CARDS[t.card as 'bough'].wide) / 2;
        expect(t.x - half).toBeGreaterThan(p.x0 - 1.5);
        expect(t.x + half).toBeLessThan(p.x1 + 1.5);
      }
      // No gap of sky through it: over every metre of its middle some of its leaves hang.
      for (let x = p.x0 + 6; x < p.x1 - 6; x++) expect(heads.some((t) => Math.abs(t.x - x) < (t.height * WOOD_CARDS[t.card as 'bough'].wide) / 2)).toBe(true);
    }
  });

  it('shows no trunk but its own: a tree that is there for its shadow is one of its trunks’', () => {
    for (const { seed, p, g } of ALL) {
      const trunks = groveScene(seed, p, g).parts.filter((q) => q.kind === 'trunk');
      for (const t of groveTrees(seed, p, g)) {
        if (t.kind === 'bush' || t.card !== undefined) continue;
        expect(t.shadowOnly).toBe(true);
        expect(trunks.some((q) => q.x === t.x && q.lateral === t.lateral)).toBe(true);
      }
    }
  });

  it('is one chunk’s, the one its rise has its middle in', () => {
    for (const { seed, g } of ALL.slice(0, 12)) {
      const middle = (g.rise.x0 + g.rise.x1) / 2;
      const k = Math.floor(middle / CHUNK_LENGTH);
      const scenes = [-1, 0, 1].map((d) => generateGroves(seed, (k + d) * CHUNK_LENGTH, (k + d + 1) * CHUNK_LENGTH));
      expect(scenes.map((s) => s.length)).toEqual([0, 1, 0]);
      expect(scenes[1]![0]!.rise.x0 + k * CHUNK_LENGTH).toBeCloseTo(g.rise.x0, 6);
    }
  });
});
