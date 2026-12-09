import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, GROUND_ROW_EDGES, TREE_SHAPES } from '../config';
import { biomeWeights, emptyWeights } from './biomes';
import { generateForest, TREE_KINDS } from './forests';
import { chunkStart, generateChunk } from './generate';

const SEEDS = [1, 7, 2024, 31337, 0xdeadbeef];

describe('forests', () => {
  it('are deterministic, and a window holds exactly the trees of the chunks it spans', () => {
    for (const seed of SEEDS) {
      // The first chunks with forest trees.
      let k = 0;
      while (generateForest(seed, chunkStart(k), chunkStart(k + 1)).length < 50) k++;
      const a = generateForest(seed, chunkStart(k), chunkStart(k + 1));
      generateForest(seed, chunkStart(k + 30), chunkStart(k + 31));
      expect(generateForest(seed, chunkStart(k), chunkStart(k + 1))).toEqual(a);
      const from = chunkStart(k) - 77.5;
      const to = chunkStart(k) + 93.25;
      const whole = generateForest(seed, from, to).map((t) => `${t.kind} ${(t.x + from).toFixed(6)} ${t.lateral}`);
      const parts = [
        ...generateForest(seed, from, chunkStart(k)).map((t) => ({ ...t, x: t.x + from })),
        ...generateForest(seed, chunkStart(k), to).map((t) => ({ ...t, x: t.x + chunkStart(k) })),
      ].map((t) => `${t.kind} ${t.x.toFixed(6)} ${t.lateral}`);
      expect(parts.sort()).toEqual(whole.sort());
    }
  });

  it('grow denser with the forest weight: none where it is 0, the most in a forest core', () => {
    // Bins: exactly 0, then (0, 0.25), [0.25, 0.5), [0.5, 0.75), [0.75, 1), exactly 1.
    const BINS = 6;
    const bin = (w: number): number => (w === 0 ? 0 : w === 1 ? 5 : 1 + Math.floor(w * 4));
    const count = new Array<number>(BINS).fill(0);
    const metres = new Array<number>(BINS).fill(0);
    const weights = emptyWeights();
    for (const seed of SEEDS) {
      for (let k = 0; k < 300; k++) {
        const start = chunkStart(k);
        for (let s = 2.5; s < CHUNK_LENGTH; s += 5) {
          const b = bin(biomeWeights(seed, start + s, weights).forest);
          metres[b] = (metres[b] ?? 0) + 5;
        }
        for (const t of generateForest(seed, start, start + CHUNK_LENGTH)) {
          const b = bin(biomeWeights(seed, start + t.x, weights).forest);
          count[b] = (count[b] ?? 0) + 1;
        }
      }
    }
    const density = count.map((c, i) => (c / (metres[i] || 1)) * 100);
    expect(density[0]).toBe(0);
    for (let i = 2; i < density.length; i++) expect(density[i], `bin ${i}: ${density}`).toBeGreaterThan((density[i - 1] ?? 0) * 0.9);
    expect(density.at(-1)).toBeGreaterThan(3 * (density[1] ?? 0));
    expect(density.at(-1)).toBeGreaterThan(100);
  });

  it('keeps each crown inside its ground row, and has every tree in a forest or a village', () => {
    const kinds = new Set<string>();
    for (const seed of SEEDS) {
      for (let k = 0; k < 120; k++) {
        const chunk = generateChunk(seed, k);
        for (const t of chunk.middle.trees) {
          kinds.add(t.kind);
          const w = biomeWeights(seed, chunk.start + t.x);
          expect(w.forest + w.village).toBeGreaterThan(0);
          const shape = TREE_SHAPES[t.kind];
          expect(t.crown).toBeCloseTo(t.height * shape.crown, 9);
          const row = GROUND_ROW_EDGES.findIndex((e, i) => t.lateral >= e && t.lateral < (GROUND_ROW_EDGES[i + 1] ?? 0));
          expect(row).toBeGreaterThanOrEqual(0);
          expect(t.lateral - t.crown).toBeGreaterThanOrEqual(GROUND_ROW_EDGES[row] ?? Number.NaN);
          expect(t.lateral + t.crown).toBeLessThanOrEqual(GROUND_ROW_EDGES[row + 1] ?? Number.NaN);
        }
      }
    }
    expect([...kinds].sort()).toEqual([...TREE_KINDS].sort());
  });
});
