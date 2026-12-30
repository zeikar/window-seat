import { describe, expect, it } from 'vitest';
import {
  BIOME_SAMPLE_STEP,
  CHUNK_LENGTH,
  FAR_CHUNK_SPAN,
  FEATURE_CLEARANCE_M,
  FENCE_POST_RADIUS,
  MIDDLE_BAND_MAX,
  MIDDLE_BAND_MIN,
  MOUNTAIN_RIDGE_RAISE,
  POLE_DENSITY_MIN,
  POLE_RADIUS,
  POLE_SPACING,
  POLE_SPACING_JITTER,
  RIDGE_LAYERS,
  WIRE_ATTACH_HEIGHTS,
} from '../config';
import { hash01 } from '../sim/random';
import { biomeWeights, segmentStretches, stretchCore, type BiomeStretch } from './biomes';
import { landReachOver, ridgeScale } from './coast';
import {
  type ChunkDescription,
  chunkStart,
  type GroundStrip,
  generateChunk,
  generateChunkRidges,
  MAX_CHUNK_INDEX,
  POLE_NUDGE_MAX,
  poleJitter,
  polePosition,
  ridgeHeight,
  standingPolePosition,
} from './generate';
import { cutByLand, PARCEL_KINDS, parcelRow, type LandBox } from './landuse';
import { featuresIn, toChunkFeature } from './line';
import { cameraRelative, chunkOffset } from './track';
import { clearOfFeatures } from './villages';
import { keptPoles, keptWireSpans } from './wires';

const SEEDS = [1, 2024, 0xdeadbeef];
/** Chunk index whose start is 1e9 m down the line. */
const FAR_INDEX = 1e9 / CHUNK_LENGTH;
/** Runs of consecutive chunks to check: the start, far down the line, and behind the start. */
const RUNS = [
  { from: 0, count: 40 },
  { from: FAR_INDEX - 5, count: 10 },
  { from: -3, count: 6 },
];

function* chunkPairs(seed: number): Generator<[ChunkDescription, ChunkDescription]> {
  for (const { from, count } of RUNS) {
    let previous = generateChunk(seed, from);
    for (let i = from + 1; i < from + count; i++) {
      const next = generateChunk(seed, i);
      yield [previous, next];
      previous = next;
    }
  }
}

/** The first coast stretch of a seed. */
function firstCoast(seed: number): BiomeStretch {
  for (let k = 0; ; k++) for (const s of segmentStretches(seed, k)) if (s.biome === 'coast') return s;
}

function* chunks(seed: number): Generator<ChunkDescription> {
  for (const { from, count } of RUNS) for (let i = from; i < from + count; i++) yield generateChunk(seed, i);
}

const TOL = 1e-6;

