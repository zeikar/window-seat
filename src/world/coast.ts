import {
  BEACH_WIDTH_M,
  CHUNK_LENGTH,
  COAST_LAND_MARGIN_M,
  COAST_LAND_STEP_M,
  COAST_SAMPLE_STEP,
  COAST_SEA_THRESHOLD,
  HEADLANDS,
  HEADLAND_MOST,
  HEADLAND_SPREAD,
  SEA_LIFT_M,
  SEA_OUTER_M,
  SEA_WALL_FADE_FROM_M,
  SEA_WALL_FADE_TO_M,
  SEA_WALL_GAP_MARGIN_M,
  SEA_WALL_HEIGHT_M,
  SEA_WALL_SLOPE_M,
  SEA_WALL_TOP_M,
  SHORE,
  SHORE_NEAR_M,
} from '../config';
import { hash01, valueNoise1D } from '../sim/random';
import { biomeWeights, emptyWeights, segmentIndexAt, segmentStretches } from './biomes';
import type { FootprintSource } from './gauge';
import type { ChunkDescription } from './generate';

/*
 * The coast: pure functions of (seed, world distance), no Three.js.
 *
 * The coast weight (world/biomes.ts) sets everything but the ridges, which go by the coast's edges,
 * so the coast blends in and out with the biomes, never at a chunk edge:
 * - the far ridges come down to it in headlands (`ridgeScale`), each layer over its own length,
 *   and are gone in its core;
 * - above COAST_SEA_THRESHOLD there is sea, its waterline (`shoreLateral`) closing in
 *   continuously from SEA_OUTER_M at the threshold to SHORE_NEAR_M at weight 1;
 * - a beach BEACH_WIDTH_M wide runs along the landward side of the waterline, and a low sea
 *   wall behind it (`seaWall`), fading out as it lies further from the line, with a gap where
 *   a level crossing's road runs on to the beach (`seaWallPieces`);
 * - village lots and forest trees stand only inland of the sea wall (`landReach`), never on
 *   the beach or in the sea.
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

const SALT_HEADLAND = 0xf401;
const SALT_KNOLL = 0xf501;
/** The farthest off a coast's edge can be and still lower a ridge (m). */
const HEADLAND_REACH_M = Math.max(...HEADLANDS.map((h) => h.inlandM)) * (1 + HEADLAND_SPREAD);

/**
 * How tall far ridge layer `layer` stands at a world distance, as a share of its height inland: 1
 * away from the coasts, and at each end of one a headland (HEADLANDS), falling to its point over
 * knolls and saddles. 0 in the coast's core. Continuous in distance, so ridges join wherever chunks are cut.
 */
export function ridgeScale(seed: number, distance: number, layer: number): number {
  const spec = HEADLANDS[layer];
  if (!spec) throw new RangeError(`no headland for ridge layer ${layer}`);
  let share = 1;
  for (let k = segmentIndexAt(seed, distance - HEADLAND_REACH_M); k <= segmentIndexAt(seed, distance + HEADLAND_REACH_M); k++) {
    const stretches = segmentStretches(seed, k);
    for (let i = 0; i < stretches.length; i++) {
      const { biome, start, end } = stretches[i]!;
      if (biome !== 'coast') continue;
      for (let side = 0; side < 2; side++) {
        // How far inland of this end of the coast (m), past its middle it is the other's.
        const inland = side === 0 ? start - distance : distance - end;
        if (inland > HEADLAND_REACH_M || inland < (start - end) / 2) continue;
        const own = 1 + HEADLAND_SPREAD * (2 * hash01(seed, Math.round(side === 0 ? start : end), SALT_HEADLAND + layer) - 1);
        const out = Math.min(spec.outM * own, HEADLAND_MOST * (end - start));
        share *= headland(seed, distance, layer, (inland + out) / (spec.inlandM * own + out));
      }
    }
  }
  return share;
}

