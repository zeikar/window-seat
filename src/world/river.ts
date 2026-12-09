import {
  BRIDGE_ABUTMENT_HALF_WIDTH,
  BRIDGE_ABUTMENT_M,
  BRIDGE_GIRDER_DEPTH,
  BRIDGE_GIRDER_HALF_WIDTH,
  BRIDGE_GIRDER_TOP,
  BRIDGE_PIER_CLEARANCE_M,
  BRIDGE_PIER_HALF_WIDTH,
  BRIDGE_PIER_LENGTH,
  BRIDGE_RAILING_SIZE,
  BRIDGE_RAILING_TOP,
  BRIDGE_SPAN_MAX_M,
  BRIDGE_WALKWAY_LATERAL_MAX,
  BRIDGE_WALKWAY_LATERAL_MIN,
  BRIDGE_WALKWAY_THICKNESS,
  BRIDGE_WALKWAY_TOP,
  RIVER_BANK_MARGIN_M,
  RIVER_GRAVEL_M,
  RIVER_MEANDER_M,
  RIVER_MEANDER_WAVELENGTH_M,
  RIVER_REACH_M,
  RIVER_STRAIGHT_M,
  RIVER_VALLEY_DEPTH_MAX_M,
  RIVER_VALLEY_DEPTH_MIN_M,
  RIVER_VALLEY_LEVEL_FROM_M,
  RIVER_VALLEY_LEVEL_TO_M,
  RIVER_VALLEY_SIDE_M,
  RIVER_WATER_BELOW_FLOOR_M,
  RIVER_WATER_LIFT_M,
  RIVER_WIDTH_MAX_M,
  RIVER_WIDTH_MIN_M,
} from '../config';
import { hash01 } from '../sim/random';
import type { FootprintSource } from './gauge';
import { featuresIn, ownsPoint, type LineFeature } from './line';
import { trackCentreline } from './track';

/*
 * River valleys and their bridges: pure functions of the seed and the feature schedule
 * (world/line.ts), no Three.js.
 *
 * Every bridge carries the line over a river valley. Along the line, the valley fills the
 * bridge's extent: the ground drops from each abutment down a valley side (RIVER_VALLEY_SIDE_M)
 * to the floor, and the river's channel is cut into the floor with gravel banks either side,
 * at least RIVER_BRIDGE_MARGIN_M inside the bridge's ends. Across the line, the river runs out
 * from under the bridge, straight at first and then meandering, while the valley rises back
 * to the ground datum by RIVER_VALLEY_LEVEL_TO_M and the water runs on over the far plain to
 * the tree line (RIVER_REACH_M). The rail stays level over it all.
 *
 * The valley's surface along the line at one lateral distance is a polyline through
 * VALLEY_KNOTS knots (`valleyKnots`); a renderer draws it row by row (RIVER_ROWS), and
 * anything clipped to a chunk takes its height from the same polyline, so the valley joins
 * exactly across chunk edges.
 */

/**
 * One river valley, positions along the line in one frame: world distances from
 * `riverValley`, chunk-local in a chunk description (`x` names). Plain, JSON-able data.
 */
export interface RiverValley {
  /** The bridge's id (world/line.ts). */
  id: number;
  /** The valley's extent along the line: the bridge's abutments. */
  x0: number;
  x1: number;
  /** The water's edges where the channel passes under the line. */
  channelX0: number;
  channelX1: number;
  /** How far the valley floor lies below the ground datum at the line (m). */
  depth: number;
  /** The channel's largest sideways swing out beyond RIVER_STRAIGHT_M (m), and its phase (rad). */
  meander: number;
  phase: number;
}

/** One box of a bridge, in a chunk's frame: heights above the ground datum (m). */
export interface BridgePart {
  /** The bridge's id. */
  id: number;
  kind: 'girder' | 'walkway' | 'railing' | 'pier' | 'abutment';
  x0: number;
  x1: number;
  lateral0: number;
  lateral1: number;
  bottom: number;
  top: number;
}

