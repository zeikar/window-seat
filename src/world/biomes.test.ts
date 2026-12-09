import { describe, expect, it } from 'vitest';
import { BIOME_TRANSITION_M, CHUNK_LENGTH, STRETCH_MIN_M, STRETCHES_MAX } from '../config';
import { hash01 } from '../sim/random';
import {
  BIOME_MAX_RATE,
  BIOMES,
  biomeWeights,
  dominantBiome,
  emptyWeights,
  segmentIndexAt,
  segmentStart,
  segmentStretches,
  stretchAt,
  stretchCore,
  type Biome,
} from './biomes';
import { generateChunk } from './generate';

const SEEDS = [1, 7, 2024, 0xdeadbeef];
const TOL = 1e-9;

describe('biome weights', () => {
  it('are each in [0, 1] and sum to 1, near the origin, behind it and far down the line', () => {
    for (const seed of SEEDS) {
      for (const base of [-20_000, 0, 1e9, 3e13]) {
        // Plain loops, one assertion per run: the extremes over every sample.
        let lowest = Infinity;
        let highest = -Infinity;
        let worstSum = 0;
        for (let d = base; d < base + 20_000; d += 7.3) {
          const w = biomeWeights(seed, d);
          let sum = 0;
          for (const b of BIOMES) {
            lowest = Math.min(lowest, w[b]);
            highest = Math.max(highest, w[b]);
            sum += w[b];
          }
          worstSum = Math.max(worstSum, Math.abs(sum - 1));
        }
        expect({ lowest, highest, worstSum: worstSum < TOL }).toEqual({ lowest: 0, highest: 1, worstSum: true });
      }
    }
  });

  it('change no faster than the transition rate allows, so a biome never switches', () => {
    for (const seed of SEEDS) {
      let previous = biomeWeights(seed, -5000);
      let blends = 0;
      let steepest = 0;
      // Plain loops, one assertion per seed: 45 000 samples of six weights each.
      for (let d = -5000 + 1; d < 40_000; d += 1) {
        const w = biomeWeights(seed, d);
        let present = 0;
        for (const b of BIOMES) {
          steepest = Math.max(steepest, Math.abs(w[b] - previous[b]));
          if (w[b] > 0) present++;
        }
        if (present > 1) blends++;
        previous = w;
      }
      expect(steepest).toBeLessThanOrEqual(BIOME_MAX_RATE + TOL);
      expect(steepest).toBeGreaterThan(BIOME_MAX_RATE * 0.9);
      // The blends are there, and each takes the whole transition length.
      expect(blends).toBeGreaterThan(10 * (BIOME_TRANSITION_M - 2));
    }
  });

  it('are equal on both sides of every chunk boundary', () => {
    for (const seed of SEEDS) {
      for (const from of [-20, 0, 5e6]) {
        let previous = generateChunk(seed, from);
        for (let i = from + 1; i < from + 60; i++) {
          const next = generateChunk(seed, i);
          expect(previous.biomes.at(-1)?.x).toBe(CHUNK_LENGTH);
          expect(previous.biomes.at(-1)?.weights).toEqual(next.biomes[0]?.weights);
          const edge = next.start;
          const before = biomeWeights(seed, edge - 1e-6);
          const after = biomeWeights(seed, edge);
          for (const b of BIOMES) expect(Math.abs(before[b] - after[b])).toBeLessThan(1e-6);
          previous = next;
        }
      }
    }
  });

  it('give the same weights for the same seed whatever was asked before, and different ones for another seed', () => {
    const distances = Array.from({ length: 400 }, (_, i) => i * 251.7 - 10_000);
    const forward = distances.map((d) => biomeWeights(11, d));
    const shuffled = distances.map((d, i) => ({ d, i })).sort((a, b) => hash01(3, a.i) - hash01(3, b.i));
    for (const { d, i } of shuffled) {
      biomeWeights(12, d + 999);
      segmentStretches(13, Math.floor(d / 1000));
      expect(biomeWeights(11, d)).toEqual(forward[i]);
    }
    const other = distances.map((d) => biomeWeights(12, d));
    expect(other).not.toEqual(forward);
  });

  it('show every biome over 100 km', () => {
    for (let seed = 0; seed < 40; seed++) {
      const seen = new Set<Biome>();
      for (let d = 0; d < 100_000; d += 50) seen.add(dominantBiome(biomeWeights(seed, d)));
      expect([...seen].sort(), `seed ${seed}`).toEqual([...BIOMES].sort());
    }
  });

  it('fill a given object in place and return it', () => {
    const out = emptyWeights();
    out.coast = 5;
    expect(biomeWeights(7, 123, out)).toBe(out);
    expect(out).toEqual(biomeWeights(7, 123));
  });

  it('reject a distance that is not finite', () => {
    expect(() => biomeWeights(1, Number.NaN)).toThrow(RangeError);
    expect(() => biomeWeights(1, Infinity)).toThrow(RangeError);
  });
});

describe('biome stretches', () => {
  it('tile every segment in order, at least a transition long, a village last and no two neighbours alike', () => {
    for (const seed of SEEDS) {
      for (let k = -40; k < 40; k++) {
        const stretches = segmentStretches(seed, k);
        expect(stretches[0]?.start).toBe(segmentStart(seed, k));
        expect(stretches.at(-1)?.end).toBe(segmentStart(seed, k + 1));
        expect(stretches.at(-1)?.biome).toBe('village');
        expect(stretches.length).toBeGreaterThanOrEqual(2);
        expect(stretches.length).toBeLessThanOrEqual(STRETCHES_MAX + 1);
        stretches.forEach((s, i) => {
          expect(s.end - s.start).toBeGreaterThanOrEqual(BIOME_TRANSITION_M);
          if (s.biome !== 'village') expect(s.end - s.start).toBeGreaterThanOrEqual(STRETCH_MIN_M - 1e-6);
          if (i > 0) {
            expect(s.start).toBe(stretches[i - 1]?.end);
            expect(s.biome).not.toBe(stretches[i - 1]?.biome);
          }
          if (s.biome === 'village') expect(i).toBe(stretches.length - 1);
        });
        expect(Object.isFrozen(stretches)).toBe(true);
      }
    }
  });

  it('start the line at 0 with the opening: paddies, mountain, village', () => {
    for (let seed = 0; seed < 50; seed++) {
      expect(segmentStart(seed, 0)).toBe(0);
      expect(segmentStretches(seed, 0).map((s) => s.biome)).toEqual(['paddies', 'mountain', 'village']);
    }
  });

  it('are the biome alone in their core', () => {
    for (const seed of SEEDS) {
      for (let k = -5; k < 15; k++) {
        for (const s of segmentStretches(seed, k)) {
          const core = stretchCore(s);
          for (let i = 0; i <= 10; i++) {
            const d = core.start + ((core.end - core.start) * i) / 10;
            expect(biomeWeights(seed, d)[s.biome]).toBe(1);
          }
        }
      }
    }
  });

  it('are found by distance, at segment edges too', () => {
    for (const seed of SEEDS) {
      for (let k = -10; k < 10; k++) {
        const start = segmentStart(seed, k);
        expect(segmentIndexAt(seed, start)).toBe(k);
        expect(segmentIndexAt(seed, start - 1e-6)).toBe(k - 1);
        expect(stretchAt(seed, start).stretch).toBe(segmentStretches(seed, k)[0]);
      }
    }
  });
});
