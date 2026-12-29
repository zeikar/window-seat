import { describe, expect, it } from 'vitest';
import {
  CHUNK_LENGTH,
  HOUSE_ROTATION_JITTER_DEG,
  HOUSE_SHAPES,
  NEAR_GROUND_OUTER,
  STATION_YARD_LATERAL_M,
  VILLAGE_VENDING_HEIGHT_M,
  VILLAGE_FEATURE_CLEARANCE_M,
} from '../config';
import { biomeWeights, emptyWeights, segmentStretches, stretchCore, type Biome } from './biomes';
import { MAX_TREES_PER_KIND, TREE_KINDS } from './forests';
import { gaugeIntrusion, type Footprint } from './gauge';
import { chunkStart, generateChunk, type ChunkDescription } from './generate';
import { featuresIn, nextFeature, type LineFeature } from './line';
import {
  generateVillage,
  houseFootprints,
  HOUSE_TYPES,
  MAX_VILLAGE_VENDING,
  type House,
  vendingExtent,
  vendingFootprints,
  VILLAGE_VENDING_KINDS,
} from './villages';
import { treeFootprints } from './forests';

const SEEDS = [1, 7, 2024, 31337, 0xdeadbeef];

/** A box in world distances: what an object of a chunk occupies, with what it is. */
interface Box {
  what: string;
  /** Which house of its chunk it is part of, if it is. */
  house: string;
  x0: number;
  x1: number;
  lateral0: number;
  lateral1: number;
}

/** Every house, vending machine and tree of a chunk, as world-distance boxes. */
function boxes(chunk: ChunkDescription): Box[] {
  const out: Footprint[] = [];
  houseFootprints(chunk, out);
  vendingFootprints(chunk, out);
  // A station's own trees, on the yard behind it, are held to that yard in forecourt.test.ts.
  const trees: Footprint[] = [];
  treeFootprints(chunk, trees);
  out.push(...trees.filter((f) => f.source !== 'middle.stationTrees'));
  // A house's own come after it: its porch, then its washing.
  let house = 0;
  const owner = (kind: string): string => (kind.startsWith('house-') ? `${chunk.index}:${++house}` : kind === 'porch' || kind === 'washing' ? `${chunk.index}:${house}` : '');
  return out.map((f) => ({ what: f.kind, house: owner(f.kind), x0: chunk.start + f.x0, x1: chunk.start + f.x1, lateral0: f.lateral0, lateral1: f.lateral1 }));
}

/** Chunk indices covering a world interval. */
function chunksOver(from: number, to: number): number[] {
  const out: number[] = [];
  for (let k = Math.floor(from / CHUNK_LENGTH); chunkStart(k) < to; k++) out.push(k);
  return out;
}

/** The village stretches' cores and transitions of the first segments of a seed. */
function stretchesOf(seed: number, biome: Biome, segments = 6): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  for (let k = 0; k < segments; k++) for (const s of segmentStretches(seed, k)) if (s.biome === biome) out.push(s);
  return out;
}

const overlaps = (a: Box, b: Box): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.lateral0 < b.lateral1 && b.lateral0 < a.lateral1;

/** Whether a house is a farmstead's, whole on its land out in the fields (world/farmland.test.ts). */
const onFarm = ({ middle }: ChunkDescription, h: House): boolean =>
  middle.parcels.some((p) => p.farm && h.x - h.halfX >= p.x0 && h.x + h.halfX <= p.x1 && h.lateral - h.halfLateral >= p.lateral0 && h.lateral + h.halfLateral <= p.lateral1);

