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
  RIVER_LOOK,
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
 * Each river is its own by the seed (#197): bars of gravel that swell and thin along the water, now and then
 * a weir with white water under it, a dyke with a path on top, a road's bridge farther off. What lies and
 * grows there is world/riverside.ts's.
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
  /** The gravel bars' width before and after the water, at their fullest (m). */
  bars: readonly [number, number];
  /** How high a dyke stands along the valley before and after it (m; 0: none). */
  dykes: readonly [number, number];
  /** How far out a weir's crest is (m), and its drop; null where the river has none. */
  weir: { readonly lateral: number; readonly drop: number } | null;
  /** How far out a road crosses the valley on a bridge (m), or null. */
  road: number | null;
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

/** Steps of each valley side's smoothstep between its top and its foot. */
const SIDE_STEPS = 5;
/** Knots of one side of the valley: its dyke, its side, the floor, the bar of gravel and the water's bed. */
const SIDE_KNOTS = 6 + (SIDE_STEPS + 1) + 4;
/** Knots of the valley's polyline along the line at one lateral distance (see `valleyKnots`). */
export const VALLEY_KNOTS = 2 * SIDE_KNOTS;
/** Two knots at one place, where the surface changes its kind, stand this far apart (m). */
export const KNOT_GAP_M = 1e-3;
/** The bed lies this far below the water at its edge and once it is under it (m), so the water covers it cleanly. */
const RIVER_BED_BELOW_WATER_M = [0.03, 0.4] as const;
/** How far into the water the bed falls away (m), and how far the water's sheet runs on under the gravel, so their line is the ground's. */
const BED_FALL_M = 1.6;
export const WATER_LAP_M = 1.4;
/** Where a dyke has no height it lies this far under the land beside the valley (m). */
const DYKE_SUNK_M = 0.08;

/**
 * Lateral distances of the rows a renderer draws the valley at (`riverRow`): from under the far side of the
 * track out to RIVER_VALLEY_LEVEL_TO_M for the ground (VALLEY_ROWS of them), closer together where one looks
 * down on it, and on to RIVER_REACH_M for the water.
 */
export const RIVER_ROWS: readonly number[] = (() => {
  const rows = [-6, 0, 6, 10, 14, 17, 20, 24, 28, 33, 38, 44, 50, 58, 66, 75, 85, 95, 105, 120, 135, RIVER_VALLEY_LEVEL_TO_M];
  for (let l = RIVER_VALLEY_LEVEL_TO_M + 25; l <= RIVER_REACH_M; l += 25) rows.push(l);
  return Object.freeze(rows);
})();
/** How many of RIVER_ROWS the valley's ground is drawn at (those out to RIVER_VALLEY_LEVEL_TO_M). */
export const VALLEY_ROWS = RIVER_ROWS.filter((l) => l <= RIVER_VALLEY_LEVEL_TO_M).length;
/** The row that is a weir's crest, in the valleys that have one: those round it move with it. */
const WEIR_ROW = RIVER_ROWS.indexOf(50);

/** Lateral distance of row `r` in a valley: RIVER_ROWS, but with a weir's crest, its foot and the ends of what it changes each on a row. */
export function riverRow(valley: RiverValley, r: number): number {
  const { weir } = valley;
  if (weir) {
    if (r === WEIR_ROW - 2) return Math.max(weir.lateral - RIVER_LOOK.weir.foamM, RIVER_ROWS[WEIR_ROW - 3]! + 1);
    if (r === WEIR_ROW - 1) return weir.lateral - RIVER_LOOK.weir.runM;
    if (r === WEIR_ROW) return weir.lateral;
    if (r === WEIR_ROW + 1) return weir.lateral + 3;
  }
  return RIVER_ROWS[r] ?? 0;
}

const SALT_DEPTH = 0x9001;
const SALT_WIDTH = 0x9101;
const SALT_OFFSET = 0x9201;
const SALT_MEANDER = 0x9301;
const SALT_PHASE = 0x9401;
/** What the river has of its own: its bars, dykes, weir and road. */
const SALT_LOOK = 0x9501;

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
  const r = (n: number): number => hash01(seed, id, SALT_LOOK + n);
  const { barM, dyke, weir, road } = RIVER_LOOK;
  const between = ([low, high]: readonly [number, number], t: number): number => low + (high - low) * t;
  const dykeOf = (n: number): number => (r(n) < dyke.share ? between(dyke.heightM, r(n + 1)) : 0);
  return {
    id, x0: start, x1: end, channelX0, channelX1, depth, meander, phase: hash01(seed, id, SALT_PHASE) * Math.PI * 2,
    // One side's bar is wide, the other's narrower.
    bars: r(0) < 0.5 ? [between(barM, 0.55 + 0.45 * r(1)), between(barM, 0.6 * r(2))] : [between(barM, 0.6 * r(2)), between(barM, 0.55 + 0.45 * r(1))],
    dykes: [dykeOf(3), dykeOf(5)],
    weir: r(7) < weir.share ? { lateral: between(weir.at, r(8)), drop: between(weir.dropM, r(9)) } : null,
    road: r(10) < road.share ? between(road.at, r(11)) : null,
  };
}