describe('generateChunk', () => {
  it('produces plain JSON-able data', () => {
    const chunk = generateChunk(7, 3);
    expect(JSON.parse(JSON.stringify(chunk))).toEqual(chunk);
    expect(chunk.start).toBe(3 * CHUNK_LENGTH);
    expect(chunk.length).toBe(CHUNK_LENGTH);
    expect(chunk.near.poles.length).toBeGreaterThan(0);
    expect(chunk.near.wireSpans.length).toBe(chunk.near.poles.length * WIRE_ATTACH_HEIGHTS.length);
    expect(chunk.middle.groundStrips.some((s) => s.cover === 'paddy')).toBe(true);
    expect(chunk.far.ridges.length).toBe(RIDGE_LAYERS.length);
    expect(chunk.biomes).toHaveLength(CHUNK_LENGTH / BIOME_SAMPLE_STEP + 1);
    // A chunk with features holds them as plain data too.
    const withFeatures = generateChunk(7, 2);
    expect(withFeatures.features.length).toBeGreaterThan(0);
    expect(JSON.parse(JSON.stringify(withFeatures))).toEqual(withFeatures);
  });

  it('holds every feature overlapping it, chunk-local and unclipped, with its global id', () => {
    for (const seed of SEEDS) {
      for (let index = -20; index < 60; index++) {
        const chunk = generateChunk(seed, index);
        const expected = featuresIn(seed, chunk.start, chunk.start + chunk.length).map((f) => toChunkFeature(f, chunk.start));
        expect(chunk.features).toEqual(expected);
        for (const f of chunk.features) {
          expect(f.x1).toBeGreaterThan(0);
          expect(f.x0).toBeLessThan(chunk.length);
        }
      }
    }
  });

  it('samples the biome weights along the chunk, both ends included', () => {
    for (const seed of SEEDS) {
      for (const index of [-3, 0, 4, 11, FAR_INDEX]) {
        const chunk = generateChunk(seed, index);
        chunk.biomes.forEach((sample, i) => {
          expect(sample.x).toBe(i * BIOME_SAMPLE_STEP);
          expect(sample.weights).toEqual(biomeWeights(seed, chunk.start + sample.x));
        });
      }
    }
  });

  it('gives deep-equal descriptions for the same (seed, index) regardless of generation order', () => {
    const indices = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, FAR_INDEX, -1];
    const forward = new Map(indices.map((i) => [i, generateChunk(11, i)]));
    // Interleave other seeds and a shuffled order before generating again.
    generateChunk(12, 4);
    const shuffled = [...indices].sort((a, b) => hash01(99, a) - hash01(99, b));
    for (const i of shuffled) {
      generateChunk(13, i);
      expect(generateChunk(11, i)).toEqual(forward.get(i));
    }
  });

  it('gives a different line for a different seed', () => {
    for (const index of [0, 1, FAR_INDEX]) {
      const a = generateChunk(1, index);
      const b = generateChunk(2, index);
      expect(a).not.toEqual(b);
      expect(a.near.poles.map((p) => p.x)).not.toEqual(b.near.poles.map((p) => p.x));
      expect(a.far.ridges[0]?.heights).not.toEqual(b.far.ridges[0]?.heights);
    }
  });

  it('rejects non-integer chunk indices', () => {
    expect(() => generateChunk(1, 0.5)).toThrow(RangeError);
    expect(() => generateChunk(1, Number.NaN)).toThrow(RangeError);
  });

  it('accepts indices up to ±MAX_CHUNK_INDEX and rejects anything beyond', () => {
    for (const index of [MAX_CHUNK_INDEX, -MAX_CHUNK_INDEX]) {
      const chunk = generateChunk(1, index);
      expect(chunk.start).toBe(index * CHUNK_LENGTH);
      expect(chunk.length).toBe(CHUNK_LENGTH);
      expect(chunk.near.poles.length).toBeGreaterThan(0);
    }
    for (const index of [MAX_CHUNK_INDEX + 1, -MAX_CHUNK_INDEX - 1, 1.1e14, Number.MAX_SAFE_INTEGER, Infinity]) {
      expect(() => generateChunk(1, index)).toThrow(RangeError);
    }
  });

  it('rejects seeds that are not uint32 integers instead of coercing them', () => {
    for (const seed of [Number.NaN, 0.5, -1, 2 ** 32, 2 ** 32 + 1, Infinity]) {
      expect(() => generateChunk(seed, 0)).toThrow(RangeError);
    }
    expect(generateChunk(0, 0).seed).toBe(0);
    expect(generateChunk(0xffffffff, 0).seed).toBe(0xffffffff);
  });
});

describe('generateChunkRidges', () => {
  it("equals generateChunk's far ridges, with the chunk's start", () => {
    for (const seed of SEEDS) {
      for (const index of [-3, 0, 1, 17, FAR_INDEX]) {
        const chunk = generateChunk(seed, index);
        expect(generateChunkRidges(seed, index)).toEqual({ start: chunk.start, ridges: chunk.far.ridges });
      }
    }
  });

  it('checks its arguments as generateChunk does', () => {
    expect(() => generateChunkRidges(1, 0.5)).toThrow(RangeError);
    expect(() => generateChunkRidges(1, MAX_CHUNK_INDEX + 1)).toThrow(RangeError);
    expect(() => generateChunkRidges(-1, 0)).toThrow(RangeError);
  });
});

/** Two boxes share some area. */
const overlap = (a: LandBox, b: LandBox): boolean =>
  Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > TOL && Math.min(a.lateral1, b.lateral1) - Math.max(a.lateral0, b.lateral0) > TOL;

