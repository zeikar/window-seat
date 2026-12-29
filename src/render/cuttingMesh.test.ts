import { ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { CUTTING } from '../config';
import { cuttingsIn } from '../world/cutting';
import { generateChunk } from '../world/generate';
import { CuttingBanks, MAX_CUTTING_TRIANGLES } from './cuttingMesh';

describe('a cutting’s banks (#197)', () => {
  it('are drawn from end to end in each chunk they lie in, facing the train, and nowhere else', () => {
    const banks = new CuttingBanks(new ShaderMaterial(), new ShaderMaterial());
    const g = banks.mesh.geometry;
    // As a hill's: one program draws both.
    expect(g.hasAttribute('normal')).toBe(true);
    let seen = 0;
    for (const seed of [1, 3, 6, 7]) {
      for (const c of cuttingsIn(seed, 0, 40_000)) {
        for (let k = Math.floor(c.x0 / 200); k <= Math.floor(c.x1 / 200); k++) {
          const chunk = generateChunk(seed, k);
          banks.build(chunk);
          const count = g.drawRange.count;
          expect(count).toBeLessThanOrEqual(MAX_CUTTING_TRIANGLES * 3);
          const p = g.getAttribute('position').array;
          const within = g.getAttribute('normal');
          let [from, to] = [Infinity, -Infinity];
          for (let i = 0; i < count; i += 3) {
            const [a, b, d] = [0, 1, 2].map((n) => 3 * g.index!.array[i + n]!) as [number, number, number];
            for (const v of [a, b, d]) {
              from = Math.min(from, p[v]!);
              to = Math.max(to, p[v]!);
              // Each corner says how far in from the nearer end it is, where the bank runs out (#273).
              const own = chunk.middle.cuttings.find((o) => p[v]! >= o.x0 - 1e-3 && p[v]! <= o.x1 + 1e-3)!;
              expect(within.getX(v / 3)).toBeCloseTo(Math.min(p[v]! - own.x0, own.x1 - p[v]!), 3);
              expect(-p[v + 2]!).toBeGreaterThan(CUTTING.footM - 0.1);
              expect(-p[v + 2]!).toBeLessThanOrEqual(CUTTING.outerM);
            }
            // Up or towards the train (+z): never seen from behind.
            const up = (p[b + 2]! - p[a + 2]!) * (p[d]! - p[a]!) - (p[b]! - p[a]!) * (p[d + 2]! - p[a + 2]!);
            expect(up).toBeGreaterThan(-1e-3);
          }
          expect(from).toBeCloseTo(Math.max(Math.min(...chunk.middle.cuttings.map((o) => o.x0)), 0), 3);
          expect(to).toBeCloseTo(Math.min(Math.max(...chunk.middle.cuttings.map((o) => o.x1)), 200), 3);
          seen++;
        }
      }
    }
    expect(seen).toBeGreaterThan(8);
    banks.build({ ...generateChunk(1, 0), middle: { ...generateChunk(1, 0).middle, cuttings: [] } });
    expect(g.drawRange.count).toBe(0);
    expect(banks.mesh.visible).toBe(false);
    banks.dispose();
  });
});
