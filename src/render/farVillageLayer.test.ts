import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, FAR_CHUNK_SPAN } from '../config';
import { farVillageFrom } from '../world/farVillages';
import { createFarVillageGeometry, MAX_FAR_VILLAGE_TRIANGLES, MAX_FAR_VILLAGE_VERTICES, writeFarVillage } from './farVillageLayer';

const SLOT_M = FAR_CHUNK_SPAN * CHUNK_LENGTH;

describe('the far villages’ mesh (#302)', () => {
  const { geometry, writer } = createFarVillageGeometry();

  it('keeps a sample of the line within 80% of its room, and few triangles drawn', () => {
    let [vertices, written, drawn] = [0, 0, 0];
    for (let s = 0; s < 40; s++) {
      for (let m = 0; m < 30; m++) {
        const v = farVillageFrom(s * 7919 + 3, m * SLOT_M);
        if (!v) continue;
        drawn = Math.max(drawn, writeFarVillage(writer, v, m * SLOT_M));
        vertices = Math.max(vertices, writer.vertices);
        written = Math.max(written, writer.triangles.reduce((a, b) => a + b, 0));
      }
    }
    expect(drawn).toBeGreaterThan(500);
    expect(drawn).toBeLessThan(5000);
    expect(vertices).toBeLessThanOrEqual(0.8 * MAX_FAR_VILLAGE_VERTICES);
    expect(written).toBeLessThanOrEqual(0.8 * MAX_FAR_VILLAGE_TRIANGLES);
  });

  it('writes a village in its slot’s frame, and nothing where there is none', () => {
    const v = farVillageFrom(7, 0)!;
    const triangles = writeFarVillage(writer, v, 0);
    expect(triangles).toBeGreaterThan(200);
    const p = geometry.getAttribute('position');
    const index = geometry.getIndex()!;
    for (let i = 0; i < triangles * 3; i++) {
      const k = index.getX(i);
      expect(p.getX(k)).toBeGreaterThan(v.from - 20);
      expect(p.getX(k)).toBeLessThan(v.to + 20);
      expect(p.getZ(k)).toBeLessThan(-170);
    }
    expect(writeFarVillage(writer, null, 0)).toBe(0);
  });
});