/** How far beyond the valley's edges its ground reaches (m): a dyke's outer foot. */
export function valleyReach(valley: RiverValley, side: 0 | 1): number {
  return valley.dykes[side] > 0 ? RIVER_LOOK.dyke.footM : 0;
}

/** How high a dyke stands at a lateral distance, as a share of its height. */
function dykeShare(lateral: number): number {
  const { from, to } = RIVER_LOOK.dyke;
  return smoothstep(from[0], from[1], lateral) * (1 - smoothstep(to[0], to[1], lateral));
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

/** Height of the valley floor above the datum at a lateral distance (m, negative below): the banks of a weir's pool stand over it. */
export function floorHeight(valley: RiverValley, lateral: number): number {
  const level = valleyLevel(lateral);
  const floor = -valley.depth * level;
  return valley.weir ? Math.max(floor, waterHeight(valley, lateral) + 0.35 * level - RIVER_WATER_LIFT_M * (1 - level)) : floor;
}

function openWater(valley: RiverValley, lateral: number): number {
  const level = valleyLevel(lateral);
  return level * (-valley.depth - RIVER_WATER_BELOW_FLOOR_M) + (1 - level) * RIVER_WATER_LIFT_M;
}

/** Height of the water's surface above the datum at a lateral distance (m): behind a weir it lies level till the valley has risen to it. */
export function waterHeight(valley: RiverValley, lateral: number): number {
  const open = openWater(valley, lateral);
  const { weir } = valley;
  if (!weir) return open;
  const up = Math.min(Math.max((lateral - weir.lateral) / RIVER_LOOK.weir.runM + 1, 0), 1);
  return up > 0 ? open + up * Math.max(openWater(valley, weir.lateral) + weir.drop - open, 0) : open;
}

/** Two waves along the river, −1 to 1, each side's its own. */
const uneven = (valley: RiverValley, side: number, lateral: number): number =>
  0.6 * Math.sin(lateral / 11 + valley.phase * 3 + side * 2.4) + 0.4 * Math.sin(lateral / 4.6 + valley.phase * 7 + side * 1.1);

/** How white the water runs (0–1) at a lateral distance: over a weir and below it, and where it breaks over the stones between two pools. */
export function whiteWater(valley: RiverValley, lateral: number): number {
  const riffle = 0.5 * smoothstep(0.35, 0.9, Math.sin(lateral / 9.5 + valley.phase * 5));
  if (!valley.weir) return riffle;
  const { foamM, runM } = RIVER_LOOK.weir;
  const below = valley.weir.lateral - lateral;
  if (below < -0.01) return 0;
  return below <= runM + 0.01 ? 1 : Math.max(riffle * smoothstep(foamM, 2 * foamM, below), 0.9 * (1 - smoothstep(runM, foamM, below)));
}

/** The gravel's edge before (`side` 0) or after the water at a lateral distance: how wide the bar is there (m). */
export function barWidth(valley: RiverValley, side: 0 | 1, lateral: number): number {
  const [e0, e1] = channelEdges(valley, lateral);
  const room = side === 0 ? e0 - valley.x0 - RIVER_VALLEY_SIDE_M : valley.x1 - RIVER_VALLEY_SIDE_M - e1;
  return Math.max(Math.min(valley.bars[side] * (1 - RIVER_LOOK.uneven * (0.5 + 0.5 * uneven(valley, side + 2, lateral))), room - 0.6), RIVER_GRAVEL_M * 0.6);
}

/** What the valley's ground is at a knot: grass from the land's edge in (`edge`: how far, m), or the floor's, grass and gravel by which side of their border it is (`edge`: m, gravel above 0). */
export const KNOT_GRASS = 0;
export const KNOT_FLOOR = 1;

/** One row of the valley's ground: its knots' places along the line, heights, kinds, edges, and how far each is from the water (m, below 0 under it). */
export interface ValleyRow {
  readonly x: Float64Array;
  readonly height: Float64Array;
  readonly kind: Float64Array;
  readonly edge: Float64Array;
  readonly dry: Float64Array;
}
export const valleyRow = (): ValleyRow => ({ x: new Float64Array(VALLEY_KNOTS), height: new Float64Array(VALLEY_KNOTS), kind: new Float64Array(VALLEY_KNOTS), edge: new Float64Array(VALLEY_KNOTS), dry: new Float64Array(VALLEY_KNOTS) });

/**
 * The valley's surface along the line at a lateral distance, as VALLEY_KNOTS knots in order of `x`: over
 * the dyke with its path, down the side, the floor, the bar of gravel, the channel's bed under the water, and
 * back up. Writes them into `out`; allocates nothing.
 */
export function valleyKnots(valley: RiverValley, lateral: number, out: ValleyRow): void {
  const floor = floorHeight(valley, lateral);
  const water = waterHeight(valley, lateral);
  const [e0, e1] = channelEdges(valley, lateral);
  const { footM, crestM } = RIVER_LOOK.dyke;
  for (const side of [0, 1] as const) {
    const sign = side === 0 ? 1 : -1;
    const from = side === 0 ? valley.x0 : valley.x1;
    const shore = side === 0 ? e0 : e1;
    const bar = barWidth(valley, side, lateral);
    const reach = valleyReach(valley, side);
    const share = dykeShare(lateral);
    const top = valley.dykes[side] * share;
    const low = -DYKE_SUNK_M * (1 - Math.min(share * 6, 1));
    let k = 0;
    // `into`: metres from the valley's edge in.
    const put = (into: number, height: number, kind: number, edge: number, dry = 99): void => {
      const at = side === 0 ? k : VALLEY_KNOTS - 1 - k;
      out.x[at] = from + sign * (into + k * KNOT_GAP_M);
      out.height[at] = height;
      out.kind[at] = kind;
      out.edge[at] = edge;
      out.dry[at] = dry;
      k++;
    };
    if (reach > 0) {
      const middle = (crestM[0] + crestM[1]) / 2;
      put(-footM, low, KNOT_GRASS, 0);
      put(-crestM[0], top + low, KNOT_GRASS, footM - crestM[0]);
      put(-crestM[0], top + low, KNOT_FLOOR, -0.35);
      put(-middle, top + low + 0.03 * share, KNOT_FLOOR, 0.75);
      put(-crestM[1], top + low, KNOT_FLOOR, -0.35);
      put(-crestM[1], top + low, KNOT_GRASS, footM - crestM[1]);
    } else {
      for (let i = 0; i < 6; i++) put(0, 0, KNOT_GRASS, 0);
    }
    const start = reach > 0 ? top * 0.55 + low : 0;
    for (let i = 0; i <= SIDE_STEPS; i++) {
      const t = i / SIDE_STEPS;
      put(RIVER_VALLEY_SIDE_M * t, start + (floor - start) * smoothstep(0, 1, t), KNOT_GRASS, reach + RIVER_VALLEY_SIDE_M * t);
    }
    const width = Math.abs(shore - from);
    put(RIVER_VALLEY_SIDE_M, floor, KNOT_FLOOR, bar - (width - RIVER_VALLEY_SIDE_M), width - RIVER_VALLEY_SIDE_M);
    put(width - bar, floor, KNOT_FLOOR, 0, bar);
    put(width, water - RIVER_BED_BELOW_WATER_M[0], KNOT_FLOOR, bar, 0);
    put(width + BED_FALL_M, water - RIVER_BED_BELOW_WATER_M[1], KNOT_FLOOR, bar + BED_FALL_M, -BED_FALL_M);
  }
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

const scratch = valleyRow();

/** Height of the valley's ground at (x, lateral) in the valley's frame (m): 0 outside its extent. */
export function valleyHeight(valley: RiverValley, x: number, lateral: number): number {
  if (x <= valley.x0 - valleyReach(valley, 0) || x >= valley.x1 + valleyReach(valley, 1)) return 0;
  valleyKnots(valley, lateral, scratch);
  return interpolateKnots(scratch.x, scratch.height, x);
}

/** The water's edges along the line at a lateral distance, in the valley's frame: beyond the bridge they stray, each by itself. */
export function channelEdges(valley: RiverValley, lateral: number): [number, number] {
  const swing = meanderOffset(valley, lateral);
  const stray = RIVER_LOOK.strayM * smoothstep(8, 26, lateral);
  // Never past the foot of the valley's side.
  const e0 = Math.max(valley.channelX0 + swing - stray * uneven(valley, 0, lateral), valley.x0 + RIVER_BRIDGE_MARGIN_M - RIVER_BANK_MARGIN_M);
  const e1 = Math.min(valley.channelX1 + swing + stray * uneven(valley, 1, lateral), valley.x1 - RIVER_BRIDGE_MARGIN_M + RIVER_BANK_MARGIN_M);
  return [e0, e1];
}

/**
 * Every river valley overlapping [start, end) for a seed, its dykes with it, in the frame of a chunk
 * starting at `start`.
 */
export function generateRivers(seed: number, start: number, end: number): RiverValley[] {
  const out: RiverValley[] = [];
  const reach = RIVER_LOOK.dyke.footM;
  for (const f of featuresIn(seed, start - reach, end + reach)) {
    if (f.kind !== 'bridge') continue;
    const valley = riverValley(seed, f);
    if (valley.x0 - valleyReach(valley, 0) < end && valley.x1 + valleyReach(valley, 1) > start) out.push(valleyInChunk(valley, start));
  }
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
      bottom: waterHeight(v, 0) - RIVER_BED_BELOW_WATER_M[1],
      top: Math.max(0, RIVER_WATER_LIFT_M),
    });
  }
};
