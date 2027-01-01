import {
  BRIDGE_LENGTH_MAX_M,
  BRIDGE_LENGTH_MIN_M,
  CROSSING_APRON_M,
  CROSSING_ROAD_WIDTH_M,
  CROSSINGS_PER_STRETCH_MAX,
  FEATURE_SPACING_M,
  LOOP_LEAD_M,
  OPENING_CROSSING_MAX_M,
  OPENING_CROSSING_MIN_M,
  OPENING_TUNNEL_MAX_M,
  PLATFORM_LENGTH_MAX_M,
  PLATFORM_LENGTH_MIN_M,
  STATION_DOORS_BLOCK,
  STOP_BEFORE_SEGMENT_END_MAX_M,
  STOP_BEFORE_SEGMENT_END_MIN_M,
  TUNNEL_LENGTH_MAX_M,
  TUNNEL_LENGTH_MIN_M,
} from '../config';
import { hash01 } from '../sim/random';
import { segmentIndexAt, segmentStart, segmentStretches, stretchCore, type BiomeStretch } from './biomes';
import { freezeAll, memoBySegment } from './memo';

/*
 * The feature schedule: what stands where along the line, as world-distance intervals, pure
 * functions of the seed with no Three.js. Each segment (world/biomes.ts) is laid out from
 * hash(seed, segment) alone, so a query gives the same features whatever was asked before and
 * whatever window it asks about.
 *
 * Per segment:
 * - one station, its stop point STOP_BEFORE_SEGMENT_END_* before the segment's end, inside the
 *   core of the village stretch that ends the segment (so stations are 2–4 km apart);
 * - the side its doors open on, and where that is the left, a passing loop beside the platform;
 * - one crossing in the village, before the station;
 * - a tunnel in the core of every mountain stretch and a bridge in the core of every river
 *   valley stretch;
 * - zero to CROSSINGS_PER_STRETCH_MAX crossings in each paddies, forest or coast stretch.
 * Segment 0, from distance 0, always has a crossing in its paddies, a tunnel in its mountain
 * and its station inside OPENING_STRETCH_M (config.ts, "The opening stretch"). A ride begins at the
 * station before it (`openingStation`), so all of that lies ahead.
 *
 * No two features overlap, and their extents are at least FEATURE_SPACING_M apart, within a
 * segment and across segment boundaries (every feature keeps at least half the spacing inside
 * its segment). A feature's [start, end) is its whole extent along the line: nothing else
 * (poles, fence posts, other features) stands inside it.
 */

export const FEATURE_KINDS = ['station', 'crossing', 'tunnel', 'bridge'] as const;
export type FeatureKind = (typeof FEATURE_KINDS)[number];

interface FeatureBase {
  /**
   * Global id, unique along the line for a seed: `segment · FEATURE_ID_STRIDE + n`, n counting
   * the segment's features in order of `start`. Stable, so it can seed a feature's own hash.
   */
  readonly id: number;
  /** The segment it belongs to (world/biomes.ts); a station's segment is also its station number. */
  readonly segment: number;
  /** Its extent along the line, world distances (m): `start` < `end`. */
  readonly start: number;
  readonly end: number;
}

/** The side a stopped train's doors open on, in the direction of travel. The window looks right. */
export type DoorSide = 'left' | 'right';

/** A station: `start` and `end` are the platform's ends; the train stops with the window at `stop`, the middle. */
export interface StationFeature extends FeatureBase {
  readonly kind: 'station';
  readonly stop: number;
  /**
   * The side its doors open on ({@link doorSide}): on the right, the platform is the one in the
   * window; on the left it is behind the rider, and the window looks across the passing loop at
   * the platform on its far side.
   */
  readonly doors: DoorSide;
  /**
   * The passing loop of a station with its doors on the left, from turnout to turnout, world
   * distances (m); null where there is none. It runs LOOP_LEAD_M beyond the platform's ends,
   * inside the spacing kept from every other feature. world/loop.ts has its track.
   */
  readonly loop: { readonly start: number; readonly end: number } | null;
}

/** A level crossing: the road runs across the line over [roadStart, roadEnd]; the aprons either side hold the barriers. */
export interface CrossingFeature extends FeatureBase {
  readonly kind: 'crossing';
  readonly roadStart: number;
  readonly roadEnd: number;
}

/** A tunnel: its portals are at `start` and `end`. */
export interface TunnelFeature extends FeatureBase {
  readonly kind: 'tunnel';
}