/** A headland's height `t` of the way (0–1) from its point to the whole ridge, as a share of the ridge's. */
function headland(seed: number, distance: number, layer: number, t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const { knollM, bite } = HEADLANDS[layer]!;
  // Up from a low point, steeper into the hills behind it, and level again among them.
  const rise = 0.45 * t + 0.55 * t * t * (3 - 2 * t);
  const at = distance / knollM;
  const knolls = 0.65 * valueNoise1D(seed, SALT_KNOLL + layer, at) + 0.35 * valueNoise1D(seed, SALT_KNOLL + layer + 0x40, at * 2.3);
  return rise * (1 - bite * knolls * Math.min(8 * t, 1) * Math.min(3 * (1 - t), 1));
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

/** How far out of the coast's own line its waterline wanders at a world distance, on an open shore (m). */
export function shoreWander(distance: number): number {
  let out = 0;
  for (const [rounds, m, turn] of SHORE.wander) out += m * Math.sin(((2 * Math.PI * rounds) / CHUNK_LENGTH) * distance + turn);
  return out;
}

/** Where the sea wall behind the beach of a waterline stands, and how high: 0 where it has sunk into the ground. */
function wallBehind(shore: number): SeaWall {
  const lateral1 = shore - BEACH_WIDTH_M;
  const lateral0 = lateral1 - SEA_WALL_TOP_M - SEA_WALL_SLOPE_M;
  const t = Math.min(Math.max((lateral0 - SEA_WALL_FADE_FROM_M) / (SEA_WALL_FADE_TO_M - SEA_WALL_FADE_FROM_M), 0), 1);
  return { lateral0, lateral1, height: SEA_WALL_HEIGHT_M * (1 - t * t * (3 - 2 * t)) };
}

/** The sea wall behind the beach of a waterline, or null where it has faded out (too far from the line). */
export function seaWall(shore: number): SeaWall | null {
  const wall = wallBehind(shore);
  return wall.height > 0 ? wall : null;
}

/** How far the sea wall's landward face lies inland of its waterline (m): the beach, then the wall. */
export const WALL_INLAND_M = BEACH_WIDTH_M + SEA_WALL_TOP_M + SEA_WALL_SLOPE_M;

/**
 * How far from the line inland content may reach at a world distance (lateral m): the sea
 * wall's landward face (where the wall stands or would stand) less COAST_LAND_MARGIN_M, or
 * Infinity where there is no sea.
 */
export function landReach(seed: number, distance: number): number {
  const shore = shoreLateral(seed, distance);
  return shore === null ? Infinity : shore - WALL_INLAND_M - COAST_LAND_MARGIN_M;
}

/** The least landReach along [x0, x1] (world m): at both ends and every COAST_LAND_STEP_M between. */
export function landReachOver(seed: number, x0: number, x1: number): number {
  let reach = Math.min(landReach(seed, x0), landReach(seed, x1));
  for (let x = Math.ceil(x0 / COAST_LAND_STEP_M) * COAST_LAND_STEP_M; x < x1; x += COAST_LAND_STEP_M) {
    reach = Math.min(reach, landReach(seed, x));
  }
  return reach;
}

/** A sea wall's cross-section where there is no sea: flat on the ground. */
const NO_WALL: SeaWall = { lateral0: SEA_WALL_FADE_TO_M, lateral1: SEA_WALL_FADE_TO_M, height: 0 };

/**
 * The sea wall's cross-section at a shoreline sample: NO_WALL where there is no sea, and flat on the ground behind the
 * beach where it has faded out, so its last piece runs on along the shore as it sinks.
 */
export function wallAt(shore: number | null): SeaWall {
  return shore === null ? NO_WALL : wallBehind(shore);
}

/**
 * One straight run of sea wall, chunk-local: from `x0` to `x1`, its cross-section changing
 * linearly from `start` to `end`. `capStart` and `capEnd` mark an end cut by a crossing's gap,
 * which shows its cross-section.
 */
export interface SeaWallPiece {
  x0: number;
  x1: number;
  start: SeaWall;
  end: SeaWall;
  capStart: boolean;
  capEnd: boolean;
}

function lerpWall(a: SeaWall, b: SeaWall, t: number): SeaWall {
  return {
    lateral0: a.lateral0 + (b.lateral0 - a.lateral0) * t,
    lateral1: a.lateral1 + (b.lateral1 - a.lateral1) * t,
    height: a.height + (b.height - a.height) * t,
  };
}

/**
 * The sea wall along a chunk, piece by piece: between each two shoreline samples where the
 * wall stands at either, less a gap over each level crossing's road (SEA_WALL_GAP_MARGIN_M
 * wider each side), so the road runs through the wall and on to the beach. Pieces either side
 * of a chunk edge meet there exactly: both take the cross-section from the same samples.
 */
export function seaWallPieces(chunk: Pick<ChunkDescription, 'middle' | 'near'>): SeaWallPiece[] {
  const samples = chunk.middle.shore;
  const pieces: SeaWallPiece[] = [];
  for (let i = 0; i + 1 < samples.length; i++) {
    const a = samples[i] as ShoreSample;
    const b = samples[i + 1] as ShoreSample;
    const wa = wallAt(a.shore);
    const wb = wallAt(b.shore);
    if (wa.height <= 0 && wb.height <= 0) continue;
    // The segment less every gap: walk along it, stepping over the gaps that overlap it.
    let from = a.x;
    let capStart = false;
    const cut = (to: number, capEnd: boolean): void => {
      if (to - from <= 1e-9) return;
      const span = b.x - a.x;
      pieces.push({ x0: from, x1: to, start: lerpWall(wa, wb, (from - a.x) / span), end: lerpWall(wa, wb, (to - a.x) / span), capStart, capEnd });
    };
    const gaps = chunk.near.crossings
      .map((c) => [c.roadX0 - SEA_WALL_GAP_MARGIN_M, c.roadX1 + SEA_WALL_GAP_MARGIN_M] as const)
      .filter(([g0, g1]) => g1 > a.x && g0 < b.x)
      .sort((p, q) => p[0] - q[0]);
    for (const [g0, g1] of gaps) {
      if (g0 > from) cut(g0, true);
      from = Math.max(from, g1);
      capStart = true;
    }
    if (from < b.x) cut(b.x, false);
  }
  return pieces;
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
 * as one flat box out to SEA_OUTER_M; and a box round each piece of sea wall (`seaWallPieces`),
 * none over a crossing's gap.
 */
export const shoreFootprints: FootprintSource = (chunk, out) => {
  const samples = chunk.middle.shore;
  for (let i = 0; i + 1 < samples.length; i++) {
    const a = samples[i] as ShoreSample;
    const b = samples[i + 1] as ShoreSample;
    if (a.shore === null || b.shore === null) continue;
    const near = Math.min(a.shore, b.shore);
    out.push({ source: 'middle.shore', kind: 'sea', x0: a.x, x1: b.x, lateral0: near - BEACH_WIDTH_M, lateral1: SEA_OUTER_M, bottom: 0, top: SEA_LIFT_M });
  }
  for (const p of seaWallPieces(chunk)) {
    out.push({
      source: 'middle.shore',
      kind: 'sea-wall',
      x0: p.x0,
      x1: p.x1,
      lateral0: Math.min(p.start.lateral0, p.end.lateral0),
      lateral1: Math.max(p.start.lateral1, p.end.lateral1),
      bottom: 0,
      top: Math.max(p.start.height, p.end.height),
    });
  }
};
