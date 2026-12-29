import { describe, expect, it } from 'vitest';
import { CUTTING, POLE_LATERAL } from '../config';
import { cuttingHeight, cuttingsIn, cuttingWall, generateCuttingPlants } from './cutting';
import { chunkStart, generateChunk } from './generate';
import { featuresIn } from './line';
import { isDark, woodAt } from './woods';

const SEEDS = [1, 3, 4, 6, 8];

describe('the cuttings in the woods (#197)', () => {
  it('lie in the dark woods, clear of the line’s features, and come up out of the ground at their ends', () => {
    let count = 0;
    for (const seed of SEEDS) {
      for (const c of cuttingsIn(seed, 0, 60_000)) {
        count++;
        const where = `seed ${seed}, ${c.x0}`;
        expect(c.x1 - c.x0, where).toBeGreaterThanOrEqual(CUTTING.longM[0] - 1e-6);
        expect(isDark(woodAt(seed, c.x0)) && isDark(woodAt(seed, c.x1)), where).toBe(true);
        for (const f of featuresIn(seed, c.x0, c.x1)) expect(f.end <= c.x0 || f.start >= c.x1, where).toBe(true);
        for (const x of [c.x0, c.x1]) expect(cuttingHeight(c, x, 18), where).toBe(0);
        const middle = (c.x0 + c.x1) / 2;
        expect(cuttingWall(c, middle), where).toBeGreaterThan(1);
        // It stands behind the poles, is down again before the next row of the land, and has no step but its wall.
        expect(cuttingHeight(c, middle, POLE_LATERAL + 0.3), where).toBe(0);
        expect(cuttingHeight(c, middle, CUTTING.outerM), where).toBe(0);
        for (let x = c.x0; x < c.x1; x += 1) for (const l of [14, 18, 24, 30, 40]) expect(Math.abs(cuttingHeight(c, x + 1, l) - cuttingHeight(c, x, l)), where).toBeLessThan(1.2);
      }
    }
    expect(count).toBeGreaterThan(12);
  });

  it('are the same from either chunk they lie in, and their plants each in one', () => {
    let cut = 0;
    for (const seed of SEEDS) {
      for (const c of cuttingsIn(seed, 0, 60_000)) {
        const k = Math.floor(c.x0 / 200);
        const plants = generateCuttingPlants(seed, chunkStart(k), chunkStart(k + 2));
        const [a, b] = [generateCuttingPlants(seed, chunkStart(k), chunkStart(k + 1)), generateCuttingPlants(seed, chunkStart(k + 1), chunkStart(k + 2))];
        expect(plants.length).toBeGreaterThan(20);
        expect(a.length + b.length).toBe(plants.length);
        // On the slope or in the wall's face, none in the air.
        for (const t of plants) {
          const x = chunkStart(k) + t.x;
          if (x < c.x0 || x > c.x1) continue;
          const ground = cuttingHeight(c, x, Math.max(t.lateral, CUTTING.footM + CUTTING.batterM));
          expect(t.ground! <= ground, `seed ${seed}, ${t.x}`).toBe(true);
        }
        if (c.x1 <= chunkStart(k + 1)) continue;
        cut++;
        const [l, r] = [generateChunk(seed, k), generateChunk(seed, k + 1)].map((chunk) => chunk.middle.cuttings.find((o) => o.id === c.id)!);
        for (const lateral of [13.5, 17, 25]) expect(cuttingHeight(l!, 200, lateral)).toBeCloseTo(cuttingHeight(r!, 0, lateral), 6);
      }
    }
    expect(cut).toBeGreaterThan(1);
  });

  it('run out at both ends: the bank is low where it stops, and its plants come down with it (#273)', () => {
    const { end, rampM } = CUTTING;
    const sum = { ends: 0, middle: 0 };
    const count = { ends: 0, middle: 0 };
    for (const seed of SEEDS) {
      for (const c of cuttingsIn(seed, 0, 60_000)) {
        const where = `seed ${seed}, ${c.x0}`;
        // Its edge lies anywhere within `raggedM` of the end (render/tunnelLayers.ts): nowhere a step one sees from the seat.
        for (const x of [c.x0 + end.raggedM, c.x1 - end.raggedM]) {
          expect(cuttingWall(c, x), where).toBeLessThan(0.45);
          for (let l = CUTTING.footM; l < CUTTING.outerM; l += 1) expect(cuttingHeight(c, x, l), where).toBeLessThan(0.75);
        }
        for (const t of generateCuttingPlants(seed, c.x0, c.x1)) {
          // Those on the slope: the wall's own go by the wall.
          if (t.lateral < CUTTING.footM + CUTTING.batterM + 0.1) continue;
          const within = Math.min(t.x, c.x1 - c.x0 - t.x);
          const at = within < 9 ? 'ends' : within > rampM ? 'middle' : null;
          if (!at) continue;
          sum[at] += t.height;
          count[at]++;
        }
      }
    }
    expect(count.ends).toBeGreaterThan(20);
    expect(sum.ends / count.ends).toBeLessThan((0.8 * sum.middle) / count.middle);
  });
});