/** 200 seeds, spread over the uint32 range. */
const MANY_SEEDS = Array.from({ length: 200 }, (_, i) => (Math.imul(i + 1, 0x9e3779b1) >>> 0) % 0xffffffff);

describe('ground strips', () => {
  it('lay one strip per parcel, clipped to the chunk, of its kind, with its whole extent along the line, or a lot\u2019s yard and garden or a farm\u2019s yard (200 seeds)', () => {
    let parcels = 0;
    const kinds = new Set<string>();
    const covers = new Set<string>();
    const open = new Set<string>();
    for (const seed of MANY_SEEDS) {
      for (const index of [-2, 3, 11, 24]) {
        const chunk = generateChunk(seed, index);
        const strips = chunk.middle.groundStrips;
        for (const p of chunk.middle.parcels) {
          const mine = strips.filter((s) => s.parcel === p.id);
          if (p.x1 <= 0 || p.x0 >= chunk.length) {
            expect(mine).toEqual([]);
            continue;
          }
          parcels++;
          kinds.add(p.kind);
          // A hamlet's lot is its yard and its garden, each its own strip where it lies in the chunk.
          // A farm's land is its yard, and rough grass round it. Its shrine grove is swept along its path and round its hall, and grass everywhere else.
          // A shrine's grove out in the fields is a swept path in rough grass before a wood's floor.
          const laid: { cover: string; box: LandBox }[] = p.shrine
            ? [
                ...p.shrine.swept.map((box) => ({ cover: 'yard', box })),
                ...cutByLand(p.shrine.swept, p.x0, p.x1, p.lateral0, p.lateral1).map((box) => ({ cover: p.kind, box })),
              ]
            : p.lot
              ? [...(p.lot.yard ? [{ cover: 'yard', box: p.lot.yard }] : []), { cover: 'garden', box: p.lot.garden }]
              : p.farm
                ? [{ cover: 'yard', box: p.farm.yard }, ...cutByLand([p.farm.yard], p.x0, p.x1, p.lateral0, p.lateral1).map((box) => ({ cover: p.kind, box }))]
              : p.sacred
                ? [
                    ...p.sacred.path.map((box) => ({ cover: 'yard', box })),
                    ...cutByLand(p.sacred.path, p.x0, p.x1, p.lateral0, p.sacred.apron.lateral1).map((box) => ({ cover: 'farm', box })),
                    { cover: 'grove', box: { ...p, lateral0: p.sacred.apron.lateral1 } },
                  ]
              : [{ cover: p.kind, box: p }];
          const here = laid.filter(({ box }) => box.x1 > 0 && box.x0 < chunk.length);
          expect(mine.map((s) => s.cover), `seed ${seed} chunk ${index} parcel ${p.id}`).toEqual(here.map((l) => l.cover));
          here.forEach(({ cover, box }, i) => {
            const s = mine[i] as GroundStrip;
            covers.add(cover);
            expect(s.row).toBe(parcelRow(p));
            expect([s.x0, s.x1, s.lateral0, s.lateral1]).toEqual([Math.max(box.x0, 0), Math.min(box.x1, chunk.length), box.lateral0, box.lateral1]);
            expect([s.parcelX0, s.parcelX1]).toEqual([box.x0, box.x1]);
            expect(s.shade).toBeGreaterThanOrEqual(0);
            expect(s.shade).toBeLessThan(1);
          });
        }
        // Every other strip is the open ground between them, within the band.
        for (const s of strips) {
          if (s.parcel !== null) {
            expect(chunk.middle.parcels.some((p) => p.id === s.parcel)).toBe(true);
            continue;
          }
          // Verge on the land, shore beyond the coast's land reach.
          const reach = landReachOver(seed, chunk.start + s.x0, chunk.start + s.x1);
          expect(['verge', 'shore']).toContain(s.cover);
          open.add(s.cover);
          if (s.cover === 'verge') expect(s.lateral1).toBeLessThanOrEqual(reach);
          else expect(s.lateral0).toBeGreaterThanOrEqual(reach);
          expect([s.parcelX0, s.parcelX1]).toEqual([s.x0, s.x1]);
          expect(s.lateral0).toBeGreaterThanOrEqual(MIDDLE_BAND_MIN);
          expect(s.lateral1).toBeLessThanOrEqual(MIDDLE_BAND_MAX);
          expect(s.x0).toBeGreaterThanOrEqual(0);
          expect(s.x1).toBeLessThanOrEqual(chunk.length);
          expect(Math.min(s.x1 - s.x0, s.lateral1 - s.lateral0)).toBeGreaterThan(0);
        }
      }
    }
    expect(parcels).toBeGreaterThan(5000);
    expect([...kinds].sort()).toEqual([...PARCEL_KINDS].sort());
    expect([...covers].sort()).toEqual([...PARCEL_KINDS, 'yard', 'garden'].sort());
    expect(open.has('verge') && open.has('shore')).toBe(true);
  });

  it('overlap no other strip, road, farm track, ditch or river valley, and keep the parcels out of the exclusions (200 seeds)', () => {
    const problems: string[] = [];
    let checked = 0;
    for (const seed of MANY_SEEDS) {
      for (const index of [-2, 3, 11, 24, 37]) {
        const chunk = generateChunk(seed, index);
        const { groundStrips: strips, roads, ditches, rivers } = chunk.middle;
        const features = featuresIn(seed, chunk.start - 600, chunk.start + chunk.length + 600).filter((f) => f.kind !== 'crossing');
        for (let i = 0; i < strips.length; i++) {
          const s = strips[i] as GroundStrip;
          const where = `seed ${seed} chunk ${index} ${s.cover} ${s.x0}–${s.x1}, ${s.lateral0}–${s.lateral1}`;
          checked++;
          for (let j = i + 1; j < strips.length; j++) if (overlap(s, strips[j] as GroundStrip)) problems.push(`${where}: overlaps a strip`);
          for (const r of [...roads, ...ditches]) if (overlap(s, r)) problems.push(`${where}: overlaps ${r.kind} ${r.id}`);
          for (const v of rivers) if (Math.min(s.x1, v.x1) - Math.max(s.x0, v.x0) > TOL) problems.push(`${where}: in a river valley`);
          if (s.parcel !== null && !clearOfFeatures(features, chunk.start + s.x0, chunk.start + s.x1, s.lateral0, s.lateral1)) {
            problems.push(`${where}: in a feature's exclusion`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(10_000);
  });
});

describe('continuity across chunk boundaries', () => {
  it('joins ridge silhouettes exactly', () => {
    for (const seed of SEEDS) {
      for (const [a, b] of chunkPairs(seed)) {
        for (const [layer, ridge] of a.far.ridges.entries()) {
          const nextRidge = b.far.ridges[layer];
          expect(ridge.heights.length).toBe(CHUNK_LENGTH / ridge.step + 1);
          expect(ridge.heights.at(-1)).toBe(nextRidge?.heights[0]);
          expect(ridge.heights[0]).toBe(ridgeHeight(seed, layer, a.start));
        }
      }
    }
  });

  it('joins ridge slopes exactly too, each the central difference of its neighbours’ heights (#70)', () => {
    for (const seed of SEEDS) {
      for (const [a, b] of chunkPairs(seed)) {
        for (const [layer, ridge] of a.far.ridges.entries()) {
          expect(ridge.slopes.length).toBe(ridge.heights.length);
          expect(ridge.slopes.at(-1)).toBe(b.far.ridges[layer]?.slopes[0]);
          for (const [i, slope] of ridge.slopes.entries()) {
            const x = a.start + i * ridge.step;
            const rise = ridgeHeight(seed, layer, x + ridge.step) - ridgeHeight(seed, layer, x - ridge.step);
            expect(slope).toBe(rise / (2 * ridge.step));
          }
        }
      }
    }
  });

  it('keeps ridge heights continuous between samples, within their range (lowered by the coast, raised round tunnels)', () => {
    // Seed 7's first tunnel, with its mountain stretch, lies within the first 2 km.
    for (const seed of [5, 7]) {
      for (const [layer, spec] of RIDGE_LAYERS.entries()) {
        let previous = ridgeHeight(seed, layer, 0);
        for (let d = 0.5; d < 2000; d += 0.5) {
          const h = ridgeHeight(seed, layer, d);
          const scale = ridgeScale(seed, d, layer);
          expect(h).toBeGreaterThanOrEqual(spec.minHeight * scale);
          expect(h).toBeLessThanOrEqual(spec.maxHeight * scale * (1 + (MOUNTAIN_RIDGE_RAISE[layer] ?? 0)));
          expect(Math.abs(h - previous)).toBeLessThan(0.5);
          previous = h;
        }
      }
    }
  });

  it('swells the nearest ridge from a tree line to a wooded slope and back along the line, never one long wall (#128)', () => {
    const { step } = RIDGE_LAYERS[0]!;
    for (const seed of SEEDS) {
      // Its mean height over each 200 m, about what the window shows of it, off the coasts.
      const means: number[] = [];
      for (let from = 0; from < 20_000; from += 200) {
        if (ridgeScale(seed, from, 0) < 1 || ridgeScale(seed, from + 200, 0) < 1) continue;
        let sum = 0;
        for (let d = 0; d < 200; d += step) sum += ridgeHeight(seed, 0, from + d);
        means.push(sum / (200 / step));
      }
      const low = means.filter((m) => m < 9).length / means.length;
      const tall = means.filter((m) => m > 13).length / means.length;
      expect(low, `seed ${seed}`).toBeGreaterThan(0.1);
      expect(tall, `seed ${seed}`).toBeGreaterThan(0.1);
    }
  });

  it('sinks the ridges continuously towards the coast, by ridgeScale, joined across every chunk edge', () => {
    for (const seed of SEEDS) {
      const coast = firstCoast(seed);
      const core = stretchCore(coast);
      for (const [layer, spec] of RIDGE_LAYERS.entries()) {
        // Through the whole blend in and out: no jump between samples a metre apart.
        let previous = ridgeHeight(seed, layer, coast.start - 300);
        for (let d = coast.start - 300; d < coast.end + 300; d += 1) {
          const h = ridgeHeight(seed, layer, d);
          expect(h).toBeLessThanOrEqual(spec.maxHeight * ridgeScale(seed, d, layer) + 1e-9);
          expect(Math.abs(h - previous)).toBeLessThan(2);
          previous = h;
        }
        // Gone in the coast's core: the sea runs out to the horizon there.
        expect(ridgeHeight(seed, layer, (core.start + core.end) / 2)).toBe(0);
      }
      // Chunk by chunk across the coast, each chunk's ridges end where the next one's start.
      let a = generateChunk(seed, Math.floor((coast.start - 300) / CHUNK_LENGTH));
      while (a.start < coast.end + 300) {
        const b = generateChunk(seed, a.index + 1);
        for (const [layer, ridge] of a.far.ridges.entries()) {
          expect(ridge.heights.at(-1)).toBe(b.far.ridges[layer]?.heights[0]);
          ridge.heights.forEach((h, i) => expect(h).toBe(ridgeHeight(seed, layer, a.start + i * ridge.step)));
        }
        a = b;
      }
    }
  });

  it('joins far chunks of ridges exactly where the coast sinks them', () => {
    for (const seed of SEEDS) {
      const coast = firstCoast(seed);
      const span = CHUNK_LENGTH * FAR_CHUNK_SPAN;
      // Every far-chunk boundary within reach of the coast's blend.
      for (let f = Math.floor((coast.start - 300) / span); f * span < coast.end + 300; f++) {
        const lastOfThis = generateChunkRidges(seed, (f + 1) * FAR_CHUNK_SPAN - 1);
        const firstOfNext = generateChunkRidges(seed, (f + 1) * FAR_CHUNK_SPAN);
        for (const [layer, ridge] of lastOfThis.ridges.entries()) {
          expect(ridge.heights.at(-1), `seed ${seed}, far chunk ${f}, layer ${layer}`).toBe(firstOfNext.ridges[layer]?.heights[0]);
        }
      }
    }
  });

  it("ends each chunk's last wire span at the next chunk's first pole", () => {
    let joined = 0;
    for (const seed of SEEDS) {
      for (const [a, b] of chunkPairs(seed)) {
        const lastPole = a.near.poles.at(-1);
        const firstNext = b.near.poles[0];
        // A station, tunnel or bridge across the boundary leaves a chunk without poles there.
        if (!lastPole || !firstNext || firstNext.index !== lastPole.index + 1) continue;
        const lastSpans = a.near.wireSpans.slice(-WIRE_ATTACH_HEIGHTS.length);
        // The run breaks only at a station, tunnel or bridge between them.
        const between = featuresIn(seed, a.start + lastPole.x, b.start + firstNext.x).filter((f) => f.kind !== 'crossing');
        if (between.length > 0) {
          expect(lastSpans.every((s) => s.from.x !== lastPole.x)).toBe(true);
          continue;
        }
        joined++;
        for (const [w, span] of lastSpans.entries()) {
          const target = firstNext.attachments[w];
          expect(span.wire).toBe(w);
          expect(span.from).toEqual(lastPole.attachments[w]);
          expect(target).toBeDefined();
          if (!target) continue;
          expect(Math.abs(a.start + span.to.x - (b.start + target.x))).toBeLessThan(TOL);
          expect(span.to.lateral).toBe(target.lateral);
          expect(span.to.height).toBe(target.height);
          expect(span.to.x).toBeGreaterThanOrEqual(CHUNK_LENGTH);
          expect(span.sag).toBeGreaterThan(0);
        }
      }
    }
    expect(joined).toBeGreaterThan(50);
  });

  it('spaces poles regularly, each in exactly one chunk, with spans linking consecutive poles', () => {
    for (const seed of SEEDS) {
      for (const { from, count } of RUNS) {
        const all = Array.from({ length: count }, (_, i) => generateChunk(seed, from + i)).flatMap((c) =>
          c.near.poles.map((p) => ({ index: p.index, world: c.start + p.x })),
        );
        for (let i = 1; i < all.length; i++) {
          const prev = all[i - 1];
          const cur = all[i];
          if (!prev || !cur) continue;
          expect(Math.abs(cur.world - (standingPolePosition(seed, cur.index) ?? NaN))).toBeLessThan(TOL);
          expect(Math.abs(cur.world - polePosition(seed, cur.index))).toBeLessThanOrEqual(POLE_NUDGE_MAX + TOL);
          if (cur.index !== prev.index + 1) {
            // Poles are missing only where a station, tunnel or bridge stands.
            expect(cur.index).toBeGreaterThan(prev.index);
            const between = featuresIn(seed, prev.world, cur.world).filter((f) => f.kind !== 'crossing');
            expect(between.length).toBeGreaterThan(0);
            continue;
          }
          const gap = cur.world - prev.world;
          expect(gap).toBeGreaterThanOrEqual(POLE_SPACING - 2 * POLE_SPACING_JITTER - POLE_NUDGE_MAX - TOL);
          expect(gap).toBeLessThanOrEqual(POLE_SPACING + 2 * POLE_SPACING_JITTER + POLE_NUDGE_MAX + TOL);
        }
      }
    }
  });

  it('tiles the middle band across chunks without gaps, round the lanes, farm tracks, ditches and river valleys', () => {
    for (const seed of SEEDS) {
      let pair = 0;
      for (const [a, b] of chunkPairs(seed)) {
        // Every third pair is sampled point by point (all of them would be slow): every point of
        // the band is in exactly one strip, or in a river valley (which drops below the ground)
        // or a road, track or ditch (which the strips are cut round) and in no strip.
        const sample = pair++ % 3 === 0;
        const strips = a.middle.groundStrips;
        expect(strips.length).toBeGreaterThan(0);
        const valleys = a.middle.rivers;
        const cuts = [...a.middle.roads, ...a.middle.ditches];
        for (let x = 0.13; sample && x < CHUNK_LENGTH; x += 1.37) {
          for (let l = MIDDLE_BAND_MIN + 0.05; l < MIDDLE_BAND_MAX; l += 1.09) {
            const inStrips = strips.filter((s) => x >= s.x0 && x < s.x1 && l >= s.lateral0 && l < s.lateral1).length;
            const cut = cuts.some((c) => x >= c.x0 && x < c.x1 && l >= c.lateral0 && l < c.lateral1);
            const valley = valleys.some((v) => x >= v.x0 && x < v.x1);
            expect(inStrips, `seed ${seed} chunk ${a.index} at ${x}, ${l}`).toBe(cut || valley ? 0 : 1);
          }
        }
        // A parcel (a lot's yard, its garden, each piece of a farm's land round its yard) cut by the boundary continues as the same strip on the other side.
        for (const last of strips.filter((s) => s.x1 === CHUNK_LENGTH && s.parcel !== null)) {
          const first = b.middle.groundStrips.find((s) => s.parcel === last.parcel && s.cover === last.cover && s.x0 === 0 && s.lateral0 === last.lateral0);
          expect(first, `seed ${seed} chunk ${a.index} ${last.cover} ${last.parcel}`).toBeDefined();
          expect(first?.x0).toBe(0);
          expect(first?.shade).toBe(last.shade);
          expect([first?.lateral0, first?.lateral1]).toEqual([last.lateral0, last.lateral1]);
          expect(first?.parcelX0).toBeCloseTo(last.parcelX0 - CHUNK_LENGTH, 9);
          expect(first?.parcelX1).toBeCloseTo(last.parcelX1 - CHUNK_LENGTH, 9);
        }
      }
    }
  });

  it('joins the embankment profile and fence rails across boundaries', () => {
    for (const seed of SEEDS) {
      for (const [a, b] of chunkPairs(seed)) {
        const end = a.near.embankment.at(-1);
        const start = b.near.embankment[0];
        expect(end?.x).toBe(CHUNK_LENGTH);
        expect(start?.x).toBe(0);
        expect({ ...end, x: 0 }).toEqual(start);

        const lastPost = a.near.fencePosts.at(-1);
        if (lastPost?.next) {
          const nextPost = b.near.fencePosts[0];
          expect(nextPost?.index).toBe(lastPost.index + 1);
          expect(Math.abs(a.start + lastPost.next.x - (b.start + (nextPost?.x ?? NaN)))).toBeLessThan(TOL);
          expect([lastPost.next.height, lastPost.next.lean]).toEqual([nextPost?.height, nextPost?.lean]);
        }
      }
    }
  });
});

describe('the embankment', () => {
  it('keeps every pole and fence post clear of its slope', () => {
    for (const seed of SEEDS) {
      for (const chunk of chunks(seed)) {
        const widestToe = Math.max(...chunk.near.embankment.map((s) => s.toeHalfWidth));
        for (const pole of chunk.near.poles) expect(pole.lateral - POLE_RADIUS).toBeGreaterThan(widestToe);
        for (const post of chunk.near.fencePosts) expect(post.lateral - FENCE_POST_RADIUS).toBeGreaterThan(widestToe);
        for (const strip of chunk.middle.groundStrips) expect(strip.lateral1).toBeGreaterThan(strip.lateral0);
      }
    }
  });
});

describe('Phase 1 content and the line features', () => {
  const DENSITIES = [1, 0.75, 0.5, 0.4, POLE_DENSITY_MIN];
  const SEED_SAMPLE = Array.from({ length: 24 }, (_, i) => 101 + i * 7919);

  it('stands no pole or fence post inside a station, tunnel, bridge or crossing', () => {
    let features = 0;
    for (const seed of SEED_SAMPLE) {
      for (let index = -10; index < 40; index++) {
        const chunk = generateChunk(seed, index);
        const near = featuresIn(seed, chunk.start - 100, chunk.start + chunk.length + 100);
        features += chunk.features.length;
        for (const f of near) {
          for (const pole of chunk.near.poles) {
            const at = chunk.start + pole.x;
            const clear = at + POLE_RADIUS + FEATURE_CLEARANCE_M <= f.start + TOL || at - POLE_RADIUS - FEATURE_CLEARANCE_M >= f.end - TOL;
            expect(clear, `pole ${pole.index} at ${at} in ${f.kind} [${f.start}, ${f.end})`).toBe(true);
          }
          for (const post of chunk.near.fencePosts) {
            const at = chunk.start + post.x;
            const clear = at + FENCE_POST_RADIUS + FEATURE_CLEARANCE_M <= f.start + TOL || at - FENCE_POST_RADIUS - FEATURE_CLEARANCE_M >= f.end - TOL;
            expect(clear, `fence post ${post.index} at ${at} in ${f.kind}`).toBe(true);
            // No rail runs into a feature either.
            if (post.next) expect(chunk.start + post.next.x <= f.start || at >= f.end).toBe(true);
          }
        }
      }
    }
    expect(features).toBeGreaterThan(300);
  });

  it('joins every wire span to two built poles at every pole density, never across a station, tunnel or bridge', () => {
    for (const seed of SEED_SAMPLE.slice(0, 10)) {
      for (const density of DENSITIES) {
        const run = Array.from({ length: 40 }, (_, i) => generateChunk(seed, i - 5));
        const runEnd = (run.at(-1)?.start ?? 0) + CHUNK_LENGTH;
        const built = new Set(run.flatMap((c) => keptPoles(c, density).map((p) => c.start + p.x)));
        let spans = 0;
        for (const chunk of run) {
          const poles = keptPoles(chunk, density);
          for (const span of keptWireSpans(chunk, density)) {
            const from = chunk.start + span.from.x;
            const to = chunk.start + span.to.x;
            expect(poles.some((p) => p.x === span.from.x)).toBe(true);
            expect(to).toBeGreaterThan(from);
            if (to < runEnd) expect(built.has(to), `span ${from} → ${to} at density ${density}`).toBe(true);
            expect(featuresIn(seed, from, to).filter((f) => f.kind !== 'crossing')).toEqual([]);
            spans++;
          }
        }
        expect(spans).toBeGreaterThan(100);
      }
    }
  });
});

describe('embankment structure', () => {
  it('marks the samples in bridges and tunnels from the schedule, and no others', () => {
    const marked = { bridge: 0, tunnel: 0 };
    for (const seed of [9, 31337, 4242]) {
      for (let index = 0; index < 60; index++) {
        const chunk = generateChunk(seed, index);
        for (const sample of chunk.near.embankment) {
          const at = chunk.start + sample.x;
          const holding = featuresIn(seed, at - 1, at + 1).find(
            (f) => (f.kind === 'bridge' || f.kind === 'tunnel') && f.start <= at && at < f.end,
          );
          expect(sample.structure, `seed ${seed} at ${at}`).toBe(holding?.kind ?? null);
          if (sample.structure) marked[sample.structure]++;
        }
      }
    }
    expect(marked.bridge).toBeGreaterThan(0);
    expect(marked.tunnel).toBeGreaterThan(0);
  });
});

describe('camera-relative offsets', () => {
  it('are exact to sub-millimetre around 1e9 m (float64 path)', () => {
    const seed = 2024;
    const chunk = generateChunk(seed, FAR_INDEX);
    expect(chunk.start).toBe(1e9);
    for (const pole of chunk.near.poles) {
      // The train sits a quarter metre past the pole's nominal position; the expected offset
      // is computed from the small jitter alone, without ever forming a large number.
      const nominal = pole.index * POLE_SPACING;
      const train = nominal + 0.25;
      const expected = poleJitter(seed, pole.index) - 0.25;
      const offset = cameraRelative(chunk.start, pole.x, train);
      expect(Math.abs(offset - expected)).toBeLessThan(1e-4);
      // What reaches the GPU as float32 is still within a millimetre.
      expect(Math.abs(Math.fround(offset) - expected)).toBeLessThan(1e-3);
      // A float32 path through the absolute distance would be off by metres.
      expect(Math.abs(Math.fround(chunk.start + pole.x) - Math.fround(train) - expected)).toBeGreaterThan(1e-3);
    }
    for (const sample of chunk.near.embankment) {
      const train = 1e9 + 123.456;
      const expected = sample.x - 123.456;
      expect(Math.abs(cameraRelative(chunk.start, sample.x, train) - expected)).toBeLessThan(1e-4);
    }
    expect(chunkOffset(chunkStart(FAR_INDEX + 1), 1e9 + 150.5)).toBe(49.5);
  });

  it('keeps chunk-local positions small at any distance', () => {
    const chunk = generateChunk(3, FAR_INDEX + 1234);
    const xs = [
      ...chunk.near.poles.map((p) => p.x),
      ...chunk.near.fencePosts.map((p) => p.x),
      ...chunk.middle.groundStrips.flatMap((s) => [s.x0, s.x1]),
    ];
    for (const x of xs) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(CHUNK_LENGTH);
    }
  });
});
