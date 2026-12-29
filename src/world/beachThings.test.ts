import { describe, expect, it } from 'vitest';
import { BEACH_THINGS, BEACH_WIDTH_M, CHUNK_LENGTH, SEA_FRONT, SHORE, SHORE_NEAR_M } from '../config';
import { generateBeachThings } from './beachThings';
import { segmentStretches, stretchCore } from './biomes';
import { duneAt, shoreWander } from './coast';
import { COAST_PART_SIZE, coastFeaturesIn, type CoastPart, shoreOpen } from './coastFeatures';
import type { Tree } from './forests';
import { featuresIn } from './line';

// What lies on the open sand (#220). That it keeps out of the gauge is gauge.test.ts's.

const SEEDS = [1, 7, 58, 91, 2024, 0xdeadbeef];
const chunks = Array.from({ length: 500 }, (_, i) => i);
const all = SEEDS.map((seed) => {
  const parts: CoastPart[] = [];
  const plants: Tree[] = [];
  for (const i of chunks) {
    const own = generateBeachThings(seed, i * CHUNK_LENGTH, CHUNK_LENGTH);
    parts.push(...own.parts.map((p) => ({ ...p, x: p.x + i * CHUNK_LENGTH })));
    plants.push(...own.plants.map((p) => ({ ...p, x: p.x + i * CHUNK_LENGTH })));
  }
  return { seed, parts, plants };
});

describe('what lies on the beach', () => {
  it('is on the coasts’ open sand alone, clear of the roads and of what the coast has of its own', () => {
    for (const { seed, parts, plants } of all) {
      const cores = Array.from({ length: 60 }, (_, k) => segmentStretches(seed, k)).flat().filter((s) => s.biome === 'coast').map(stretchCore);
      expect(parts.length).toBeGreaterThan(20);
      expect(plants.length).toBeGreaterThan(50);
      for (const p of [...parts, ...plants]) {
        expect(cores.some((c) => p.x >= c.start && p.x <= c.end), `seed ${seed} at ${p.x}`).toBe(true);
        expect(featuresIn(seed, p.x - 1, p.x + 1)).toEqual([]);
        for (const f of coastFeaturesIn(seed, p.x - 1, p.x + 1)) expect(['beach', 'pines', 'islet']).toContain(f.kind);
      }
      const wall = SHORE_NEAR_M - BEACH_WIDTH_M;
      for (const p of plants) expect(p.lateral).toBeGreaterThan(wall);
      for (const p of parts) {
        const size = COAST_PART_SIZE[p.kind];
        expect(p.lateral - Math.hypot(size[0], size[1]) * p.scale).toBeGreaterThan(wall);
        // Only the piles stand where the waves come.
        if (p.kind !== 'pile') expect(SHORE_NEAR_M + shoreWander(p.x) - p.lateral).toBeGreaterThanOrEqual(SHORE.runM);
      }
    }
  });

  it('is all of its kinds, and most of the sand is bare', () => {
    const kinds = new Set(all.flatMap(({ parts }) => parts.map((p) => p.kind)));
    expect([...kinds].sort()).toEqual(['driftwood', 'floats', 'pile', 'skiff']);
    for (const { parts, seed } of all) {
      const cells = new Set(parts.map((p) => Math.floor(p.x / BEACH_THINGS.cellM)));
      const open = Array.from({ length: 60 }, (_, k) => segmentStretches(seed, k)).flat().filter((s) => s.biome === 'coast' && s.end < chunks.length * CHUNK_LENGTH).reduce((sum, s) => sum + (stretchCore(s).end - stretchCore(s).start) / BEACH_THINGS.cellM, 0);
      expect(cells.size / open).toBeLessThan(0.6);
    }
  });

  it('is the same however the line is cut', () => {
    const { seed, parts, plants } = all[0]!;
    const from = Math.floor(parts[0]!.x) - 37;
    const own = generateBeachThings(seed, from, 500);
    const within = <T extends { x: number }>(items: readonly T[]): T[] => items.filter((p) => p.x >= from && p.x < from + 500);
    expect(own.parts.map((p) => Math.round((p.x + from) * 100))).toEqual(within(parts).map((p) => Math.round(p.x * 100)));
    expect(own.plants).toHaveLength(within(plants).length);
  });
});

describe('the shore', () => {
  it('wanders less than the beach is wide, and joins across the chunks', () => {
    let most = 0;
    for (let x = 0; x < CHUNK_LENGTH; x++) {
      most = Math.max(most, Math.abs(shoreWander(x)));
      expect(shoreWander(x + 3 * CHUNK_LENGTH)).toBeCloseTo(shoreWander(x), 6);
    }
    expect(most).toBeGreaterThan(4);
    expect(most + 1.55 * SHORE.runM).toBeLessThan(BEACH_WIDTH_M);
  });

  it('lies in low dunes on the open sand with marram along their crests, clear of the waves (#301)', () => {
    let grown = 0;
    let highest = 0;
    for (const dune of SHORE.dunes) {
      for (let d = 0; d < CHUNK_LENGTH; d++) {
        const { up, full } = duneAt(dune, d);
        expect(full).toBeGreaterThanOrEqual(0);
        expect(full).toBeLessThanOrEqual(1);
        highest = Math.max(highest, full);
        // Never as far down as a wave runs, nor up at the wall.
        expect(up).toBeGreaterThan(SHORE.runM);
        expect(up).toBeLessThan(BEACH_WIDTH_M - 3);
        // The next chunk's go on where this one's end.
        expect(duneAt(dune, d + CHUNK_LENGTH).up).toBeCloseTo(up, 6);
      }
    }
    expect(highest).toBe(1);
    for (const { plants } of all) grown += plants.filter((p) => p.lateral > BEACH_THINGS.grass.lateralM[1]).length;
    expect(grown).toBeGreaterThan(200);
  });

  it('lies still in a harbour and behind a breakwater, and is open away from them', () => {
    let met = 0;
    for (const seed of SEEDS) {
      for (const f of coastFeaturesIn(seed, 0, 100_000)) {
        const calm = f.kind === 'harbour' || f.kind === 'breakwater' || f.kind === 'bay';
        expect(shoreOpen(seed, f.at)).toBe(calm ? 0 : 1);
        // A bay is calm from end to end.
        expect(shoreOpen(seed, f.kind === 'bay' ? f.core[1] + SEA_FRONT.landM : f.at + f.half + SHORE.easeM + 1)).toBe(1);
        if (calm) met++;
      }
    }
    expect(met).toBeGreaterThan(3);
  });
});