/** How far inside a bridge's ends the water always stays (m): a valley side, a pier's room and a gravel bank. */
export const RIVER_BRIDGE_MARGIN_M = RIVER_VALLEY_SIDE_M + RIVER_BANK_MARGIN_M + RIVER_GRAVEL_M;

/** Knots of the valley's polyline along the line at one lateral distance (see `valleyKnots`). */
export const VALLEY_KNOTS = 18;
/** Steps of each valley side's smoothstep between its top and its foot. */
const SIDE_STEPS = 5;
/** Width of the soft edge where the floor's grass meets the gravel (m). */
const GRAVEL_EDGE_M = 0.25;
/** The channel's bed lies this far below the water (m), so the water covers it cleanly. */
const RIVER_BED_BELOW_WATER_M = 0.3;

/**
 * Lateral distances of the rows a renderer draws the valley at: from under the far side of the
 * track out to RIVER_VALLEY_LEVEL_TO_M for the ground (VALLEY_ROWS of them), and on to
 * RIVER_REACH_M for the water.
 */
export const RIVER_ROWS: readonly number[] = (() => {
  const rows = [-6, 0];
  for (let l = 10; l <= RIVER_REACH_M; l += 10) rows.push(l);
  return Object.freeze(rows);
})();
/** How many of RIVER_ROWS the valley's ground is drawn at (those out to RIVER_VALLEY_LEVEL_TO_M). */
export const VALLEY_ROWS = RIVER_ROWS.filter((l) => l <= RIVER_VALLEY_LEVEL_TO_M).length;

const SALT_DEPTH = 0x9001;
const SALT_WIDTH = 0x9101;
const SALT_OFFSET = 0x9201;
const SALT_MEANDER = 0x9301;
const SALT_PHASE = 0x9401;

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
}

/** The river valley under a bridge, in world distances. Pure: a function of the seed and the bridge. */
export function riverValley(seed: number, bridge: { readonly id: number; readonly start: number; readonly end: number }): RiverValley {
  const { id, start, end } = bridge;
  const depth = RIVER_VALLEY_DEPTH_MIN_M + hash01(seed, id, SALT_DEPTH) * (RIVER_VALLEY_DEPTH_MAX_M - RIVER_VALLEY_DEPTH_MIN_M);
  // The room the water may take: the bridge less a margin at each end.
  const lo = start + RIVER_BRIDGE_MARGIN_M;
  const hi = end - RIVER_BRIDGE_MARGIN_M;
  const room = hi - lo;
  const width = Math.min(RIVER_WIDTH_MIN_M + hash01(seed, id, SALT_WIDTH) * (RIVER_WIDTH_MAX_M - RIVER_WIDTH_MIN_M), room);
  // Off the middle by up to half the slack, so some room is always left for the meander.
  const slack = (room - width) / 2;
  const centre = (lo + hi) / 2 + (hash01(seed, id, SALT_OFFSET) * 2 - 1) * slack * 0.5;
  const channelX0 = centre - width / 2;
  const channelX1 = centre + width / 2;
  const meander = Math.min(RIVER_MEANDER_M * (0.5 + 0.5 * hash01(seed, id, SALT_MEANDER)), channelX0 - lo, hi - channelX1);
  return { id, x0: start, x1: end, channelX0, channelX1, depth, meander, phase: hash01(seed, id, SALT_PHASE) * Math.PI * 2 };
}

/** A valley moved into the frame of a chunk starting at `chunkStart`. */
export function valleyInChunk(valley: RiverValley, chunkStart: number): RiverValley {
  return {
    ...valley,
    x0: valley.x0 - chunkStart,
    x1: valley.x1 - chunkStart,
    channelX0: valley.channelX0 - chunkStart,
    channelX1: valley.channelX1 - chunkStart,
  };
}

/** How much of the valley's depth is left at a lateral distance: 1 near the line, 0 from RIVER_VALLEY_LEVEL_TO_M out. */
export function valleyLevel(lateral: number): number {
  return 1 - smoothstep(RIVER_VALLEY_LEVEL_FROM_M, RIVER_VALLEY_LEVEL_TO_M, lateral);
}

