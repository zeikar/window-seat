import { describe, expect, it } from 'vitest';
import {
  BIOME_SAMPLE_STEP,
  CHUNK_LENGTH,
  FAR_CHUNK_SPAN,
  FEATURE_CLEARANCE_M,
  FENCE_POST_RADIUS,
  FIELD_INNER_JITTER,
  GROUND_ROW_EDGES,
  MIDDLE_BAND_MIN,
  MOUNTAIN_RIDGE_RAISE,
  NEAR_GROUND_OUTER,
  FENCE_POST_SPACING,
  POLE_DENSITY_MIN,
  POLE_RADIUS,
  POLE_SPACING,
  POLE_SPACING_JITTER,
  RIDGE_LAYERS,
  WIRE_ATTACH_HEIGHTS,
} from '../config';
import { hash01 } from '../sim/random';
import { BIOMES, biomeWeights, segmentStretches, stretchCore, type BiomeStretch } from './biomes';
import { ridgeScale } from './coast';
import {
  type ChunkDescription,
  chunkStart,
  fieldBoundary,
  fieldCover,
  generateChunk,
  generateChunkRidges,
  MAX_CHUNK_INDEX,
  POLE_NUDGE_MAX,
  poleJitter,
  polePosition,
  ridgeHeight,
  standingPolePosition,
} from './generate';
import { featuresIn, toChunkFeature } from './line';
import { cameraRelative, chunkOffset } from './track';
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

