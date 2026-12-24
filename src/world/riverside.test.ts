import { describe, expect, it } from 'vitest';
import { chunkStart, generateChunk } from './generate';
import { featuresIn } from './line';
import { channelEdges, riverValley, valleyHeight, valleyReach, waterHeight, whiteWater } from './river';
import { layRiverside, RIVER_PART_KINDS } from './riverside';

/** The first rivers of some seeds. */
const VALLEYS = [1, 2, 4, 5, 7, 8].flatMap((seed) => featuresIn(seed, 0, 60_000).filter((f) => f.kind === 'bridge').slice(0, 5).map((f) => ({ seed, v: riverValley(seed, f) })));

describe('what lies along a river (#197)', () => {
  it('is each river’s own mix: weirs, road bridges, dykes, willows and bamboo each at some, and no two alike in a ride', () => {
    const looks = VALLEYS.map(({ seed, v }) => {
      const { parts, plants } = layRiverside(seed, v);
      const count = (kind: string): number => plants.filter((t) => (t.verge ?? t.card ?? t.kind) === kind).length;
      return { seed, weir: v.weir !== null, road: v.road !== null, dykes: v.dykes[0] > 0 || v.dykes[1] > 0, willow: count('willow') > 0, bamboo: count('bamboo') > 0, reeds: count('reeds'), stones: parts.filter((p) => p.kind.startsWith('boulder')).length };
    });
    for (const what of ['weir', 'road', 'dykes', 'willow', 'bamboo'] as const) {
      const share = looks.filter((l) => l[what]).length / looks.length;
      expect(share, what).toBeGreaterThan(0.1);
      expect(share, what).toBeLessThan(0.95);
    }
    for (const l of looks) {
      expect(l.stones).toBeGreaterThan(3);
      expect(l.reeds).toBeGreaterThan(10);
    }
    for (const seed of new Set(VALLEYS.map((o) => o.seed))) {
      const mine = looks.filter((l) => l.seed === seed).map((l) => JSON.stringify([l.weir, l.road, l.dykes, l.willow, l.bamboo, l.reeds, l.stones]));
      expect(new Set(mine).size).toBe(mine.length);
    }
  });

  it('lies on the valley’s ground or in its water, inside the valley, a weir where the water breaks', () => {
    for (const { seed, v } of VALLEYS) {
      const { parts, plants } = layRiverside(seed, v);
      const [x0, x1] = [v.x0 - valleyReach(v, 0), v.x1 + valleyReach(v, 1)];
      for (const t of plants) {
        const where = `seed ${seed}, ${t.x}, ${t.lateral}`;
        expect(t.x > x0 && t.x < x1, where).toBe(true);
        expect(t.ground!, where).toBeCloseTo(valleyHeight(v, t.x, t.lateral) - 0.05, 6);
      }
      for (const p of parts) {
        expect(RIVER_PART_KINDS).toContain(p.kind);
        expect(p.x > x0 && p.x < x1, `${p.kind} at ${p.x}`).toBe(true);
      }
      if (!v.weir) continue;
      const { lateral } = v.weir;
      // The water stands higher behind it, by its drop, and is white under it alone.
      expect(waterHeight(v, lateral + 0.1) - waterHeight(v, lateral - 3)).toBeGreaterThan(0.6);
      expect(whiteWater(v, lateral - 0.5)).toBeGreaterThan(0.9);
      expect(whiteWater(v, lateral + 6)).toBeLessThan(0.3);
      const [e0, e1] = channelEdges(v, lateral);
      expect(parts.filter((p) => p.kind === 'weir-end').map((p) => p.x)).toEqual([expect.closeTo(e0, 0), expect.closeTo(e1, 0)]);
    }
  });

  it('is shared out between the chunks a valley lies in, each thing in one', () => {
    for (const { seed, v } of VALLEYS.slice(0, 8)) {
      const [k0, k1] = [Math.floor((v.x0 - 12) / 200), Math.floor((v.x1 + 12) / 200)];
      const whole = layRiverside(seed, v);
      const found = { parts: 0, plants: 0 };
      for (let k = k0; k <= k1; k++) {
        const { middle } = generateChunk(seed, k);
        const inside = (x: number): boolean => x + chunkStart(k) > v.x0 - 12 && x + chunkStart(k) < v.x1 + 12;
        found.parts += middle.riverParts.filter((p) => inside(p.x)).length;
        found.plants += middle.bankPlants.filter((t) => inside(t.x)).length;
      }
      expect(found).toEqual({ parts: whole.parts.length, plants: whole.plants.length });
    }
  });
});
