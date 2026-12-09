import {
  BIOME_TRANSITION_M,
  COUNTRYSIDE_ODDS,
  LINE_SEGMENT_JITTER_M,
  LINE_SEGMENT_M,
  OPENING_PADDIES_MAX_M,
  OPENING_PADDIES_MIN_M,
  OPENING_VILLAGE_MAX_M,
  STRETCH_MIN_M,
  STRETCHES_MAX,
  VILLAGE_LENGTH_MAX_M,
  VILLAGE_LENGTH_MIN_M,
} from '../config';
import { hash01 } from '../sim/random';
import { freezeAll, memoBySegment } from './memo';

/*
 * Biomes along the line: pure functions of (seed, world distance), no Three.js.
 *
 * The line is planned in segments (config.ts, "Line layout"). Segment `k` spans
 * [segmentStart(k), segmentStart(k + 1)); boundary 0 is at distance 0 and every other boundary
 * is jittered by hash(seed, k). A segment is a run of biome stretches: one to STRETCHES_MAX
 * countryside stretches, then the village stretch round the segment's station (world/line.ts).
 * Segment 0 is the opening: paddies, mountain, village.
 *
 * Weights blend over BIOME_TRANSITION_M centred on each stretch boundary (a smoothstep), so they
 * are continuous in distance, change by at most BIOME_MAX_RATE per metre, and never depend on
 * where chunks are cut. A stretch's core, at least half a transition in from both ends, is
 * that biome alone (weight exactly 1); features are placed only in cores.
 */

/** Every biome, in a fixed order. */
export const BIOMES = ['paddies', 'village', 'forest', 'river', 'coast', 'mountain'] as const;
/** A biome. `river` is a river valley. */
export type Biome = (typeof BIOMES)[number];
/** The biomes a countryside stretch may have: all but `village`, which comes only with a station. */
export type CountrysideBiome = Exclude<Biome, 'village'>;
/** How much of each biome is present at a distance: each in [0, 1], summing to 1. Plain data. */
export type BiomeWeights = Record<Biome, number>;

/** A stretch of one biome along the line, in world distances (m), `start` < `end`. */
export interface BiomeStretch {
  readonly biome: Biome;
  readonly start: number;
  readonly end: number;
}

/** Fastest any weight can change along the line (1/m): the smoothstep's steepest slope. */
export const BIOME_MAX_RATE = 1.5 / BIOME_TRANSITION_M;

const COUNTRYSIDE: readonly CountrysideBiome[] = ['paddies', 'forest', 'river', 'coast', 'mountain'];

const SALT_SEGMENT = 0x6001;
const SALT_VILLAGE = 0x6101;
const SALT_STRETCH_COUNT = 0x6201;
const SALT_STRETCH_LENGTH = 0x6301;
const SALT_STRETCH_BIOME = 0x6401;
const SALT_OPENING = 0x6501;

function assertDistance(distance: number): number {
  if (!Number.isFinite(distance)) throw new RangeError(`distance must be finite: ${distance}`);
  return distance;
}

function assertSegment(k: number): number {
  if (!Number.isSafeInteger(k)) throw new RangeError(`segment index must be a safe integer: ${k}`);
  return k;
}

/** World distance (m) where segment `k` starts: `k · LINE_SEGMENT_M` jittered, and exactly 0 for k = 0. */
export function segmentStart(seed: number, k: number): number {
  assertSegment(k);
  if (k === 0) return 0;
  return k * LINE_SEGMENT_M + (hash01(seed, k, SALT_SEGMENT) * 2 - 1) * LINE_SEGMENT_JITTER_M;
}

/** The segment holding a world distance: segmentStart(k) ≤ distance < segmentStart(k + 1). */
export function segmentIndexAt(seed: number, distance: number): number {
  assertDistance(distance);
  let k = Math.floor(distance / LINE_SEGMENT_M);
  while (segmentStart(seed, k) > distance) k--;
  while (segmentStart(seed, k + 1) <= distance) k++;
  return k;
}

/** A countryside biome for stretch `i` of segment `k`, by COUNTRYSIDE_ODDS, never `avoid`. */
function pickCountryside(seed: number, k: number, i: number, avoid: Biome | undefined): CountrysideBiome {
  let total = 0;
  for (const b of COUNTRYSIDE) if (b !== avoid) total += COUNTRYSIDE_ODDS[b];
  let r = hash01(seed, k, SALT_STRETCH_BIOME + i) * total;
  let last: CountrysideBiome = 'paddies';
  for (const b of COUNTRYSIDE) {
    if (b === avoid) continue;
    last = b;
    r -= COUNTRYSIDE_ODDS[b];
    if (r < 0) return b;
  }
  return last;
}