/** A bridge over a river valley: its abutments are at `start` and `end`; the rail stays level. */
export interface BridgeFeature extends FeatureBase {
  readonly kind: 'bridge';
}

export type LineFeature = StationFeature | CrossingFeature | TunnelFeature | BridgeFeature;

/** Feature ids per segment: more than a segment can hold. */
export const FEATURE_ID_STRIDE = 16;
/** Half a crossing's extent: half the road plus one apron (m). */
export const CROSSING_HALF_EXTENT = CROSSING_ROAD_WIDTH_M / 2 + CROSSING_APRON_M;

const SALT_STOP = 0x7001;
const SALT_PLATFORM = 0x7101;
const SALT_VILLAGE_CROSSING = 0x7201;
const SALT_SPAN_LENGTH = 0x7301;
const SALT_SPAN_AT = 0x7401;
const SALT_CROSSING_COUNT = 0x7501;
const SALT_CROSSING_AT = 0x7601;
/** Such that seed 7's station 0, the reference view's, has its doors on the right. */
const SALT_DOORS = 0x7702;

type Draft =
  | Omit<StationFeature, 'id' | 'segment'>
  | Omit<CrossingFeature, 'id' | 'segment'>
  | Omit<TunnelFeature, 'id' | 'segment'>
  | Omit<BridgeFeature, 'id' | 'segment'>;

/**
 * The sides of STATION_DOORS_BLOCK stations in a row: every order of STATION_DOORS_LEFT on the left
 * and the rest on the right that, whichever follows whichever, never runs to more than three alike.
 */
const DOOR_PATTERNS = ['LRLRR', 'LRRLR', 'LRRRL', 'RLLRR', 'RLRLR', 'RLRRL'] as const;

/**
 * The side segment `k`'s station has its doors on: a pure function of the seed and the segment,
 * from a random stream of its own, so nothing else on the line depends on it.
 */
export function doorSide(seed: number, k: number): DoorSide {
  const block = Math.floor(k / STATION_DOORS_BLOCK);
  const pattern = DOOR_PATTERNS[Math.floor(hash01(seed, block, SALT_DOORS) * DOOR_PATTERNS.length)]!;
  return pattern[k - block * STATION_DOORS_BLOCK] === 'L' ? 'left' : 'right';
}

function crossingAt(centre: number): Draft {
  return {
    kind: 'crossing',
    start: centre - CROSSING_HALF_EXTENT,
    end: centre + CROSSING_HALF_EXTENT,
    roadStart: centre - CROSSING_ROAD_WIDTH_M / 2,
    roadEnd: centre + CROSSING_ROAD_WIDTH_M / 2,
  };
}

/** Whether [start, end) keeps the spacing from every feature placed so far. */
function clear(placed: readonly Draft[], start: number, end: number): boolean {
  return placed.every((f) => end + FEATURE_SPACING_M <= f.start || start >= f.end + FEATURE_SPACING_M);
}

/** A tunnel or bridge in a stretch's core, or nothing when the core is too short. */
function spanIn(seed: number, k: number, i: number, kind: 'tunnel' | 'bridge', stretch: BiomeStretch, maxLength: number): Draft | null {
  const min = kind === 'tunnel' ? TUNNEL_LENGTH_MIN_M : BRIDGE_LENGTH_MIN_M;
  const max = kind === 'tunnel' ? TUNNEL_LENGTH_MAX_M : BRIDGE_LENGTH_MAX_M;
  const core = stretchCore(stretch);
  const room = core.end - core.start;
  if (room < min) return null;
  const length = Math.min(min + hash01(seed, k, SALT_SPAN_LENGTH + i) * (max - min), room, maxLength);
  const start = core.start + hash01(seed, k, SALT_SPAN_AT + i) * (room - length);
  return { kind, start, end: start + length };
}