describe('ground rows', () => {
  it("staggers the nearest row's inner edge field by field, keeping the rest straight but where a track or ditch cuts a field", () => {
    for (const seed of SEEDS) {
      const inner = new Set<number>();
      for (let index = 0; index < 20; index++) {
        const chunk = generateChunk(seed, index);
        const cuts = [...chunk.middle.roads, ...chunk.middle.ditches];
        for (const strip of chunk.middle.groundStrips) {
          // A piece of a field cut off across the line by a track or ditch starts at its edge
          // and ends at the next one; otherwise the rows' own edges.
          const cutStart = cuts.some((c) => c.lateral1 === strip.lateral0);
          const cutEnd = cuts.some((c) => c.lateral0 === strip.lateral1);
          if (!cutEnd) expect(strip.lateral1).toBe(GROUND_ROW_EDGES[strip.row + 1]);
          if (cutStart) continue;
          if (strip.row === 0) {
            expect(strip.lateral0).toBeGreaterThanOrEqual(MIDDLE_BAND_MIN);
            expect(strip.lateral0).toBeLessThanOrEqual(MIDDLE_BAND_MIN + FIELD_INNER_JITTER);
            // The near grass runs on under it, wherever it starts.
            expect(strip.lateral0).toBeLessThanOrEqual(NEAR_GROUND_OUTER);
            inner.add(strip.lateral0);
          } else {
            expect(strip.lateral0).toBe(GROUND_ROW_EDGES[strip.row]);
          }
        }
      }
      expect(inner.size).toBeGreaterThan(10);
    }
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

  it('keeps ridge heights continuous between samples, within their range (lowered by the coast, raised round tunnels)', () => {
    // Seed 7's first tunnel, with its mountain stretch, lies within the first 2 km.
    for (const seed of [5, 7]) {
      for (const [layer, spec] of RIDGE_LAYERS.entries()) {
        let previous = ridgeHeight(seed, layer, 0);
        for (let d = 0.5; d < 2000; d += 0.5) {
          const h = ridgeHeight(seed, layer, d);
          const scale = ridgeScale(seed, d);
          expect(h).toBeGreaterThanOrEqual(spec.minHeight * scale);
          expect(h).toBeLessThanOrEqual(spec.maxHeight * scale * (1 + (MOUNTAIN_RIDGE_RAISE[layer] ?? 0)));
          expect(Math.abs(h - previous)).toBeLessThan(0.5);
          previous = h;
        }
      }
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
          expect(h).toBeLessThanOrEqual(spec.maxHeight * ridgeScale(seed, d) + 1e-9);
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

  it('tiles every ground row across chunks without gaps, round the lanes, farm tracks and ditches', () => {
    for (const seed of SEEDS) {
      let pair = 0;
      for (const [a, b] of chunkPairs(seed)) {
        // Every third pair is sampled point by point (all of them would be slow).
        const sample = pair++ % 3 === 0;
        const rows = new Set(a.middle.groundStrips.map((s) => s.row));
        expect(rows.size).toBeGreaterThan(0);
        // The fields cover all the ground but the river valleys, which drop below them, and the
        // land use's roads, tracks and ditches, which the fields are cut round: every point of a
        // row (out past the nearest row's staggered start) is in exactly one strip, or in a
        // valley or a road, track or ditch and in no strip.
        const valleys = a.middle.rivers;
        const cuts = [...a.middle.roads, ...a.middle.ditches];
        for (const row of rows) {
          const l0 = row === 0 ? NEAR_GROUND_OUTER + 0.05 : (GROUND_ROW_EDGES[row] as number) + 0.05;
          const l1 = (GROUND_ROW_EDGES[row + 1] as number) - 0.05;
          const strips = a.middle.groundStrips.filter((s) => s.row === row);
          for (let x = 0.13; sample && x < CHUNK_LENGTH; x += 1.37) {
            for (let l = l0; l < l1; l += 1.09) {
              const inStrips = strips.filter((s) => x >= s.x0 && x < s.x1 && l >= s.lateral0 && l < s.lateral1).length;
              const cut = cuts.some((c) => x >= c.x0 && x < c.x1 && l >= c.lateral0 && l < c.lateral1);
              const valley = valleys.some((v) => x >= v.x0 && x < v.x1);
              expect(inStrips, `seed ${seed} chunk ${a.index} row ${row} at ${x}, ${l}`).toBe(cut || valley ? 0 : 1);
            }
          }
          // A strip is a piece of its field: within the piece, and the piece within the field.
          for (const s of strips) {
            expect(s.x0).toBeGreaterThanOrEqual(s.pieceX0 - TOL);
            expect(s.x1).toBeLessThanOrEqual(s.pieceX1 + TOL);
            expect(s.pieceX0).toBeGreaterThanOrEqual(fieldBoundary(seed, row, s.field) - a.start - TOL);
            expect(s.pieceX1).toBeLessThanOrEqual(fieldBoundary(seed, row, s.field + 1) - a.start + TOL);
          }
          // A piece cut by the boundary continues with the same identity on the other side.
          for (const last of strips.filter((s) => s.x1 === CHUNK_LENGTH)) {
            const first = b.middle.groundStrips.find((s) => s.row === row && s.x0 === 0 && s.lateral0 === last.lateral0);
            expect(first, `seed ${seed} chunk ${a.index} row ${row}`).toBeDefined();
            expect(first?.field).toBe(last.field);
            expect(first?.cover).toBe(last.cover);
            expect(first?.shade).toBe(last.shade);
            expect(first?.lateral1).toBe(last.lateral1);
            expect(first?.pieceX0).toBeCloseTo(last.pieceX0 - CHUNK_LENGTH, 9);
            expect(first?.pieceX1).toBeCloseTo(last.pieceX1 - CHUNK_LENGTH, 9);
          }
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
        if (lastPost?.railToNext) {
          const nextPost = b.near.fencePosts[0];
          expect(nextPost?.index).toBe(lastPost.index + 1);
          expect(Math.abs(a.start + lastPost.x + FENCE_POST_SPACING - (b.start + (nextPost?.x ?? NaN)))).toBeLessThan(
            TOL,
          );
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
            if (post.railToNext) expect(at + FENCE_POST_SPACING <= f.start || at >= f.end).toBe(true);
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

describe('ground cover', () => {
  it('is chosen from the biome weights at each field, the same on both sides of a chunk edge', () => {
    const seen = new Set<string>();
    for (const seed of SEEDS) {
      for (let index = 0; index < 150; index++) {
        for (const strip of generateChunk(seed, index).middle.groundStrips) {
          seen.add(strip.cover);
          expect(strip.cover).toBe(fieldCover(seed, strip.row, strip.field));
          const middle = (fieldBoundary(seed, strip.row, strip.field) + fieldBoundary(seed, strip.row, strip.field + 1)) / 2;
          const weights = biomeWeights(seed, middle);
          const biome = strip.cover === 'paddy' || strip.cover === 'field' ? 'paddies' : strip.cover;
          // Only a biome present at the field covers it; where one biome is alone, it is that one.
          expect(weights[biome]).toBeGreaterThan(0);
          for (const b of BIOMES) if (weights[b] === 1) expect(biome).toBe(b);
        }
      }
    }
    expect([...seen].sort()).toEqual(['coast', 'field', 'forest', 'mountain', 'paddy', 'river', 'village']);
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
