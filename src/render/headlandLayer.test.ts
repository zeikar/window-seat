import { describe, expect, it } from 'vitest';
import { headlandOf, headlandRocks } from '../world/bay';
import { coastFeaturesIn } from '../world/coastFeatures';
import { coastPartGeometry } from './coastShapes';
import { createHeadlandGeometry, MAX_HEADLAND_ROCKS, MAX_HEADLAND_TRIANGLES, MAX_HEADLAND_VERTICES, writeHeadland } from './headlandLayer';

describe('a bay’s headland, drawn (#301)', () => {
  const shapes = { crag: coastPartGeometry('crag'), rock: coastPartGeometry('rock') };

  it('fits its pools with every rock, its faces sound, at every bay', () => {
    const { writer: w } = createHeadlandGeometry();
    let bays = 0;
    for (const seed of [1, 2, 3, 7, 11, 42]) {
      for (const f of coastFeaturesIn(seed, -50_000, 80_000)) {
        if (f.kind !== 'bay') continue;
        bays++;
        const head = headlandOf(seed, f);
        expect(headlandRocks(seed, head).length).toBeLessThanOrEqual(MAX_HEADLAND_ROCKS);
        writeHeadland(w, seed, head, f.core[0], shapes);
        expect(w.vertices).toBeLessThan(MAX_HEADLAND_VERTICES * 0.95);
        expect(w.triangles).toBeLessThan(MAX_HEADLAND_TRIANGLES * 0.95);
        for (let v = 0; v < w.vertices; v++) {
          const long = Math.hypot(w.normal[v * 3]!, w.normal[v * 3 + 1]!, w.normal[v * 3 + 2]!);
          if (!Number.isFinite(w.position[v * 3]) || long < 0.9 || long > 1.1) expect.fail(`vertex ${v} at ${f.at}, seed ${seed}: ${long}`);
        }
      }
    }
    expect(bays).toBeGreaterThan(8);
  });

  it('is the same however often it is written', () => {
    const { writer: w } = createHeadlandGeometry();
    const [f] = coastFeaturesIn(7, 20_000, 24_000).filter((c) => c.kind === 'bay');
    const head = headlandOf(7, f!);
    writeHeadland(w, 7, head, f!.core[0], shapes);
    const before = w.position.slice(0, w.vertices * 3);
    writeHeadland(w, 7, head, f!.core[0], shapes);
    expect(w.position.slice(0, w.vertices * 3)).toEqual(before);
  });
});