function computeFeatures(seed: number, k: number): readonly LineFeature[] {
  const stretches = segmentStretches(seed, k);
  const segmentEnd = segmentStart(seed, k + 1);
  const placed: Draft[] = [];

  // The station, in the core of the village that ends the segment.
  const stop =
    segmentEnd -
    STOP_BEFORE_SEGMENT_END_MIN_M -
    hash01(seed, k, SALT_STOP) * (STOP_BEFORE_SEGMENT_END_MAX_M - STOP_BEFORE_SEGMENT_END_MIN_M);
  const platform = PLATFORM_LENGTH_MIN_M + hash01(seed, k, SALT_PLATFORM) * (PLATFORM_LENGTH_MAX_M - PLATFORM_LENGTH_MIN_M);
  const doors = doorSide(seed, k);
  const loop = doors === 'left' ? Object.freeze({ start: stop - platform / 2 - LOOP_LEAD_M, end: stop + platform / 2 + LOOP_LEAD_M }) : null;
  placed.push({ kind: 'station', start: stop - platform / 2, end: stop + platform / 2, stop, doors, loop });

  // A crossing in the village, before the station.
  const village = stretches.at(-1) as BiomeStretch;
  const lo = village.start + FEATURE_SPACING_M + CROSSING_HALF_EXTENT;
  const hi = stop - platform / 2 - FEATURE_SPACING_M - CROSSING_HALF_EXTENT;
  placed.push(crossingAt(lo + hash01(seed, k, SALT_VILLAGE_CROSSING) * (hi - lo)));

  // Tunnels in mountains and bridges in river valleys (each in its stretch's core).
  const countryside = stretches.slice(0, -1);
  countryside.forEach((stretch, i) => {
    if (stretch.biome !== 'mountain' && stretch.biome !== 'river') return;
    const kind = stretch.biome === 'mountain' ? 'tunnel' : 'bridge';
    const span = spanIn(seed, k, i, kind, stretch, k === 0 ? OPENING_TUNNEL_MAX_M : Infinity);
    if (span) placed.push(span);
  });

  // Crossings in paddies, forest and coast stretches, wherever they keep the spacing.
  countryside.forEach((stretch, i) => {
    if (stretch.biome === 'mountain' || stretch.biome === 'river') return;
    if (k === 0 && i === 0) {
      // The opening's crossing, early in its paddies.
      const centre =
        OPENING_CROSSING_MIN_M + hash01(seed, 0, SALT_CROSSING_AT) * (OPENING_CROSSING_MAX_M - OPENING_CROSSING_MIN_M);
      placed.push(crossingAt(centre));
      return;
    }
    const count = Math.floor(hash01(seed, k, SALT_CROSSING_COUNT + i) * (CROSSINGS_PER_STRETCH_MAX + 1));
    const margin = FEATURE_SPACING_M / 2 + CROSSING_HALF_EXTENT;
    for (let j = 0; j < count; j++) {
      const centre = stretch.start + margin + hash01(seed, k, SALT_CROSSING_AT + i * 8 + j) * (stretch.end - stretch.start - 2 * margin);
      const crossing = crossingAt(centre);
      if (clear(placed, crossing.start, crossing.end)) placed.push(crossing);
    }
  });

  placed.sort((a, b) => a.start - b.start);
  return freezeAll(placed.map((f, n) => ({ ...f, id: k * FEATURE_ID_STRIDE + n, segment: k }) as LineFeature));
}

const featuresOf = memoBySegment(16, computeFeatures);

/** Every feature of segment `k`, in order of `start`. Pure; the result is frozen. */
export function segmentFeatures(seed: number, k: number): readonly LineFeature[] {
  if (!Number.isSafeInteger(k)) throw new RangeError(`segment index must be a safe integer: ${k}`);
  return featuresOf(seed, k);
}

/**
 * Every feature whose extent overlaps [from, to] (`start < to` and `end > from`; for
 * `from === to`, those holding that point strictly inside), in order of `start`. Pure and
 * independent of query order: any two windows agree on the features they share.
 */
export function featuresIn(seed: number, from: number, to: number): LineFeature[] {
  const out: LineFeature[] = [];
  if (!(to >= from)) return out;
  const last = segmentIndexAt(seed, to);
  for (let k = segmentIndexAt(seed, from); k <= last; k++) {
    for (const f of segmentFeatures(seed, k)) if (f.end > from && f.start < to) out.push(f);
  }
  return out;
}

/**
 * The feature whose extent holds a distance (`start ≤ distance < end`), or null. Allocates
 * nothing once the segment's layout is cached, so it can be asked every frame.
 */
export function featureAt(seed: number, distance: number): LineFeature | null {
  const features = segmentFeatures(seed, segmentIndexAt(seed, distance));
  for (let i = 0; i < features.length; i++) {
    const f = features[i] as LineFeature;
    if (f.start <= distance && distance < f.end) return f;
  }
  return null;
}