describe('villages', () => {
  it('are deterministic: the same chunk whatever was generated before, and the same objects in any window', () => {
    for (const seed of SEEDS) {
      const village = stretchesOf(seed, 'village')[1] as { start: number; end: number };
      const k = Math.floor(village.start / CHUNK_LENGTH) + 2;
      const a = generateChunk(seed, k);
      generateChunk(seed, k + 40);
      generateChunk(seed + 1, k);
      expect(generateChunk(seed, k)).toEqual(a);
      expect(a.middle.houses.length).toBeGreaterThan(0);
      // A window cut anywhere holds exactly the objects of the chunks it spans, shifted.
      const from = chunkStart(k) - 137.5;
      const to = chunkStart(k + 1) + 61.25;
      const whole = generateVillage(seed, from, to);
      const parts = [generateVillage(seed, from, chunkStart(k)), generateVillage(seed, chunkStart(k), chunkStart(k + 1)), generateVillage(seed, chunkStart(k + 1), to)];
      const starts = [from, chunkStart(k), chunkStart(k + 1)];
      const shift = <T extends { x: number }>(list: T[], s: number): T[] => list.map((o) => ({ ...o, x: o.x + s - from }));
      const near = (got: { x: number }[], want: { x: number }[]) => {
        expect(got.length).toBe(want.length);
        got.forEach((o, i) => {
          expect(o.x).toBeCloseTo(want[i]?.x ?? Number.NaN, 6);
          expect({ ...o, x: 0 }).toEqual({ ...want[i], x: 0 });
        });
      };
      const sort = <T extends { x: number; lateral: number }>(l: T[]) => [...l].sort((p, q) => p.x - q.x || p.lateral - q.lateral);
      near(sort(parts.flatMap((p, i) => shift(p.houses, starts[i] ?? 0))), sort(whole.houses));
      near(sort(parts.flatMap((p, i) => shift(p.vendingMachines, starts[i] ?? 0))), sort(whole.vendingMachines));
      near(sort(parts.flatMap((p, i) => shift(p.trees, starts[i] ?? 0))), sort(whole.trees));
    }
  });

  it('stand only where the village weight is above 0, inside the hamlet parcels, but for the farmsteads in the fields', () => {
    let houses = 0;
    let machines = 0;
    for (const seed of SEEDS) {
      for (let k = -5; k < 80; k++) {
        const chunk = generateChunk(seed, k);
        const hamlets = chunk.middle.parcels.filter((p) => p.kind === 'hamlet');
        const inHamlet = (x0: number, x1: number, lateral0: number, lateral1: number): boolean =>
          hamlets.some((p) => x0 >= p.x0 - 1e-9 && x1 <= p.x1 + 1e-9 && lateral0 >= p.lateral0 - 1e-9 && lateral1 <= p.lateral1 + 1e-9);
        for (const h of chunk.middle.houses) {
          const x = chunk.start + h.x;
          if (onFarm(chunk, h)) continue;
          expect(biomeWeights(seed, x).village, `house at ${x}, seed ${seed}`).toBeGreaterThan(0);
          // Its whole box, eaves and all, on its lot.
          expect(inHamlet(h.x - h.halfX, h.x + h.halfX, h.lateral - h.halfLateral, h.lateral + h.halfLateral), `house at ${x}, seed ${seed}`).toBe(true);
          houses++;
        }
        for (const m of chunk.middle.vendingMachines) {
          expect(biomeWeights(seed, chunk.start + m.x).village).toBeGreaterThan(0);
          const { halfX, halfLateral } = vendingExtent(m.rotation);
          expect(inHamlet(m.x - halfX, m.x + halfX, m.lateral - halfLateral, m.lateral + halfLateral), `machine at ${chunk.start + m.x}, seed ${seed}`).toBe(true);
          machines++;
        }
      }
    }
    expect(houses).toBeGreaterThan(500);
    expect(machines).toBeGreaterThan(50);
  });

  it('grow denser with the village weight: none at 0, the most in a village core, and no step at chunk edges', () => {
    // Houses per 100 m of line, binned by the village weight there.
    // Bins: exactly 0, then (0, 0.25), [0.25, 0.5), [0.5, 0.75), [0.75, 1), exactly 1.
    const BINS = 6;
    const count = new Array<number>(BINS).fill(0);
    const metres = new Array<number>(BINS).fill(0);
    // Houses within 25 m either side of a chunk edge, in village cores.
    const edge = { before: 0, after: 0 };
    const weights = emptyWeights();
    for (const seed of SEEDS) {
      for (let k = 0; k < 400; k++) {
        const chunk = generateChunk(seed, k);
        // Line length by the weight along it, and houses by the weight where each stands.
        const bin = (w: number): number => (w === 0 ? 0 : w === 1 ? 5 : 1 + Math.floor(w * 4));
        for (let s = 2.5; s < CHUNK_LENGTH; s += 5) {
          const b = bin(biomeWeights(seed, chunk.start + s, weights).village);
          metres[b] = (metres[b] ?? 0) + 5;
        }
        for (const h of chunk.middle.houses) {
          if (onFarm(chunk, h)) continue;
          const b = bin(biomeWeights(seed, chunk.start + h.x, weights).village);
          count[b] = (count[b] ?? 0) + 1;
        }
        if (biomeWeights(seed, chunk.start).village === 1 && biomeWeights(seed, chunk.start - 50).village === 1) {
          edge.after += chunk.middle.houses.filter((h) => h.x < 25 && !onFarm(chunk, h)).length;
          const last = generateChunk(seed, k - 1);
          edge.before += last.middle.houses.filter((h) => h.x >= CHUNK_LENGTH - 25 && !onFarm(last, h)).length;
        }
      }
    }
    const density = count.map((c, i) => (c / (metres[i] || 1)) * 100);
    expect(density[0]).toBe(0);
    for (let i = 2; i < density.length; i++) expect(density[i], `bin ${i}: ${density}`).toBeGreaterThan((density[i - 1] ?? 0) * 0.9);
    expect(density.at(-1)).toBeGreaterThan(2 * (density[1] ?? 0));
    expect(density.at(-1)).toBeGreaterThan(5);
    // Chunk edges cut the line anywhere: as many houses just before an edge as just after it.
    expect(edge.before + edge.after).toBeGreaterThan(200);
    expect(Math.abs(edge.before - edge.after)).toBeLessThan(0.2 * (edge.before + edge.after));
  });

  it('never overlap: no house, porch, washing, vending machine or tree reaches into another house, porch, washing or machine', () => {
    const problems: string[] = [];
    for (const seed of SEEDS) {
      for (const village of stretchesOf(seed, 'village', 4)) {
        const all = chunksOver(village.start - 200, village.end + 200).flatMap((k) => boxes(generateChunk(seed, k)));
        const solid = all.filter((b) => !b.what.startsWith('tree')).sort((a, b) => a.x0 - b.x0);
        expect(solid.length).toBeGreaterThan(10);
        // Sweep along the line: each box against the solid boxes overlapping it along the line
        // (no box is longer than 40 m). Collected, not asserted pair by pair.
        let first = 0;
        for (const a of [...all].sort((p, q) => p.x0 - q.x0)) {
          while (first < solid.length && (solid[first]?.x0 ?? 0) < a.x0 - 40) first++;
          for (let i = first; i < solid.length; i++) {
            const other = solid[i] as Box;
            if (other.x0 >= a.x1) break;
            // A porch joins its own house's front, under its eaves.
            const joined = a.house !== '' && a.house === other.house && (a.what === 'porch' || other.what === 'porch') && a.what !== 'washing' && other.what !== 'washing';
            if (a !== other && !joined && overlaps(a, other)) problems.push(`${a.what} at ${a.x0} and ${other.what} at ${other.x0}, seed ${seed}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('keep off station platforms and forecourts, crossing roads, tunnels and bridges', () => {
    let checked = 0;
    let behindStations = 0;
    let besideLanes = 0;
    for (const seed of SEEDS) {
      for (const kind of ['station', 'crossing', 'tunnel', 'bridge'] as const) {
        let feature: LineFeature | null = nextFeature(seed, kind, -2000);
        for (let n = 0; n < 6 && feature; n++, feature = nextFeature(seed, kind, feature.end)) {
          const f = feature;
          for (const k of chunksOver(f.start - 120, f.end + 120)) {
            for (const b of boxes(generateChunk(seed, k))) {
              // A crossing's road runs on as a lane that a hamlet's houses line: nothing stands
              // on the road, nor nearer the line than its machines beside the apron.
              if (f.kind === 'crossing') {
                if (b.x1 <= f.roadStart || b.x0 >= f.roadEnd) {
                  if (b.x1 > f.start && b.x0 < f.end) {
                    expect(b.lateral0, `${b.what} at ${b.x0} by the crossing at ${f.start}, seed ${seed}`).toBeGreaterThanOrEqual(NEAR_GROUND_OUTER);
                    besideLanes++;
                  }
                  continue;
                }
              }
              const where = `${b.what} at ${b.x0} by the ${kind} at ${f.start}, seed ${seed}`;
              const keep = f.kind === 'crossing' ? 0 : VILLAGE_FEATURE_CLEARANCE_M;
              if (b.x1 <= f.start - keep || b.x0 >= f.end + keep) continue;
              // Beside a station's extent, only behind its forecourt; nothing beside any other feature.
              expect(kind, where).toBe('station');
              expect(b.lateral0, where).toBeGreaterThanOrEqual(STATION_YARD_LATERAL_M);
              behindStations++;
            }
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
    // The village goes on behind its station.
    expect(behindStations).toBeGreaterThan(20);
    // And beside the crossings' roads.
    expect(besideLanes).toBeGreaterThan(20);
  });

  it('keeps every house, vending machine and tree out of the structure gauge, over many seeds', () => {
    let checked = 0;
    for (const seed of SEEDS) {
      for (const biome of ['village', 'forest'] as const) {
        for (const s of stretchesOf(seed, biome, 8)) {
          for (const k of chunksOver(s.start - 150, s.end + 150)) {
            const chunk = generateChunk(seed, k);
            const out: Footprint[] = [];
            houseFootprints(chunk, out);
            vendingFootprints(chunk, out);
            treeFootprints(chunk, out);
            for (const f of out) {
              expect(f.x1 >= f.x0 && f.lateral1 >= f.lateral0 && f.top >= f.bottom).toBe(true);
              expect(gaugeIntrusion(f, chunk.start), `${f.kind} of chunk ${k}, seed ${seed}`).toBeNull();
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(20_000);
  });

  describe('stay well within the pools, for the vending machines and per tree kind (the houses’: render/houseMesh.test.ts)', () => {
    // The pools are sized from measured maxima, not hard bounds (world/villages.ts,
    // world/forests.ts): a sample of chunks must stay within 80% of each, so a change to the
    // shares or the odds that would come near a pool fails here first.
    const pools: Record<string, number> = {};
    pools['vending-'] = MAX_VILLAGE_VENDING;
    for (const t of TREE_KINDS) pools[`tree-${t}`] = MAX_TREES_PER_KIND;

    // 40 seeds in four parts, each well inside CI's time for one test on its slowest machine.
    it.each([1, 2, 3, 4])('over 10 seeds × 300 chunks, part %i of 4', (part) => {
      const most: Record<string, number> = {};
      const count = (prefix: string, kinds: readonly string[]): void => {
        const here = new Map<string, number>();
        for (const k of kinds) here.set(k, (here.get(k) ?? 0) + 1);
        for (const [k, n] of here) most[prefix + k] = Math.max(most[prefix + k] ?? 0, n);
      };
      for (let seed = part - 1; seed < 40; seed += 4) {
        for (let k = -20; k < 280; k++) {
          const { vendingMachines, trees } = generateChunk(seed * 7919 + 3, k).middle;
          count('vending-', vendingMachines.map(() => ''));
          count('tree-', trees.map((t) => t.kind));
        }
      }
      // Every kind turns up, and no pool is more than about three times what its kind needs.
      expect(Object.keys(most).sort()).toEqual(Object.keys(pools).sort());
      for (const [kind, pool] of Object.entries(pools)) {
        const needed = most[kind] ?? 0;
        expect(needed, kind).toBeLessThanOrEqual(0.8 * pool);
        expect(needed, kind).toBeGreaterThan(0.3 * pool);
      }
    });
  });

  it('give each house a seeded quarter-turn orientation, size and type, and its box from them', () => {
    const turns = new Set<number>();
    const types = new Set<string>();
    for (const seed of SEEDS) {
      for (const village of stretchesOf(seed, 'village', 3)) {
        const core = stretchCore({ biome: 'village', ...village });
        for (const k of chunksOver(core.start, core.end)) {
          for (const h of generateChunk(seed, k).middle.houses) {
            types.add(h.type);
            const quarter = Math.round(h.rotation / (Math.PI / 2));
            turns.add(quarter);
            expect(Math.abs(h.rotation - quarter * (Math.PI / 2))).toBeLessThanOrEqual((HOUSE_ROTATION_JITTER_DEG * Math.PI) / 180 + 1e-12);
            const shape = HOUSE_SHAPES[h.type];
            // The box holds the walls and eaves, however it is turned.
            const least = (Math.min(shape.width, shape.depth) / 2 + shape.overhang) * h.scale;
            expect(h.halfX).toBeGreaterThanOrEqual(least - 1e-9);
            expect(h.halfLateral).toBeGreaterThanOrEqual(least - 1e-9);
            expect(h.height).toBeGreaterThan(shape.wallHeight);
          }
        }
      }
    }
    // Turned to a lane on any side (world/hamlets.test.ts: each to its own).
    expect([...turns].sort((a, b) => a - b)).toEqual([-1, 0, 1, 2]);
    expect([...types].sort()).toEqual([...HOUSE_TYPES].sort());
  });

  it('put two or three machines of different kinds side by side, never one twice in a row, and every kind at one end or another', () => {
    const firsts = new Set<string>();
    let rows = 0;
    for (const seed of SEEDS) {
      for (let k = 0; k < 200; k++) {
        const all = generateChunk(seed, k).middle.vendingMachines;
        all.forEach((m, i) => {
          const next = all.find((o) => o !== m && o.rotation === m.rotation && Math.hypot(o.x - m.x, o.lateral - m.lateral) < 1.01);
          if (!next) return;
          rows++;
          expect(next.kind, `${seed}: ${k}, ${i}`).not.toBe(m.kind);
          firsts.add(m.kind);
        });
      }
    }
    expect(rows).toBeGreaterThan(30);
    expect([...firsts].sort()).toEqual([...VILLAGE_VENDING_KINDS].sort());
  });

  it('put vending machines on the hamlets’ lots, by crossings among them, at right angles to the line or square to it; fictional and unlit data (which road each faces: world/props.test.ts)', () => {
    let byCrossings = 0;
    let total = 0;
    for (const seed of SEEDS) {
      for (let k = 0; k < 200; k++) {
        const chunk = generateChunk(seed, k);
        const features = featuresIn(seed, chunk.start - 20, chunk.start + chunk.length + 20);
        for (const m of chunk.middle.vendingMachines) {
          total++;
          expect([-Math.PI / 2, 0, Math.PI / 2, Math.PI]).toContain(m.rotation);
          expect(Object.keys(m).sort()).toEqual(['kind', 'lateral', 'rotation', 'x']);
          const { halfX } = vendingExtent(m.rotation);
          const x = chunk.start + m.x;
          if (features.some((f) => f.kind === 'crossing' && x + halfX > f.start - 5 && x - halfX < f.end + 5)) byCrossings++;
        }
      }
    }
    expect(total).toBeGreaterThan(50);
    expect(byCrossings).toBeGreaterThan(3);
    expect(VILLAGE_VENDING_HEIGHT_M).toBeLessThan(2);
  });
});
