import {
  BEACH_WIDTH_M,
  COAST_SAMPLE_STEP,
  COAST_SEA_THRESHOLD,
  SEA_LIFT_M,
  SEA_OUTER_M,
  SEA_WALL_FADE_FROM_M,
  SEA_WALL_FADE_TO_M,
  SEA_WALL_HEIGHT_M,
  SEA_WALL_SLOPE_M,
  SEA_WALL_TOP_M,
  SHORE_NEAR_M,
} from '../config';
import { biomeWeights, emptyWeights } from './biomes';
import type { FootprintSource } from './gauge';

/*
 * The coast: pure functions of (seed, world distance), no Three.js.
 *
 * The coast weight (world/biomes.ts) sets everything, so the coast blends in and out with
 * the biomes, never at a chunk edge:
 * - the far ridges scale with (1 − coast weight) (`ridgeScale`), so they sink away as the
 *   coast comes in and are gone in its core;
 * - above COAST_SEA_THRESHOLD there is sea, its waterline (`shoreLateral`) closing in
 *   continuously from SEA_OUTER_M at the threshold to SHORE_NEAR_M at weight 1;
 * - a beach BEACH_WIDTH_M wide runs along the landward side of the waterline, and a low sea
 *   wall behind it (`seaWall`), fading out as it lies further from the line.
 */

/** The coast's shoreline at a chunk-local `x`: the waterline's lateral distance, or null where there is no sea. */
export interface ShoreSample {
  x: number;
  shore: number | null;
}

/** The sea wall's cross-section behind a beach: its landward face, its flat top and its seaward slope's foot (m). */
export interface SeaWall {
  /** The landward face (vertical) and the foot of the seaward slope, lateral (m). */
  lateral0: number;
  lateral1: number;
  /** Its height above the ground (m). */
  height: number;
}

const scratch = emptyWeights();

/** The coast's weight at a world distance (0–1). Allocates nothing on a warm cache. */
export function coastWeight(seed: number, distance: number): number {
  return biomeWeights(seed, distance, scratch).coast;
}

/**
 * How tall the far ridges stand at a world distance, as a share of their height inland:
 * 1 − the coast weight. Continuous in distance, so ridges join wherever chunks are cut.
 */
export function ridgeScale(seed: number, distance: number): number {
  return 1 - coastWeight(seed, distance);
}

/**
 * The waterline's lateral distance for a coast weight, or null where the weight is not above
 * COAST_SEA_THRESHOLD: it runs from SEA_OUTER_M at the threshold (no sea yet) in to
 * SHORE_NEAR_M at weight 1, linearly in the weight.
 */
export function shoreForWeight(weight: number): number | null {
  if (!(weight > COAST_SEA_THRESHOLD)) return null;
  const f = (1 - weight) / (1 - COAST_SEA_THRESHOLD);
  return SHORE_NEAR_M + (SEA_OUTER_M - SHORE_NEAR_M) * f;
}

/** The waterline's lateral distance at a world distance, or null where there is no sea. */
export function shoreLateral(seed: number, distance: number): number | null {
  return shoreForWeight(coastWeight(seed, distance));
}

/** The sea wall behind the beach of a waterline, or null where it has faded out (too far from the line). */
export function seaWall(shore: number): SeaWall | null {
  const lateral1 = shore - BEACH_WIDTH_M;
  const lateral0 = lateral1 - SEA_WALL_TOP_M - SEA_WALL_SLOPE_M;
  const t = Math.min(Math.max((lateral0 - SEA_WALL_FADE_FROM_M) / (SEA_WALL_FADE_TO_M - SEA_WALL_FADE_FROM_M), 0), 1);
  const height = SEA_WALL_HEIGHT_M * (1 - t * t * (3 - 2 * t));
  return height > 0 ? { lateral0, lateral1, height } : null;
}

/**
 * The shoreline along the chunk at `start`, every COAST_SAMPLE_STEP from x = 0 to x = length
 * (both ends, so neighbouring chunks share their edge sample), or none at all when the chunk
 * has no sea.
 */
export function generateShore(seed: number, start: number, length: number): ShoreSample[] {
  const samples: ShoreSample[] = [];
  const count = Math.round(length / COAST_SAMPLE_STEP);
  let sea = false;
  for (let i = 0; i <= count; i++) {
    const x = i * COAST_SAMPLE_STEP;
    const shore = shoreLateral(seed, start + x);
    if (shore !== null) sea = true;
    samples.push({ x, shore });
  }
  return sea ? samples : [];
}

/**
 * Footprints of the coast: between each two shoreline samples with sea, the beach and the sea
 * as one flat box out to SEA_OUTER_M, and the sea wall's box where it stands.
 */
export const shoreFootprints: FootprintSource = (chunk, out) => {
  const samples = chunk.middle.shore;
  for (let i = 0; i + 1 < samples.length; i++) {
    const a = samples[i] as ShoreSample;
    const b = samples[i + 1] as ShoreSample;
    if (a.shore === null || b.shore === null) continue;
    const near = Math.min(a.shore, b.shore);
    out.push({ source: 'middle.shore', kind: 'sea', x0: a.x, x1: b.x, lateral0: near - BEACH_WIDTH_M, lateral1: SEA_OUTER_M, bottom: 0, top: SEA_LIFT_M });
    const wa = seaWall(a.shore);
    const wb = seaWall(b.shore);
    if (!wa && !wb) continue;
    out.push({
      source: 'middle.shore',
      kind: 'sea-wall',
      x0: a.x,
      x1: b.x,
      lateral0: Math.min(wa?.lateral0 ?? Infinity, wb?.lateral0 ?? Infinity),
      lateral1: Math.max(wa?.lateral1 ?? -Infinity, wb?.lateral1 ?? -Infinity),
      bottom: 0,
      top: Math.max(wa?.height ?? 0, wb?.height ?? 0),
    });
  }
};
