import {
  CHUNK_LENGTH,
  CLOUD_HEIGHT_MAX,
  CLOUD_HEIGHT_MIN,
  CLOUD_LATERAL_MAX,
  CLOUD_LATERAL_MIN,
  CLOUD_VARIANTS,
  CLOUD_WIDTH_MAX,
  CLOUD_WIDTH_MIN,
  CLOUDS_PER_CHUNK_MAX,
  EMBANKMENT_CREST_HALF_WIDTH,
  EMBANKMENT_SAMPLE_STEP,
  EMBANKMENT_SLOPE_MAX,
  EMBANKMENT_SLOPE_MIN,
  FENCE_LATERAL,
  FENCE_POST_HEIGHT,
  FENCE_POST_SPACING,
  FENCE_PRESENCE,
  FENCE_RUN_POSTS,
  FIELD_JITTER,
  FIELD_LENGTH,
  GROUND_ROW_EDGES,
  PADDY_SHARE,
  POLE_HEIGHT,
  POLE_LATERAL,
  POLE_SPACING,
  POLE_SPACING_JITTER,
  RIDGE_LAYERS,
  WIRE_ATTACH_HEIGHTS,
  WIRE_SAG_RATIO,
} from '../config';
import { assertSeed, createRandom, fractalNoise1D, hash, hash01, valueNoise1D } from '../sim/random';
import { trackCentreline } from './track';

/*
 * Chunk descriptions: plain, JSON-able data produced from (seed, chunk index) alone, with no
 * Three.js. A builder turns them into meshes.
 *
 * Every along-line position `x` is chunk-local (metres from the chunk's `start`), so the large
 * float64 distance appears only in `start`; place a chunk at `chunkOffset(start, train
 * distance)` and its content at `x`. Lateral positions and heights are in world metres (see
 * config.ts).
 *
 * Continuous features (poles and their wire spans, fence runs, ground strips, ridge heights,
 * the embankment profile) are functions of world distance, not of the chunk, so adjacent
 * chunks meet without gaps wherever they are cut.
 */

/** A wire attachment point on a pole. */
export interface WirePoint {
  x: number;
  lateral: number;
  height: number;
}

export interface Pole {
  /** Global pole index along the line. */
  index: number;
  x: number;
  lateral: number;
  height: number;
  /** One attachment per wire, top wire first. */
  attachments: WirePoint[];
}

/**
 * One wire from a pole in this chunk to the next pole along the line, which may lie in the
 * next chunk (then `to.x` exceeds the chunk length). `from` and `to` equal the attachments of
 * the two poles exactly, so the span joins the next chunk's first pole.
 */
export interface WireSpan {
  wire: number;
  from: WirePoint;
  to: WirePoint;
  /** Drop below the straight chord at mid-span (m). */
  sag: number;
}

export interface FencePost {
  /** Global fence post index along the line. */
  index: number;
  x: number;
  lateral: number;
  height: number;
  /** Whether rails run from this post to the next one, at `x + FENCE_POST_SPACING`. */
  railToNext: boolean;
}

/** A cross-section of the embankment the track runs on, sampled along the line. */
export interface EmbankmentSample {
  x: number;
  /** Lateral position of the track centreline. */
  centre: number;
  /** Height of the flat top above the ground datum. */
  height: number;
  /** Half-width of the flat top. */
  crestHalfWidth: number;
  /** Half-width where the side slope meets the ground. */
  toeHalfWidth: number;
}

export type GroundKind = 'paddy' | 'field';

/** A rectangle of paddy or field in one middle-band row, clipped to the chunk. */
export interface GroundStrip {
  row: number;
  /** Global index of the field within its row; a field cut by a chunk edge keeps it. */
  field: number;
  kind: GroundKind;
  /** Per-field variation in [0, 1) for colour and texture offsets. */
  shade: number;
  x0: number;
  x1: number;
  lateral0: number;
  lateral1: number;
}

/** A far ridge silhouette: heights at `x = i * step` for i = 0..length/step (both ends). */
export interface RidgeLayer {
  /** 0 is the nearest layer; higher layers sit further back in aerial-perspective steps. */
  layer: number;
  /** Lateral distance of the silhouette from the track. */
  depth: number;
  step: number;
  heights: number[];
}

export interface Cloud {
  x: number;
  lateral: number;
  height: number;
  width: number;
  /** Which baked cloud shape to use, in [0, CLOUD_VARIANTS). */
  variant: number;
}

