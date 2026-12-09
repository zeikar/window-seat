import { describe, expect, it } from 'vitest';
import {
  BEACH_WIDTH_M,
  CHUNK_LENGTH,
  COAST_SAMPLE_STEP,
  COAST_SEA_THRESHOLD,
  SEA_OUTER_M,
  SEA_WALL_FADE_TO_M,
  SEA_WALL_HEIGHT_M,
  SHORE_NEAR_M,
} from '../config';
import { BIOME_MAX_RATE, biomeWeights, segmentStretches, stretchCore, type BiomeStretch } from './biomes';
import { coastWeight, generateShore, ridgeScale, seaWall, shoreForWeight, shoreLateral } from './coast';
import { generateChunk } from './generate';
import { footprints, gaugeIntrusion } from './gauge';

const SEEDS = [1, 7, 2024, 31337, 0xdeadbeef];

/** The first `count` coast stretches of a seed. */
function coastStretches(seed: number, count: number): BiomeStretch[] {
  const out: BiomeStretch[] = [];
  for (let k = 0; out.length < count && k < 200; k++) for (const s of segmentStretches(seed, k)) if (s.biome === 'coast' && out.length < count) out.push(s);
  return out;
}

describe('the coast', () => {
  it('scales the ridges by one less the coast weight, continuously along the line', () => {
    for (const seed of SEEDS) {
      const [stretch] = coastStretches(seed, 1) as [BiomeStretch];
      let previous = ridgeScale(seed, stretch.start - 400);
      for (let d = stretch.start - 400; d < stretch.end + 400; d += 1) {
        const scale = ridgeScale(seed, d);
        expect(scale).toBe(1 - biomeWeights(seed, d).coast);
        expect(scale).toBeGreaterThanOrEqual(0);
        expect(scale).toBeLessThanOrEqual(1);
        expect(Math.abs(scale - previous)).toBeLessThanOrEqual(BIOME_MAX_RATE + 1e-9);
        previous = scale;
      }
      // Full height inland, gone in the coast's core.
      const core = stretchCore(stretch);
      expect(ridgeScale(seed, (core.start + core.end) / 2)).toBe(0);
      expect(ridgeScale(seed, stretch.start - 400)).toBe(1);
    }
  });

  it('has sea wherever the coast weight is above its threshold, and only there', () => {
    let sea = 0;
    let land = 0;
    for (const seed of SEEDS) {
      for (const stretch of coastStretches(seed, 3)) {
        for (let d = stretch.start - 300; d < stretch.end + 300; d += 3) {
          const w = coastWeight(seed, d);
          const shore = shoreLateral(seed, d);
          if (w > COAST_SEA_THRESHOLD) {
            expect(shore, `seed ${seed} at ${d}`).not.toBeNull();
            expect(shore).toBeGreaterThanOrEqual(SHORE_NEAR_M);
            expect(shore).toBeLessThan(SEA_OUTER_M);
            sea++;
          } else {
            expect(shore).toBeNull();
            land++;
          }
        }
      }
    }
    expect(sea).toBeGreaterThan(100);
    expect(land).toBeGreaterThan(100);
  });

  it('brings the waterline in continuously as the weight rises, from the horizon to SHORE_NEAR_M', () => {
    expect(shoreForWeight(COAST_SEA_THRESHOLD)).toBeNull();
    expect(shoreForWeight(1)).toBe(SHORE_NEAR_M);
    expect(shoreForWeight(COAST_SEA_THRESHOLD + 1e-9)).toBeCloseTo(SEA_OUTER_M, 3);
    let previous = SEA_OUTER_M;
    for (let w = COAST_SEA_THRESHOLD + 0.001; w <= 1; w += 0.001) {
      const shore = shoreForWeight(w) ?? NaN;
      expect(shore).toBeLessThan(previous);
      expect(previous - shore).toBeLessThan(10);
      previous = shore;
    }
  });

  it('runs a beach along the waterline and a low sea wall behind it, fading out far from the line', () => {
    const near = seaWall(SHORE_NEAR_M);
    expect(near?.height).toBe(SEA_WALL_HEIGHT_M);
    expect(near?.lateral1).toBe(SHORE_NEAR_M - BEACH_WIDTH_M);
    expect(near?.lateral0).toBeLessThan(near?.lateral1 ?? 0);
    expect(seaWall(SEA_WALL_FADE_TO_M + BEACH_WIDTH_M + 10)).toBeNull();
    let previous = SEA_WALL_HEIGHT_M;
    for (let shore = SHORE_NEAR_M; shore < SEA_OUTER_M; shore += 0.5) {
      const h = seaWall(shore)?.height ?? 0;
      expect(h).toBeLessThanOrEqual(previous);
      expect(previous - h).toBeLessThan(0.05);
      previous = h;
    }
  });

  it('samples the shoreline along a chunk on a grid shared with its neighbours, or not at all inland', () => {
    for (const seed of SEEDS) {
      const [stretch] = coastStretches(seed, 1) as [BiomeStretch];
      const first = Math.floor((stretch.start - 200) / CHUNK_LENGTH);
      let withSea = 0;
      for (let index = first; index < first + Math.ceil((stretch.end - stretch.start + 400) / CHUNK_LENGTH); index++) {
        const a = generateChunk(seed, index);
        const b = generateChunk(seed, index + 1);
        expect(a.middle.shore).toEqual(generateShore(seed, a.start, a.length));
        if (a.middle.shore.length === 0) {
          for (let x = 0; x <= CHUNK_LENGTH; x += COAST_SAMPLE_STEP) expect(shoreLateral(seed, a.start + x)).toBeNull();
          continue;
        }
        withSea++;
        expect(a.middle.shore).toHaveLength(CHUNK_LENGTH / COAST_SAMPLE_STEP + 1);
        a.middle.shore.forEach((s, i) => expect(s).toEqual({ x: i * COAST_SAMPLE_STEP, shore: shoreLateral(seed, a.start + s.x) }));
        // The last sample of a chunk is the first of the next.
        if (b.middle.shore.length > 0) expect(a.middle.shore.at(-1)?.shore).toBe(b.middle.shore[0]?.shore);
      }
      expect(withSea).toBeGreaterThan(0);
    }
  });

  it('keeps every footprint of the beach, the sea and the sea wall out of the structure gauge', () => {
    let checked = 0;
    const problems: string[] = [];
    for (let seed = 1; seed <= 30; seed++) {
      for (const stretch of coastStretches(seed, 2)) {
        for (let index = Math.floor(stretch.start / CHUNK_LENGTH) - 1; index <= Math.floor(stretch.end / CHUNK_LENGTH) + 1; index++) {
          const chunk = generateChunk(seed, index);
          for (const f of footprints(chunk)) {
            if (f.source !== 'middle.shore') continue;
            const part = gaugeIntrusion(f, chunk.start);
            if (part) problems.push(`${f.kind} of chunk ${index}, seed ${seed}: enters the ${part.name}`);
            checked++;
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(1000);
  });
});