function computeStretches(seed: number, k: number): readonly BiomeStretch[] {
  const start = segmentStart(seed, k);
  const end = segmentStart(seed, k + 1);
  if (k === 0) {
    // The opening: paddies (with the first crossing), mountain (with a tunnel), village.
    const paddies = OPENING_PADDIES_MIN_M + hash01(seed, 0, SALT_OPENING) * (OPENING_PADDIES_MAX_M - OPENING_PADDIES_MIN_M);
    const village = VILLAGE_LENGTH_MIN_M + hash01(seed, 1, SALT_OPENING) * (OPENING_VILLAGE_MAX_M - VILLAGE_LENGTH_MIN_M);
    return freezeAll<BiomeStretch>([
      { biome: 'paddies', start, end: paddies },
      { biome: 'mountain', start: paddies, end: end - village },
      { biome: 'village', start: end - village, end },
    ]);
  }
  const village = VILLAGE_LENGTH_MIN_M + hash01(seed, k, SALT_VILLAGE) * (VILLAGE_LENGTH_MAX_M - VILLAGE_LENGTH_MIN_M);
  const villageStart = end - village;
  const countryside = villageStart - start;
  const most = Math.max(1, Math.min(STRETCHES_MAX, Math.floor(countryside / STRETCH_MIN_M)));
  const count = 1 + Math.floor(hash01(seed, k, SALT_STRETCH_COUNT) * most);
  // Each stretch gets the minimum plus a hashed share of what is left over.
  const shares: number[] = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    const share = 0.5 + hash01(seed, k, SALT_STRETCH_LENGTH + i);
    shares.push(share);
    total += share;
  }
  const extra = countryside - count * STRETCH_MIN_M;
  const stretches: BiomeStretch[] = [];
  let at = start;
  let previous: Biome | undefined;
  for (let i = 0; i < count; i++) {
    const stretchEnd = i === count - 1 ? villageStart : at + STRETCH_MIN_M + (extra * (shares[i] ?? 0)) / total;
    const biome = pickCountryside(seed, k, i, previous);
    stretches.push({ biome, start: at, end: stretchEnd });
    previous = biome;
    at = stretchEnd;
  }
  stretches.push({ biome: 'village', start: villageStart, end });
  return freezeAll(stretches);
}

const stretchesOf = memoBySegment(16, computeStretches);

/**
 * The biome stretches of segment `k`, in order, tiling [segmentStart(k), segmentStart(k + 1))
 * exactly: one to STRETCHES_MAX countryside stretches (no two neighbours alike), then the
 * village. Every stretch is at least BIOME_TRANSITION_M long. Pure; the result is frozen.
 */
export function segmentStretches(seed: number, k: number): readonly BiomeStretch[] {
  return stretchesOf(seed, assertSegment(k));
}

/** Index of the stretch holding `distance` among a segment's stretches. */
function stretchIndex(stretches: readonly BiomeStretch[], distance: number): number {
  let index = 0;
  while (index < stretches.length - 1 && (stretches[index]?.end ?? Infinity) <= distance) index++;
  return index;
}

/** The stretch holding a world distance, with its segment and its index in the segment. */
export function stretchAt(seed: number, distance: number): { segment: number; index: number; stretch: BiomeStretch } {
  const segment = segmentIndexAt(seed, distance);
  const stretches = segmentStretches(seed, segment);
  const index = stretchIndex(stretches, distance);
  return { segment, index, stretch: stretches[index] as BiomeStretch };
}

/** A stretch's core: where its biome alone is present (weight 1), half a transition in from each end. */
export function stretchCore(stretch: BiomeStretch): { start: number; end: number } {
  return { start: stretch.start + BIOME_TRANSITION_M / 2, end: stretch.end - BIOME_TRANSITION_M / 2 };
}

/** All weights zero. */
export function emptyWeights(): BiomeWeights {
  return { paddies: 0, village: 0, forest: 0, river: 0, coast: 0, mountain: 0 };
}

function smoothstep(f: number): number {
  const t = Math.min(Math.max(f, 0), 1);
  return t * t * (3 - 2 * t);
}

/**
 * The biome weights at a world distance for `seed`, written into `out` (a new object by
 * default; pass one to reuse it and allocate nothing on a warm cache). Each weight is in
 * [0, 1] and they sum to 1; at most two are non-zero, in the transition around a stretch
 * boundary. Pure and continuous in distance.
 */
export function biomeWeights(seed: number, distance: number, out: BiomeWeights = emptyWeights()): BiomeWeights {
  for (let i = 0; i < BIOMES.length; i++) out[BIOMES[i] as Biome] = 0;
  const segment = segmentIndexAt(seed, distance);
  const stretches = segmentStretches(seed, segment);
  const index = stretchIndex(stretches, distance);
  const stretch = stretches[index] as BiomeStretch;
  const half = BIOME_TRANSITION_M / 2;
  let from: Biome = stretch.biome;
  let to: Biome = stretch.biome;
  let t = 1;
  if (distance - stretch.start < half) {
    const previous = index > 0 ? stretches[index - 1] : segmentStretches(seed, segment - 1).at(-1);
    from = previous?.biome ?? stretch.biome;
    t = smoothstep((distance - (stretch.start - half)) / BIOME_TRANSITION_M);
  } else if (stretch.end - distance < half) {
    const next = index < stretches.length - 1 ? stretches[index + 1] : segmentStretches(seed, segment + 1)[0];
    to = next?.biome ?? stretch.biome;
    t = smoothstep((distance - (stretch.end - half)) / BIOME_TRANSITION_M);
  }
  out[from] += 1 - t;
  out[to] += t;
  return out;
}

/** The biome with the largest weight (the first in BIOMES order on a tie). */
export function dominantBiome(weights: BiomeWeights): Biome {
  let best: Biome = BIOMES[0];
  for (const b of BIOMES) if (weights[b] > weights[best]) best = b;
  return best;
}
