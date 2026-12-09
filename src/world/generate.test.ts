import { describe, expect, it } from 'vitest';
import {
  CHUNK_LENGTH,
  FENCE_POST_RADIUS,
  FIELD_INNER_JITTER,
  GROUND_ROW_EDGES,
  MIDDLE_BAND_MIN,
  NEAR_GROUND_OUTER,
  FENCE_POST_SPACING,
  POLE_RADIUS,
  POLE_SPACING,
  POLE_SPACING_JITTER,
  RIDGE_LAYERS,
  TRACK_CLEARANCE,
  WIRE_ATTACH_HEIGHTS,
} from '../config';
import { hash01 } from '../sim/random';
import {
  type ChunkDescription,
  chunkStart,
  generateChunk,
  generateChunkRidges,
  MAX_CHUNK_INDEX,
  poleJitter,
  polePosition,
  ridgeHeight,
} from './generate';
import { cameraRelative, chunkOffset, trackCentreline } from './track';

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
    expect(chunk.middle.groundStrips.some((s) => s.kind === 'paddy')).toBe(true);
    expect(chunk.far.ridges.length).toBe(RIDGE_LAYERS.length);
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
  it("staggers the nearest row's inner edge field by field, keeping the rest straight", () => {
    for (const seed of SEEDS) {
      const inner = new Set<number>();
      for (let index = 0; index < 20; index++) {
        for (const strip of generateChunk(seed, index).middle.groundStrips) {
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

  it('keeps ridge heights continuous between samples', () => {
    for (const [layer, spec] of RIDGE_LAYERS.entries()) {
      let previous = ridgeHeight(5, layer, 0);
      for (let d = 0.5; d < 2000; d += 0.5) {
        const h = ridgeHeight(5, layer, d);
        expect(h).toBeGreaterThanOrEqual(spec.minHeight);
        expect(h).toBeLessThanOrEqual(spec.maxHeight);
        expect(Math.abs(h - previous)).toBeLessThan(0.5);
        previous = h;
      }
    }
  });

  it("ends each chunk's last wire span at the next chunk's first pole", () => {
    for (const seed of SEEDS) {
      for (const [a, b] of chunkPairs(seed)) {
        const lastPole = a.near.poles.at(-1);
        const firstNext = b.near.poles[0];
        expect(lastPole).toBeDefined();
        expect(firstNext).toBeDefined();
        if (!lastPole || !firstNext) continue;
        expect(firstNext.index).toBe(lastPole.index + 1);
        const lastSpans = a.near.wireSpans.slice(-WIRE_ATTACH_HEIGHTS.length);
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
          expect(cur.index).toBe(prev.index + 1);
          const gap = cur.world - prev.world;
          expect(gap).toBeGreaterThanOrEqual(POLE_SPACING - 2 * POLE_SPACING_JITTER - TOL);
          expect(gap).toBeLessThanOrEqual(POLE_SPACING + 2 * POLE_SPACING_JITTER + TOL);
          expect(Math.abs(cur.world - polePosition(seed, cur.index))).toBeLessThan(TOL);
        }
      }
    }
  });

  it('tiles every ground row across chunks without gaps', () => {
    for (const seed of SEEDS) {
      for (const [a, b] of chunkPairs(seed)) {
        const rows = new Set(a.middle.groundStrips.map((s) => s.row));
        expect(rows.size).toBeGreaterThan(0);
        for (const row of rows) {
          const stripsA = a.middle.groundStrips.filter((s) => s.row === row);
          const stripsB = b.middle.groundStrips.filter((s) => s.row === row);
          expect(stripsA[0]?.x0).toBe(0);
          expect(stripsA.at(-1)?.x1).toBe(CHUNK_LENGTH);
          for (let i = 1; i < stripsA.length; i++) {
            expect(stripsA[i]?.x0).toBe(stripsA[i - 1]?.x1);
            expect(stripsA[i]?.field).toBe((stripsA[i - 1]?.field ?? NaN) + 1);
          }
          const last = stripsA.at(-1);
          const first = stripsB[0];
          // A field cut by the boundary continues with the same identity on the other side.
          if (last && first && last.field === first.field) {
            expect(first.kind).toBe(last.kind);
            expect(first.shade).toBe(last.shade);
            expect(first.lateral0).toBe(last.lateral0);
          } else {
            expect(first?.field).toBe((last?.field ?? NaN) + 1);
          }
          expect(first?.x0).toBe(0);
          expect(first?.lateral1).toBe(last?.lateral1);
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

describe('track clearance', () => {
  it('keeps every pole, fence post, ground strip, and ridge outside the clearance envelope', () => {
    let checked = 0;
    const outside = (world: number, lateral: number, radius: number): void => {
      const centre = trackCentreline(world).lateral;
      expect(Math.abs(lateral - centre) - radius).toBeGreaterThanOrEqual(TRACK_CLEARANCE);
      checked++;
    };
    for (const seed of SEEDS) {
      for (const chunk of chunks(seed)) {
        const at = (x: number): number => chunk.start + x;
        for (const pole of chunk.near.poles) outside(at(pole.x), pole.lateral, POLE_RADIUS);
        for (const span of chunk.near.wireSpans) {
          outside(at(span.from.x), span.from.lateral, 0);
          outside(at(span.to.x), span.to.lateral, 0);
        }
        for (const post of chunk.near.fencePosts) outside(at(post.x), post.lateral, FENCE_POST_RADIUS);
        for (const strip of chunk.middle.groundStrips) {
          outside(at(strip.x0), strip.lateral0, 0);
          outside(at(strip.x1), strip.lateral0, 0);
          expect(strip.lateral1).toBeGreaterThan(strip.lateral0);
        }
        for (const ridge of chunk.far.ridges) outside(chunk.start, ridge.depth, 0);
        // The fence and poles stand clear of the embankment slope too.
        const widestToe = Math.max(...chunk.near.embankment.map((s) => s.toeHalfWidth));
        for (const pole of chunk.near.poles) expect(pole.lateral - POLE_RADIUS).toBeGreaterThan(widestToe);
      }
    }
    expect(checked).toBeGreaterThan(1000);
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