export interface ChunkDescription {
  seed: number;
  index: number;
  /** World distance of the chunk's start (float64). */
  start: number;
  length: number;
  near: {
    poles: Pole[];
    wireSpans: WireSpan[];
    fencePosts: FencePost[];
    embankment: EmbankmentSample[];
  };
  middle: {
    groundStrips: GroundStrip[];
  };
  far: {
    ridges: RidgeLayer[];
  };
  sky: {
    clouds: Cloud[];
  };
}

// Independent hash streams sharing a seed.
const SALT_POLE = 0x1001;
const SALT_FENCE = 0x2001;
const SALT_EMBANKMENT = 0x3001;
const SALT_FIELD_BOUNDARY = 0x4001;
const SALT_FIELD_KIND = 0x4801;
const SALT_RIDGE = 0x5001;
const SALT_CLOUD = 0x6001;

/** Embankment slope noise wavelength (m). */
const EMBANKMENT_WAVELENGTH = 150;

/**
 * Largest chunk index magnitude `generateChunk` accepts. Within ±2^40 chunks (±2.2e14 m) every
 * derived position stays an exact float64 well under 2^53: chunk starts and lengths, pole and
 * fence-post indices and their nominal positions, so per-chunk loops step and terminate.
 */
export const MAX_CHUNK_INDEX = 2 ** 40;

export function chunkStart(index: number): number {
  return index * CHUNK_LENGTH;
}

/** Offset of utility pole `k` from its nominal position `k * POLE_SPACING` (m). */
export function poleJitter(seed: number, k: number): number {
  return (hash01(seed, k, SALT_POLE) * 2 - 1) * POLE_SPACING_JITTER;
}

/** World distance of utility pole `k`: regular spacing with hashed jitter. */
export function polePosition(seed: number, k: number): number {
  return k * POLE_SPACING + poleJitter(seed, k);
}

function wirePoint(x: number, w: number): WirePoint {
  return { x, lateral: POLE_LATERAL, height: WIRE_ATTACH_HEIGHTS[w] ?? POLE_HEIGHT };
}

function generatePoles(seed: number, start: number, end: number): Pick<ChunkDescription['near'], 'poles' | 'wireSpans'> {
  const poles: Pole[] = [];
  const wireSpans: WireSpan[] = [];
  const first = Math.floor((start - POLE_SPACING_JITTER) / POLE_SPACING);
  const last = Math.ceil((end + POLE_SPACING_JITTER) / POLE_SPACING);
  for (let k = first; k <= last; k++) {
    const p = polePosition(seed, k);
    if (p < start || p >= end) continue;
    const x = p - start;
    const nextX = polePosition(seed, k + 1) - start;
    const attachments = WIRE_ATTACH_HEIGHTS.map((_, w) => wirePoint(x, w));
    poles.push({ index: k, x, lateral: POLE_LATERAL, height: POLE_HEIGHT, attachments });
    for (let w = 0; w < WIRE_ATTACH_HEIGHTS.length; w++) {
      wireSpans.push({
        wire: w,
        from: wirePoint(x, w),
        to: wirePoint(nextX, w),
        sag: (nextX - x) * WIRE_SAG_RATIO,
      });
    }
  }
  return { poles, wireSpans };
}

function fenceRunPresent(seed: number, post: number): boolean {
  return hash01(seed, Math.floor(post / FENCE_RUN_POSTS), SALT_FENCE) < FENCE_PRESENCE;
}

function generateFence(seed: number, start: number, end: number): FencePost[] {
  const posts: FencePost[] = [];
  for (let k = Math.ceil(start / FENCE_POST_SPACING); k * FENCE_POST_SPACING < end; k++) {
    if (!fenceRunPresent(seed, k)) continue;
    posts.push({
      index: k,
      x: k * FENCE_POST_SPACING - start,
      lateral: FENCE_LATERAL,
      height: FENCE_POST_HEIGHT,
      railToNext: fenceRunPresent(seed, k + 1),
    });
  }
  return posts;
}

function generateEmbankment(seed: number, start: number, length: number): EmbankmentSample[] {
  const samples: EmbankmentSample[] = [];
  const count = Math.round(length / EMBANKMENT_SAMPLE_STEP);
  for (let i = 0; i <= count; i++) {
    const x = i * EMBANKMENT_SAMPLE_STEP;
    const world = start + x;
    const track = trackCentreline(world);
    const n = valueNoise1D(seed, SALT_EMBANKMENT, world / EMBANKMENT_WAVELENGTH);
    const slope = EMBANKMENT_SLOPE_MIN + (EMBANKMENT_SLOPE_MAX - EMBANKMENT_SLOPE_MIN) * n;
    samples.push({
      x,
      centre: track.lateral,
      height: track.height,
      crestHalfWidth: EMBANKMENT_CREST_HALF_WIDTH,
      toeHalfWidth: EMBANKMENT_CREST_HALF_WIDTH + slope * track.height,
    });
  }
  return samples;
}