/** How far the channel has swung along the line at a lateral distance (m): none within RIVER_STRAIGHT_M. */
export function meanderOffset(valley: RiverValley, lateral: number): number {
  const ramp = smoothstep(RIVER_STRAIGHT_M, RIVER_STRAIGHT_M + RIVER_MEANDER_WAVELENGTH_M / 4, lateral);
  return valley.meander * ramp * Math.sin((lateral / RIVER_MEANDER_WAVELENGTH_M) * Math.PI * 2 + valley.phase);
}

/** Height of the valley floor above the datum at a lateral distance (m, negative below). */
export function floorHeight(valley: RiverValley, lateral: number): number {
  return -valley.depth * valleyLevel(lateral);
}

/** Height of the water's surface above the datum at a lateral distance (m). */
export function waterHeight(valley: RiverValley, lateral: number): number {
  const level = valleyLevel(lateral);
  return level * (-valley.depth - RIVER_WATER_BELOW_FLOOR_M) + (1 - level) * RIVER_WATER_LIFT_M;
}

/**
 * The valley's surface along the line at a lateral distance, as VALLEY_KNOTS knots in order
 * of `x`: the abutment, down the side, the floor, the gravel bank, the channel's bed under the
 * water, and back up. Writes each knot's `x`, height and gravel share (0 grass, 1 gravel) into
 * the arrays and returns them; allocates nothing.
 */
export function valleyKnots(
  valley: RiverValley,
  lateral: number,
  xs: Float64Array,
  heights: Float64Array,
  gravel: Float64Array,
): void {
  const floor = floorHeight(valley, lateral);
  const bed = Math.min(floor, waterHeight(valley, lateral)) - RIVER_BED_BELOW_WATER_M;
  const swing = meanderOffset(valley, lateral);
  const e0 = valley.channelX0 + swing;
  const e1 = valley.channelX1 + swing;
  let k = 0;
  for (let i = 0; i <= SIDE_STEPS; i++) {
    const t = i / SIDE_STEPS;
    k = setKnot(xs, heights, gravel, k, valley.x0 + RIVER_VALLEY_SIDE_M * t, floor * smoothstep(0, 1, t), 0);
  }
  k = setKnot(xs, heights, gravel, k, e0 - RIVER_GRAVEL_M - GRAVEL_EDGE_M, floor, 0);
  k = setKnot(xs, heights, gravel, k, e0 - RIVER_GRAVEL_M, floor, 1);
  k = setKnot(xs, heights, gravel, k, e0, bed, 1);
  k = setKnot(xs, heights, gravel, k, e1, bed, 1);
  k = setKnot(xs, heights, gravel, k, e1 + RIVER_GRAVEL_M, floor, 1);
  k = setKnot(xs, heights, gravel, k, e1 + RIVER_GRAVEL_M + GRAVEL_EDGE_M, floor, 0);
  for (let i = SIDE_STEPS; i >= 0; i--) {
    const t = i / SIDE_STEPS;
    k = setKnot(xs, heights, gravel, k, valley.x1 - RIVER_VALLEY_SIDE_M * t, floor * smoothstep(0, 1, t), 0);
  }
}

function setKnot(xs: Float64Array, heights: Float64Array, gravel: Float64Array, k: number, x: number, h: number, g: number): number {
  xs[k] = x;
  heights[k] = h;
  gravel[k] = g;
  return k + 1;
}

/** Linear interpolation of a polyline through knots (xs ascending) at `x`, clamped to its ends. */
export function interpolateKnots(xs: Float64Array, values: Float64Array, x: number): number {
  const n = xs.length;
  if (x <= (xs[0] ?? 0)) return values[0] ?? 0;
  for (let k = 1; k < n; k++) {
    const b = xs[k] ?? 0;
    if (x <= b) {
      const a = xs[k - 1] ?? 0;
      const t = b > a ? (x - a) / (b - a) : 1;
      return (values[k - 1] ?? 0) + ((values[k] ?? 0) - (values[k - 1] ?? 0)) * t;
    }
  }
  return values[n - 1] ?? 0;
}

