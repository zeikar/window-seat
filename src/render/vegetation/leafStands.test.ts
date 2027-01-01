import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, FAR_CHUNK_SPAN, LEAF_STANDS, RIDGE_LAYERS, SEASON_LEAVES } from '../../config';
import { BLOSSOM, EVERGREEN, LEAF_GLSL, type Leaf, leafStand } from './leafStands';

const STRIP_M = CHUNK_LENGTH * FAR_CHUNK_SPAN;
const SHARES = [0.14, 0.24, 0.24, 0.07] as const;
const [NEARER, FARTHER] = [RIDGE_LAYERS[0]!.depth, RIDGE_LAYERS[1]!.depth];
/** Every crown's leaf on a hill's side: 4 m apart along, 3 m up. */
const hill = (out: number, shares: readonly [number, number, number, number]): Leaf[][] =>
  Array.from({ length: 30 }, (_, j) => Array.from({ length: STRIP_M / 4 }, (_, i) => leafStand(4 * i, 3 * j, out, shares)));

describe('the stands the woods turn in (#361)', () => {
  it('have each leaf’s share of a hill, within a few hundredths', () => {
    const all = [NEARER, FARTHER].flatMap((out) => hill(out, SHARES).flat());
    const share = (leaf: Leaf): number => all.filter((l) => l === leaf).length / all.length;
    expect(Math.abs(share(BLOSSOM) - SHARES[3])).toBeLessThan(0.03);
    for (const leaf of [1, 2, 3] as const) expect(Math.abs(share(leaf) - SHARES[leaf - 1]! * (1 - SHARES[3])), `${leaf}`).toBeLessThan(0.05);
  });

  it('turn nothing in summer', () => {
    expect(hill(NEARER, SEASON_LEAVES.summer.hills).flat().every((leaf) => leaf === EVERGREEN)).toBe(true);
  });

  it('are many crowns wide, and run on over a far chunk’s edge', () => {
    const shares = [...SEASON_LEAVES.autumn.hills.slice(0, 3), 0] as unknown as readonly [number, number, number, number];
    const rows = hill(NEARER, shares);
    const changes = rows.flatMap((row) => row.filter((leaf, i) => leaf !== row[(i + 1) % row.length])).length;
    expect(rows.flat().length / changes).toBeGreaterThan(5);
    for (let up = 0; up < 90; up += 1.7) for (let x = -60; x < 60; x += 3) expect(leafStand(x + STRIP_M, up, NEARER, SHARES)).toBe(leafStand(x, up, NEARER, SHARES));
  });

  it('are others on the farther hill', () => {
    const [near, far] = [hill(NEARER, SHARES).flat(), hill(FARTHER, SHARES).flat()];
    expect(near.filter((leaf, i) => leaf !== far[i]).length / near.length).toBeGreaterThan(0.3);
  });

  it('ask nothing of the shader that the twin has not', () => {
    // The same terms, by the numbers in them: to change one is to change both.
    for (const term of ['uint(c.x) * 374761393u', 'uint(c.y) * 668265263u', 'h >> 13', '* 1274126177u', 'h >> 16', '>> 8', '37.0 * round', '53.0 * round', '23.0 * round', '11.0 * round', '0.37 * at.y', '71.0 * round', '0.25 * sin(1.3 * at.y)', '0.12 * sin(1.3 * at.y)', '+ 64.0', '+ 31.0', '+ 7.0']) {
      expect(LEAF_GLSL.replace('? 64.0', '+ 64.0'), term).toContain(term);
    }
    expect(LEAF_GLSL).toContain(String(1 / LEAF_STANDS.upM));
    // Whole stands in a strip, or they would not come round.
    expect(LEAF_GLSL).toContain(`${Math.round(STRIP_M / LEAF_STANDS.alongM)}.0)`);
  });
});
