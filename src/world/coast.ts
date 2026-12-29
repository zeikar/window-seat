import {
  BAY,
  BEACH_WIDTH_M,
  CHUNK_LENGTH,
  COAST_LAND_MARGIN_M,
  COAST_LAND_STEP_M,
  COAST_SAMPLE_STEP,
  COAST_SEA_THRESHOLD,
  HEADLANDS,
  HEADLAND_MOST,
  HEADLAND_SPREAD,
  OPEN_SEA,
  SEA_FRONT,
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
import { biomeWeights, emptyWeights, segmentIndexAt, segmentStretches, stretchCore } from './biomes';
import { coastFeaturesIn, type SeaFrontAt, seaFrontAt } from './coastFeatures';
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
 *
 * At a bay and at some other coasts (world/coastFeatures.ts, seaFrontAt) the wall stands farther out and higher, with a lane
 * before it (world/seaFront.ts), and in a bay the waterline comes in to its foot; everything else counts from the coast's own line as ever.
 */

/** The coast's shoreline at a chunk-local `x`: the waterline's lateral distance, or null where there is no sea. */
export interface ShoreSample extends SeaFrontAt {
  x: number;
  shore: number | null;
  /** How far the shore has turned there: the part along the line of the unit normal on its landward side. */
  turn: number;
}

/** The sea wall's cross-section behind a beach: its landward face, its flat top and its seaward slope's foot (m). */
export interface SeaWall {
  /** The landward face (vertical) and the foot of the seaward slope, lateral (m). */
  lateral0: number;
  lateral1: number;
  /** Its height above the ground (m). */
  height: number;
  /** As ShoreSample.turn: 0 where it runs along the line. */
  turn: number;
}

const scratch = emptyWeights();

/** The coast's weight at a world distance (0–1). Allocates nothing on a warm cache. */
export function coastWeight(seed: number, distance: number): number {
  return biomeWeights(seed, distance, scratch).coast;
}

const SALT_HEADLAND = 0xf401;
const SALT_KNOLL = 0xf501;
const SALT_CAPE = 0x30141;
/** The farthest off a coast's edge can be and still lower a ridge (m). */
const HEADLAND_REACH_M = Math.max(...HEADLANDS.map((h) => h.inlandM)) * (1 + HEADLAND_SPREAD);
/** The farthest a bay's cape runs out from the end of its coast (m). */
const CAPE_REACH_M = Math.max(...BAY.capeM);

/**
 * How tall far ridge layer `layer` stands at a world distance, as a share of its height inland: 1
 * away from the coasts, and at each end of one a headland (HEADLANDS), falling to its point over
 * knolls and saddles. 0 in the coast's core, but for a bay's: there the farther layers run on out over the sea on its headland's side,
 * in long low capes (BAY.capeM). Continuous in distance, so ridges join wherever chunks are cut.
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
  return BAY.capeM[layer] && share < 1 ? Math.max(share, cape(seed, distance, layer)) : share;
}

/** How tall a bay's cape stands at a world distance in far ridge layer `layer`, as a share of the ridge's height inland; 0 where there is none. */
function cape(seed: number, distance: number, layer: number): number {
  const reach = BAY.capeM[layer]!;
  for (const f of coastFeaturesIn(seed, distance - CAPE_REACH_M - 400, distance + CAPE_REACH_M + 400)) {
    if (f.kind !== 'bay') continue;
    // From well behind the coast's end it runs out to its point.
    const u = f.side * (distance - (f.side > 0 ? f.core[0] : f.core[1]));
    const long = reach * (0.85 + 0.3 * hash01(seed, f.key, SALT_CAPE + layer));
    const t = (long - u) / (long + 260);
    if (t <= 0 || u < -260) continue;
    // A long back in knolls, that comes down to a low point.
    const { knollM, bite } = HEADLANDS[layer]!;
    const knolls = valueNoise1D(seed, SALT_CAPE + layer + 0x10, distance / (0.8 * knollM));
    return 0.8 * Math.min((u + 260) / 180, 1) * (1 - (1 - Math.min(t, 1)) ** 1.7) ** 1.1 * (1 - 0.8 * bite * knolls * Math.min(6 * t, 1));
  }
  return 0;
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

/** How far past a coast's core its open sea is still looked for (m). */
const OPEN_SEA_REACH_M = OPEN_SEA.levelM + (OPEN_SEA.toM - OPEN_SEA.fromM) * OPEN_SEA.slant;

/**
 * How far out the sea begins at a world distance as it is seen from the line, or null where none is: at the waterline, and off a coast's ends beyond its cape
 * (OPEN_SEA). For what is drawn past the nearest ridge alone; the coast's own land and all that stands on it go by `shoreLateral`.
 */
export function openSea(seed: number, distance: number): number | null {
  const shore = shoreLateral(seed, distance);
  let from = shore ?? Infinity;
  if (from <= OPEN_SEA.fromM) return shore;
  for (let k = segmentIndexAt(seed, distance - OPEN_SEA_REACH_M); k <= segmentIndexAt(seed, distance + OPEN_SEA_REACH_M); k++) {
    for (const stretch of segmentStretches(seed, k)) {
      if (stretch.biome !== 'coast') continue;
      const core = stretchCore(stretch);
      const past = Math.max(core.start - distance, distance - core.end) - OPEN_SEA.levelM;
      from = Math.min(from, OPEN_SEA.fromM + Math.max(past, 0) / OPEN_SEA.slant);
    }
  }
  return from < OPEN_SEA.toM ? from : shore;
}

/** How far out of the coast's own line its waterline wanders at a world distance, on an open shore (m). */
export function shoreWander(distance: number): number {
  let out = 0;
  for (const [rounds, m, turn] of SHORE.wander) out += m * Math.sin(((2 * Math.PI * rounds) / CHUNK_LENGTH) * distance + turn);
  return out;
}

/** A dune of the open sand (SHORE.dunes) at a world distance: how far up from the waterline its crest lies (m), and how much of a dune it is there (0–1). */
export function duneAt([up, rounds, turn]: readonly [number, number, number], distance: number): { up: number; full: number } {
  const wave = (n: number, t: number): number => Math.sin(((2 * Math.PI * n) / CHUNK_LENGTH) * distance + t);
  return {
    up: up + 2.4 * wave(rounds, turn) + 1.1 * wave(2 * rounds + 3, 2 * turn),
    full: smooth((wave(rounds + 2, 3 * turn) + 0.6 * wave(9, turn) + 0.15) / 0.8),
  };
}

const smooth = (t: number): number => {
  const c = Math.min(Math.max(t, 0), 1);
  return c * c * (3 - 2 * c);
};
const NO_FRONT: SeaFrontAt = { front: 0, bay: 0 };

/** Where the sea wall behind the beach of a waterline stands, and how high: 0 where it has sunk into the ground. */
function wallBehind(shore: number, { front }: SeaFrontAt): SeaWall {
  const lateral1 = shore - BEACH_WIDTH_M + front * SEA_FRONT.outM;
  const lateral0 = lateral1 - SEA_WALL_TOP_M - SEA_WALL_SLOPE_M;
  const [from, to] = front ? SEA_FRONT.sinkM : [SEA_WALL_FADE_FROM_M, SEA_WALL_FADE_TO_M];
  return { lateral0, lateral1, height: (front ? SEA_FRONT.heightM : SEA_WALL_HEIGHT_M) * (1 - smooth((lateral0 - from) / (to - from))), turn: 0 };
}

/** The sea wall behind the beach of a waterline, or null where it has faded out (too far from the line). */
export function seaWall(shore: number, front: SeaFrontAt = NO_FRONT): SeaWall | null {
  const wall = wallBehind(shore, front);
  return wall.height > 0 ? wall : null;
}

/** The waterline itself: the coast's own line, but in a bay it has come in to the foot of the wall. */
export function waterlineOf(s: { readonly shore: number; readonly bay: number }): number {
  return s.shore - s.bay * BAY.inM;
}

/** Where the sand before the water begins: at the foot of the sea wall. */
export function beachFrom(s: { readonly shore: number; readonly front: number }): number {
  return s.shore - BEACH_WIDTH_M + s.front * SEA_FRONT.outM;
}

/** How far the sea wall's landward face lies inland of its waterline (m): the beach, then the wall. */
export const WALL_INLAND_M = BEACH_WIDTH_M + SEA_WALL_TOP_M + SEA_WALL_SLOPE_M;

/**
 * How far from the line inland content may reach at a world distance (lateral m): the sea
 * wall's landward face (where the wall stands or would stand) less COAST_LAND_MARGIN_M, or
 * Infinity where there is no sea. Behind either end of a sea front it stays as in the core, over the land its lane turns out on.
 */
export function landReach(seed: number, distance: number): number {
  const shore = shoreLateral(seed, distance);
  if (shore === null) return Infinity;
  return (shore > SHORE_NEAR_M && seaFrontAt(seed, distance).front ? SHORE_NEAR_M : shore) - WALL_INLAND_M - COAST_LAND_MARGIN_M;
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
const NO_WALL: SeaWall = { lateral0: SEA_WALL_FADE_TO_M, lateral1: SEA_WALL_FADE_TO_M, height: 0, turn: 0 };

/**
 * The sea wall's cross-section at a shoreline sample: NO_WALL where there is no sea, and flat on the ground behind the
 * beach where it has faded out, so its last piece runs on along the shore as it sinks.
 */
export function wallAt(shore: number | null, front: SeaFrontAt = NO_FRONT, turn = 0): SeaWall {
  return shore === null ? NO_WALL : { ...wallBehind(shore, front), turn };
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
  /** Whether it is the high wall of a sea front (SEA_FRONT). */
  high: boolean;
}

function lerpWall(a: SeaWall, b: SeaWall, t: number): SeaWall {
  return {
    lateral0: a.lateral0 + (b.lateral0 - a.lateral0) * t,
    lateral1: a.lateral1 + (b.lateral1 - a.lateral1) * t,
    height: a.height + (b.height - a.height) * t,
    turn: a.turn + (b.turn - a.turn) * t,
  };
}

/**
 * The sea wall along a chunk, piece by piece: between each two shoreline samples where the
 * wall stands at either, less a gap over each level crossing's road (SEA_WALL_GAP_MARGIN_M
 * wider each side), so the road runs through the wall and on to the beach; not in a bay, where it ends at the lane and there is no beach. Pieces either side
 * of a chunk edge meet there exactly: both take the cross-section from the same samples.
 */
export function seaWallPieces(chunk: Pick<ChunkDescription, 'middle' | 'near'>): SeaWallPiece[] {
  const samples = chunk.middle.shore;
  const pieces: SeaWallPiece[] = [];
  for (let i = 0; i + 1 < samples.length; i++) {
    const a = samples[i] as ShoreSample;
    const b = samples[i + 1] as ShoreSample;
    const wa = wallAt(a.shore, a, a.turn);
    const wb = wallAt(b.shore, b, b.turn);
    if (wa.height <= 0 && wb.height <= 0) continue;
    // The segment less every gap: walk along it, stepping over the gaps that overlap it.
    let from = a.x;
    let capStart = false;
    const cut = (to: number, capEnd: boolean): void => {
      if (to - from <= 1e-9) return;
      const span = b.x - a.x;
      pieces.push({ x0: from, x1: to, start: lerpWall(wa, wb, (from - a.x) / span), end: lerpWall(wa, wb, (to - a.x) / span), capStart, capEnd, high: a.front > 0 && b.front > 0 });
    };
    const gaps = (a.bay > 0 ? [] : chunk.near.crossings)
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

/** ShoreSample.turn at a sample `shore`, between the samples before it and after it. */
export function turnBetween(before: number | null, shore: number | null, after: number | null): number {
  if (shore === null) return 0;
  let [nx, nl] = [0, 0];
  for (const rise of [before === null ? null : shore - before, after === null ? null : after - shore]) {
    if (rise === null) continue;
    const long = Math.hypot(COAST_SAMPLE_STEP, rise);
    nx += rise / long;
    nl += COAST_SAMPLE_STEP / long;
  }
  return nx / (Math.hypot(nx, nl) || 1);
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
  // Its turn is what the pieces to either side come to together, so that they meet in one light.
  let before = shoreLateral(seed, start - COAST_SAMPLE_STEP);
  let shore = shoreLateral(seed, start);
  for (let i = 0; i <= count; i++) {
    const x = i * COAST_SAMPLE_STEP;
    const after = shoreLateral(seed, start + x + COAST_SAMPLE_STEP);
    if (shore !== null) sea = true;
    samples.push({ x, shore, turn: turnBetween(before, shore, after), ...(shore === null ? NO_FRONT : seaFrontAt(seed, start + x)) });
    before = shore;
    shore = after;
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
    out.push({ source: 'middle.shore', kind: 'sea', x0: a.x, x1: b.x, lateral0: near - BEACH_WIDTH_M + Math.min(a.front, b.front) * SEA_FRONT.outM, lateral1: SEA_OUTER_M, bottom: 0, top: SEA_LIFT_M });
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