const scratchX = new Float64Array(VALLEY_KNOTS);
const scratchH = new Float64Array(VALLEY_KNOTS);
const scratchG = new Float64Array(VALLEY_KNOTS);

/** Height of the valley's ground at (x, lateral) in the valley's frame (m): 0 outside its extent. */
export function valleyHeight(valley: RiverValley, x: number, lateral: number): number {
  if (x <= valley.x0 || x >= valley.x1) return 0;
  valleyKnots(valley, lateral, scratchX, scratchH, scratchG);
  return interpolateKnots(scratchX, scratchH, x);
}

/** The water's edges along the line at a lateral distance, in the valley's frame. */
export function channelEdges(valley: RiverValley, lateral: number): [number, number] {
  const swing = meanderOffset(valley, lateral);
  return [valley.channelX0 + swing, valley.channelX1 + swing];
}

/**
 * Every river valley overlapping [start, end) for a seed, in the frame of a chunk starting at
 * `start`. `features` must hold the line's features overlapping the range (default: looked up).
 */
export function generateRivers(
  seed: number,
  start: number,
  end: number,
  features: readonly LineFeature[] = featuresIn(seed, start, end),
): RiverValley[] {
  const out: RiverValley[] = [];
  for (const f of features) if (f.kind === 'bridge') out.push(valleyInChunk(riverValley(seed, f), start));
  return out;
}

/**
 * The parts of a bridge, world distances: the girder, the walkway and its railing along its
 * whole length; an abutment at each end; and piers, none in the water or on its gravel
 * banks, so no girder span over dry ground is longer than BRIDGE_SPAN_MAX_M (the span over
 * the water is the one long span).
 */
export function bridgeParts(seed: number, bridge: LineFeature & { readonly kind: 'bridge' }): BridgePart[] {
  const valley = riverValley(seed, bridge);
  const rail = trackCentreline(bridge.start).height;
  const girderTop = rail + BRIDGE_GIRDER_TOP;
  const girderBottom = girderTop - BRIDGE_GIRDER_DEPTH;
  const { id, x0, x1 } = valley;
  const parts: BridgePart[] = [
    { id, kind: 'girder', x0, x1, lateral0: -BRIDGE_GIRDER_HALF_WIDTH, lateral1: BRIDGE_GIRDER_HALF_WIDTH, bottom: girderBottom, top: girderTop },
    {
      id,
      kind: 'walkway',
      x0,
      x1,
      lateral0: BRIDGE_WALKWAY_LATERAL_MIN,
      lateral1: BRIDGE_WALKWAY_LATERAL_MAX,
      bottom: rail + BRIDGE_WALKWAY_TOP - BRIDGE_WALKWAY_THICKNESS,
      top: rail + BRIDGE_WALKWAY_TOP,
    },
    {
      id,
      kind: 'railing',
      x0,
      x1,
      lateral0: BRIDGE_WALKWAY_LATERAL_MAX - BRIDGE_RAILING_SIZE,
      lateral1: BRIDGE_WALKWAY_LATERAL_MAX,
      bottom: rail + BRIDGE_WALKWAY_TOP,
      top: rail + BRIDGE_RAILING_TOP,
    },
  ];
  // The ground under a box spanning [a, b] at the line: its lowest point, less a footing.
  const groundUnder = (a: number, b: number): number => {
    let low = 0;
    for (let i = 0; i <= 4; i++) low = Math.min(low, valleyHeight(valley, a + ((b - a) * i) / 4, 0));
    return low - 0.4;
  };
  const abutment = (a: number, b: number): BridgePart => ({
    id,
    kind: 'abutment',
    x0: a,
    x1: b,
    lateral0: -BRIDGE_ABUTMENT_HALF_WIDTH,
    lateral1: BRIDGE_ABUTMENT_HALF_WIDTH,
    bottom: groundUnder(a, b),
    top: girderTop,
  });
  const pier = (centre: number): BridgePart => {
    const a = centre - BRIDGE_PIER_LENGTH / 2;
    const b = centre + BRIDGE_PIER_LENGTH / 2;
    return { id, kind: 'pier', x0: a, x1: b, lateral0: -BRIDGE_PIER_HALF_WIDTH, lateral1: BRIDGE_PIER_HALF_WIDTH, bottom: groundUnder(a, b), top: girderBottom };
  };
  parts.push(abutment(x0, x0 + BRIDGE_ABUTMENT_M), abutment(x1 - BRIDGE_ABUTMENT_M, x1));
  // A pier each side of the water, clear of its gravel; the dry spans between them and the
  // abutments split evenly so none is longer than BRIDGE_SPAN_MAX_M.
  const keep = RIVER_GRAVEL_M + BRIDGE_PIER_CLEARANCE_M + BRIDGE_PIER_LENGTH / 2;
  const left = valley.channelX0 - keep;
  const right = valley.channelX1 + keep;
  const dry = (from: number, to: number): void => {
    const spans = Math.max(1, Math.ceil((to - from) / BRIDGE_SPAN_MAX_M));
    for (let i = 1; i < spans; i++) parts.push(pier(from + ((to - from) * i) / spans));
  };
  dry(x0 + BRIDGE_ABUTMENT_M, left);
  parts.push(pier(left), pier(right));
  dry(right, x1 - BRIDGE_ABUTMENT_M);
  return parts;
}