/** The first station whose stop point lies strictly beyond `after` (m). Allocates nothing on a warm cache. */
export function nextStop(seed: number, after: number): StationFeature {
  for (let k = segmentIndexAt(seed, after); ; k++) {
    const features = segmentFeatures(seed, k);
    for (let i = 0; i < features.length; i++) {
      const f = features[i]!;
      if (f.kind === 'station' && f.stop > after) return f;
    }
  }
}

/**
 * The station a ride begins at: the last one before distance 0, segment -1's, so that the opening stretch lies
 * ahead of every ride (#279).
 */
export function openingStation(seed: number): StationFeature {
  return nextStop(seed, segmentStart(seed, -1));
}

/**
 * How far from where a ride begins ({@link openingStation}) its first coast is (m), where the coast's weight passes a half;
 * Infinity where none begins within `maxSegments` segments.
 */
export function firstCoast(seed: number, maxSegments = 100): number {
  for (let k = 0; k < maxSegments; k++) {
    for (const { biome, start } of segmentStretches(seed, k)) if (biome === 'coast') return start - openingStation(seed).stop;
  }
  return Infinity;
}

/** The station a train stands at with its window at `distance` (m), or null: its stop point is within a metre. */
export function stopAt(seed: number, distance: number): StationFeature | null {
  const station = nextStop(seed, distance - 1.001);
  return station.stop <= distance + 1 ? station : null;
}

/**
 * The first feature of a kind that starts at or after `from` (m), looking at most
 * `maxSegments` segments ahead; null when there is none that close. Allocates nothing on a warm cache.
 */
export function nextFeature(seed: number, kind: FeatureKind, from: number, maxSegments = 1000): LineFeature | null {
  const first = segmentIndexAt(seed, from);
  for (let k = first; k < first + maxSegments; k++) {
    const features = segmentFeatures(seed, k);
    for (let i = 0; i < features.length; i++) {
      const f = features[i]!;
      if (f.kind === kind && f.start >= from) return f;
    }
  }
  return null;
}

interface ChunkFeatureBase {
  /** The feature's global id and segment (see LineFeature). */
  id: number;
  segment: number;
  /**
   * The feature's whole extent, chunk-local (m from the chunk's start): unclipped, so `x0`
   * may be negative and `x1` beyond the chunk's length when it runs across the chunk's edges.
   */
  x0: number;
  x1: number;
}

/**
 * A feature as a chunk description holds it: plain data, positions chunk-local (`x` names).
 *
 * A feature that runs across a chunk edge appears in every chunk it overlaps, each with its
 * whole extent. Each chunk draws the part of it inside [0, length); a single-point object of
 * the feature is drawn only by the chunk that owns the point (`ownsPoint`): a station's stop
 * point `stopX` (its name board, the stop marker), a crossing's road centre
 * `(roadX0 + roadX1) / 2` (its lights and barrier masts).
 */
export type ChunkFeature =
  | (ChunkFeatureBase & { kind: 'station'; /** The stop point. */ stopX: number; /** The side its doors open on. */ doors: DoorSide })
  | (ChunkFeatureBase & { kind: 'crossing'; /** The road's edges. */ roadX0: number; roadX1: number })
  | (ChunkFeatureBase & { kind: 'tunnel' })
  | (ChunkFeatureBase & { kind: 'bridge' });

/**
 * Whether a chunk owns the chunk-local point `x`: it lies in [0, length). Every point along
 * the line is owned by exactly one chunk, so an object drawn there is drawn once.
 */
export function ownsPoint(chunk: { readonly length: number }, x: number): boolean {
  return x >= 0 && x < chunk.length;
}

/** A feature in the frame of a chunk starting at `chunkStart`. */
export function toChunkFeature(f: LineFeature, chunkStart: number): ChunkFeature {
  const base = { id: f.id, segment: f.segment, x0: f.start - chunkStart, x1: f.end - chunkStart };
  switch (f.kind) {
    case 'station':
      return { ...base, kind: 'station', stopX: f.stop - chunkStart, doors: f.doors };
    case 'crossing':
      return { ...base, kind: 'crossing', roadX0: f.roadStart - chunkStart, roadX1: f.roadEnd - chunkStart };
    case 'tunnel':
      return { ...base, kind: 'tunnel' };
    case 'bridge':
      return { ...base, kind: 'bridge' };
  }
}
