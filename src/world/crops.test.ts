import { describe, expect, it } from 'vitest';
import { DRY_CROPS, LEVEE_WIDTH_M } from '../config';
import { hash01 } from '../sim/random';
import { dryCrop, type DryCrop } from './crops';
import { footprints } from './gauge';
import { generateChunk } from './generate';
import { overlapsAny } from './landuse';

// What the dry fields grow (#223, #238): how often each crop, and where the sunflowers stand.

const SEEDS = [7, 11, 64, 91];
const CHUNKS = SEEDS.flatMap((seed) => Array.from({ length: 90 }, (_, k) => generateChunk(seed, k)));

describe('the dry fields’ crops', () => {
  it('are soybeans on half, and of the rest sweet potatoes, sunflowers and plain grass', () => {
    const of: Record<DryCrop, number> = { beans: 0, potatoes: 0, sunflowers: 0, grass: 0 };
    const n = 20_000;
    for (let i = 0; i < n; i++) of[dryCrop(hash01(1, i, 5))]++;
    const rest = 1 - DRY_CROPS.beans;
    expect(of.beans / n).toBeCloseTo(DRY_CROPS.beans, 1);
    expect(of.potatoes / n).toBeCloseTo(rest * DRY_CROPS.potatoes, 1);
    expect(of.sunflowers / n).toBeCloseTo(rest * DRY_CROPS.sunflowers, 1);
    expect(of.grass).toBeGreaterThan(n * 0.1);
  });

  it('stand sunflowers in their own fields alone, inside the levees and off all else that stands there', () => {
    let plants = 0;
    for (const chunk of CHUNKS) {
      const { fieldPlants, groundStrips, roads, ditches, fieldThings } = chunk.middle;
      if (fieldPlants.length === 0) continue;
      const marks = footprints(chunk).filter((f) => f.source === 'middle.fieldPlants');
      expect(marks).toHaveLength(fieldPlants.length);
      const fields = groundStrips.filter((s) => s.cover === 'field' && dryCrop(s.shade) === 'sunflowers');
      for (const [i, m] of marks.entries()) {
        const { x } = fieldPlants[i]!;
        expect(x >= 0 && x < chunk.length).toBe(true);
        const field = fields.find((s) => m.x0 >= s.parcelX0 + LEVEE_WIDTH_M && m.x1 <= s.parcelX1 - LEVEE_WIDTH_M && m.lateral0 >= s.lateral0 + LEVEE_WIDTH_M && m.lateral1 <= s.lateral1 - LEVEE_WIDTH_M);
        if (!field) expect.fail(`a sunflower out of its field at ${chunk.start + x}, seed ${chunk.seed}`);
        if (overlapsAny([...roads, ...ditches], m.x0, m.x1, m.lateral0, m.lateral1)) expect.fail(`a sunflower on a road at ${chunk.start + x}, seed ${chunk.seed}`);
        for (const t of fieldThings) if (t.x > m.x0 && t.x < m.x1 && t.lateral > m.lateral0 && t.lateral < m.lateral1) expect.fail(`a sunflower in a ${t.kind}`);
        plants++;
      }
    }
    expect(plants).toBeGreaterThan(2000);
  });

  it('are a sight now and then: a field of sunflowers every few kilometres, on every seed', () => {
    for (const seed of SEEDS) {
      const fields = new Set<number>();
      for (const c of CHUNKS) if (c.seed === seed && c.middle.fieldPlants.length > 0) for (const s of c.middle.groundStrips) if (s.cover === 'field' && s.lateral0 <= DRY_CROPS.himawari.toM && dryCrop(s.shade) === 'sunflowers') fields.add(s.parcel!);
      // 18 km of line.
      expect(fields.size, `seed ${seed}`).toBeGreaterThanOrEqual(2);
      expect(fields.size, `seed ${seed}`).toBeLessThanOrEqual(12);
    }
  });

  it('are the same for the same seed', () => {
    const at = CHUNKS.findIndex((c) => c.middle.fieldPlants.length > 0);
    const c = CHUNKS[at]!;
    expect(generateChunk(c.seed, c.index).middle.fieldPlants).toEqual(c.middle.fieldPlants);
  });
});