/**
 * The bridge parts in the chunk [start, end), chunk-local: the girder, walkway and railing
 * clipped to the chunk, and each pier and abutment in the chunk that owns its middle.
 * `features` must hold the line's features overlapping the range (default: looked up).
 */
export function generateBridgeParts(
  seed: number,
  start: number,
  end: number,
  features: readonly LineFeature[] = featuresIn(seed, start, end),
): BridgePart[] {
  const out: BridgePart[] = [];
  const chunk = { length: end - start };
  for (const f of features) {
    if (f.kind !== 'bridge') continue;
    for (const p of bridgeParts(seed, f)) {
      const x0 = p.x0 - start;
      const x1 = p.x1 - start;
      if (p.kind === 'pier' || p.kind === 'abutment') {
        if (ownsPoint(chunk, (x0 + x1) / 2)) out.push({ ...p, x0, x1 });
        continue;
      }
      const a = Math.max(x0, 0);
      const b = Math.min(x1, chunk.length);
      if (b > a) out.push({ ...p, x0: a, x1: b });
    }
  }
  return out;
}

/**
 * The parts of [from, to) not inside any of the valleys (world distances, sorted by start): the
 * ground a field strip may cover. Each part is [start, end) with start < end.
 */
export function landSpans(valleys: readonly { readonly start: number; readonly end: number }[], from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  let at = from;
  for (const v of valleys) {
    if (v.end <= at || v.start >= to) continue;
    if (v.start > at) out.push([at, v.start]);
    at = Math.max(at, v.end);
  }
  if (to > at) out.push([at, to]);
  return out;
}

/** Footprints of the bridges: every part's box (a railing's box holds its rails and posts). */
export const bridgeFootprints: FootprintSource = (chunk, out) => {
  for (const p of chunk.near.bridgeParts) {
    out.push({ source: 'near.bridgeParts', kind: `bridge-${p.kind}`, x0: p.x0, x1: p.x1, lateral0: p.lateral0, lateral1: p.lateral1, bottom: p.bottom, top: p.top });
  }
};

/**
 * Footprints of the river valleys: one box per valley in the chunk, from its lowest bed (under
 * the water at the line) up to the water's highest surface (where it runs over the far plain),
 * from under the track out to the tree line.
 */
export const riverFootprints: FootprintSource = (chunk, out) => {
  for (const v of chunk.middle.rivers) {
    const x0 = Math.max(v.x0, 0);
    const x1 = Math.min(v.x1, chunk.length);
    if (x1 <= x0) continue;
    out.push({
      source: 'middle.rivers',
      kind: 'river-valley',
      x0,
      x1,
      lateral0: RIVER_ROWS[0] ?? 0,
      lateral1: RIVER_REACH_M,
      bottom: waterHeight(v, 0) - RIVER_BED_BELOW_WATER_M,
      top: Math.max(0, RIVER_WATER_LIFT_M),
    });
  }
};