/** World distance where field `j` of ground row `row` begins. */
export function fieldBoundary(seed: number, row: number, j: number): number {
  const jitter = (hash01(seed, j, SALT_FIELD_BOUNDARY + row) * 2 - 1) * FIELD_JITTER;
  return (j + jitter) * FIELD_LENGTH;
}

function generateGround(seed: number, start: number, end: number): GroundStrip[] {
  const strips: GroundStrip[] = [];
  for (let row = 0; row + 1 < GROUND_ROW_EDGES.length; row++) {
    const lateral0 = GROUND_ROW_EDGES[row] ?? 0;
    const lateral1 = GROUND_ROW_EDGES[row + 1] ?? lateral0;
    const first = Math.floor(start / FIELD_LENGTH) - 1;
    const last = Math.ceil(end / FIELD_LENGTH) + 1;
    for (let j = first; j <= last; j++) {
      const b0 = fieldBoundary(seed, row, j);
      const b1 = fieldBoundary(seed, row, j + 1);
      if (b1 <= start || b0 >= end) continue;
      const h = hash01(seed, j, SALT_FIELD_KIND + row);
      strips.push({
        row,
        field: j,
        kind: h < PADDY_SHARE ? 'paddy' : 'field',
        shade: hash01(seed, j, SALT_FIELD_KIND + 0x100 + row),
        x0: Math.max(b0, start) - start,
        x1: Math.min(b1, end) - start,
        lateral0,
        lateral1,
      });
    }
  }
  return strips;
}

/** Height of far ridge layer `layer` at a world distance (m). */
export function ridgeHeight(seed: number, layer: number, distance: number): number {
  const spec = RIDGE_LAYERS[layer];
  if (!spec) throw new RangeError(`no ridge layer ${layer}`);
  const n = fractalNoise1D(seed, SALT_RIDGE + layer * 0x100, distance / spec.wavelength);
  return spec.minHeight + (spec.maxHeight - spec.minHeight) * n;
}

function generateRidges(seed: number, start: number, length: number): RidgeLayer[] {
  return RIDGE_LAYERS.map((spec, layer) => {
    const count = Math.round(length / spec.step);
    const heights: number[] = [];
    for (let i = 0; i <= count; i++) heights.push(ridgeHeight(seed, layer, start + i * spec.step));
    return { layer, depth: spec.depth, step: spec.step, heights };
  });
}

function generateClouds(seed: number, index: number, length: number): Cloud[] {
  const rng = createRandom(hash(seed, index, SALT_CLOUD));
  const count = rng.int(0, CLOUDS_PER_CHUNK_MAX + 1);
  const clouds: Cloud[] = [];
  for (let i = 0; i < count; i++) {
    clouds.push({
      x: rng.range(0, length),
      lateral: rng.range(CLOUD_LATERAL_MIN, CLOUD_LATERAL_MAX),
      height: rng.range(CLOUD_HEIGHT_MIN, CLOUD_HEIGHT_MAX),
      width: rng.range(CLOUD_WIDTH_MIN, CLOUD_WIDTH_MAX),
      variant: rng.int(0, CLOUD_VARIANTS),
    });
  }
  return clouds;
}

/**
 * The description of chunk `index` of the line for `seed`. Pure: the same inputs give a
 * deep-equal result whatever else has been generated before. `seed` must be a uint32 integer
 * and `index` an integer within ±MAX_CHUNK_INDEX; anything else throws a RangeError.
 */
export function generateChunk(seed: number, index: number): ChunkDescription {
  const s = assertSeed(seed);
  if (!Number.isInteger(index) || Math.abs(index) > MAX_CHUNK_INDEX) {
    throw new RangeError(`chunk index must be an integer in [-${MAX_CHUNK_INDEX}, ${MAX_CHUNK_INDEX}]: ${index}`);
  }
  const start = chunkStart(index);
  const end = chunkStart(index + 1);
  const length = end - start;
  return {
    seed: s,
    index,
    start,
    length,
    near: {
      ...generatePoles(s, start, end),
      fencePosts: generateFence(s, start, end),
      embankment: generateEmbankment(s, start, length),
    },
    middle: { groundStrips: generateGround(s, start, end) },
    far: { ridges: generateRidges(s, start, length) },
    sky: { clouds: generateClouds(s, index, length) },
  };
}
