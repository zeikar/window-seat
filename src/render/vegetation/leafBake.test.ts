import { describe, expect, it } from 'vitest';
import { bakeLeaves, LEAF_CLUSTER_REACH, LEAF_LAYERS, LEAF_TILES } from './leafBake';

// The leaf clusters (#65): deterministic, each clear of its tile's edges, full enough to be a mass
// and ragged enough to be leaves.

const SIZE = 256;
const TILE = SIZE / LEAF_TILES;
const layers = LEAF_LAYERS.map((layer, i) => ({ layer, r: bakeLeaves(layer, SIZE, 40 + i) }));

describe('the leaf clusters', () => {
  it('are deterministic: the same seed paints the same bytes, another seed others', () => {
    for (const [i, { layer, r }] of layers.entries()) {
      expect(bakeLeaves(layer, SIZE, 40 + i).data, layer).toEqual(r.data);
      expect(bakeLeaves(layer, SIZE, 90 + i).data, layer).not.toEqual(r.data);
    }
  });

  it('keep each cluster inside its reach, clear of its neighbours', () => {
    for (const { layer, r } of layers) {
      let out = 0;
      for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
          const dx = ((x % TILE) + 0.5) / (TILE / 2) - 1;
          const dy = ((y % TILE) + 0.5) / (TILE / 2) - 1;
          // A leaf's own half-width past the reach, at most.
          if (Math.hypot(dx, dy) > LEAF_CLUSTER_REACH + 0.04 && r.data[(y * SIZE + x) * 4 + 3]! > 0) out++;
        }
      }
      expect(out, layer).toBe(0);
    }
  });

  it('are full in the middle with gaps at the edge, no two alike, lighter towards the top', () => {
    for (const { layer, r } of layers) {
      const covers: number[] = [];
      for (let t = 0; t < LEAF_TILES * LEAF_TILES; t++) {
        const ox = (t % LEAF_TILES) * TILE;
        const oy = Math.floor(t / LEAF_TILES) * TILE;
        let covered = 0;
        const light = [0, 0];
        const leaves = [0, 0];
        for (let y = 0; y < TILE; y++) {
          for (let x = 0; x < TILE; x++) {
            const i = ((oy + y) * SIZE + ox + x) * 4;
            if (r.data[i + 3]! < 128) continue;
            covered++;
            const half = y < TILE / 2 ? 0 : 1;
            light[half]! += r.data[i + 2]!;
            leaves[half]!++;
          }
        }
        covers.push(covered);
        expect(covered / (TILE * TILE), `${layer} ${t}`).toBeGreaterThan(0.25);
        expect(covered / (TILE * TILE), `${layer} ${t}`).toBeLessThan(0.75);
        // Row 0 is a raster's top.
        expect(light[0]! / leaves[0]!, `${layer} ${t}`).toBeGreaterThan(light[1]! / leaves[1]! + 8);
      }
      expect(new Set(covers).size, layer).toBe(covers.length);
    }
  });

  it('lay leaves whose normals lean every way, none past the plane', () => {
    for (const { layer, r } of layers) {
      let left = 0;
      let right = 0;
      let n = 0;
      for (let i = 0; i < r.data.length; i += 4) {
        if (r.data[i + 3]! < 128) continue;
        n++;
        if (r.data[i]! < 108) left++;
        if (r.data[i]! > 148) right++;
      }
      expect(left / n, layer).toBeGreaterThan(0.15);
      expect(right / n, layer).toBeGreaterThan(0.15);
    }
  });
});
