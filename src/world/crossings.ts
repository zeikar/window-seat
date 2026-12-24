import {
  CROSSING_ARM_RADIUS,
  CROSSING_ARM_TIP_INSET_M,
  CROSSING_ARM_UP_DEG,
  CROSSING_BARRIER_LATERAL,
  CROSSING_BARRIER_OFFSET_M,
  CROSSING_BARRIER_PIVOT_HEIGHT,
  CROSSING_BLINK_PERIOD_S,
  CROSSING_CAR,
  CROSSING_DECK_DEPTH_M,
  CROSSING_HOOD_DEPTH_M,
  CROSSING_HORN_HEIGHT,
  CROSSING_HORN_RADIUS,
  CROSSING_LAMP_HALF_SPACING,
  CROSSING_LAMP_PLATE_RADIUS,
  CROSSING_LOWER_END_M,
  CROSSING_LOWER_START_M,
  CROSSING_MACHINE_LATERAL,
  CROSSING_POST_LATERAL,
  CROSSING_POST_OFFSET_M,
  CROSSING_RAISE_M,
  CROSSING_RAMP_RUN_M,
  CROSSING_ROAD_LIFT_M,
  CROSSING_ROAD_OUTER_M,
  CROSSING_ROAD_WIDTH_M,
  CROSSING_SIGN_ANGLE_DEG,
  CROSSING_SIGN_HEIGHT,
  CROSSING_SIGN_LENGTH,
  CROSSING_SIGN_WIDTH,
  CROSSING_TRAIN_REACH_M,
  CROSSING_WARNING_M,
  EMBANKMENT_CREST_HALF_WIDTH,
} from '../config';
import { hash01 } from '../sim/random';
import type { Footprint, FootprintSource } from './gauge';
import { ownsPoint, type ChunkFeature } from './line';
import { trackCentreline } from './track';
import { vehicleLook, vehicleSize, type VehicleLook } from './vehicles';

/*
 * Level crossings: where a crossing's road, signal post and barrier stand (config.ts, "Level
 * crossings"), and what its lights and barrier do as the train passes. Pure; no Three.js.
 *
 * A crossing's road runs straight out from the line on the window side, across the track flush
 * with the rail top, down a ramp off the embankment and on across the fields. Its signal post
 * (two red lamps under the black-and-yellow crossing sign) and barrier stand by the road at the
 * fence line, on the road's −x side (its screen-right edge, the world being mirrored), where the
 * window shows them; the generator already leaves the fence open and the
 * utility poles clear across the crossing's extent.
 *
 * At about half of the crossings a small truck or car waits behind the barrier as the train passes
 * (crossingCar): it stands there whenever the crossing can be seen, on the left half of the road.
 */

/** The signal post and barrier of one crossing, along-line positions in the frame of the road edges given. */
export interface CrossingSignal {
  /** The road's centre: the crossing's single point, which its lights and barrier answer to. */
  centreX: number;
  /** The signal post (the lamps and the crossing sign on it). */
  postX: number;
  postLateral: number;
  /** The barrier: its arm's pivot, the arm's lateral, and where its tip reaches when it is down. */
  pivotX: number;
  armLateral: number;
  tipX: number;
}

/** The car waiting behind a crossing's barrier, facing the track: its middle, and its half width and length. */
export interface CrossingCar {
  readonly look: VehicleLook;
  readonly x: number;
  readonly lateral: number;
  readonly halfWidth: number;
  readonly halfLength: number;
  readonly height: number;
}

/** One crossing as a chunk description holds it (`near.crossings`). */
export interface CrossingLayout {
  /** The crossing's feature id (world/line.ts). */
  id: number;
  /** The road's edges along the line, chunk-local and unclipped: draw what lies in [0, length). */
  roadX0: number;
  roadX1: number;
  /** The signal post and barrier, only in the chunk that owns the road centre (`ownsPoint`); else null. */
  signal: CrossingSignal | null;
  /** The car waiting there, in the same chunk, or null for none. */
  car: CrossingCar | null;
}

/** The arm's length from its pivot to its tip (m). */
export const CROSSING_ARM_LENGTH =
  CROSSING_ROAD_WIDTH_M + CROSSING_POST_OFFSET_M - CROSSING_BARRIER_OFFSET_M - CROSSING_ARM_TIP_INSET_M;

/** Along-line offsets of the two lamps' centres from the post (m): lamp 0 on the road's side (+x), lamp 1 beyond. */
export const CROSSING_LAMP_OFFSETS: readonly [number, number] = [CROSSING_LAMP_HALF_SPACING, -CROSSING_LAMP_HALF_SPACING];

/**
 * Where a crossing's signal post and barrier stand, given its road's edges along the line (any
 * frame): the post CROSSING_POST_OFFSET_M beyond the road's −x edge, the barrier's pivot beside
 * it towards the road, and the arm reaching across the road towards +x. The world is drawn
 * mirrored (config.ts, TRAVEL_SCREEN_X), so the post stands at the road's screen-right edge: on
 * the left of road traffic coming towards the track, as Japan drives.
 */
export function crossingSignal(roadX0: number, roadX1: number): CrossingSignal {
  const postX = roadX0 - CROSSING_POST_OFFSET_M;
  const pivotX = postX + CROSSING_BARRIER_OFFSET_M;
  return {
    centreX: (roadX0 + roadX1) / 2,
    postX,
    postLateral: CROSSING_POST_LATERAL,
    pivotX,
    armLateral: CROSSING_BARRIER_LATERAL,
    tipX: pivotX + CROSSING_ARM_LENGTH,
  };
}

/** Such that seed 7's first crossing, whose lamps the e2e tests look at against the road, has none. */
const SALT_CAR = 0x7ca2;

/** The car that waits at crossing `id` (its feature's number), if one does, given its road's −x edge (any frame). Pure. */
export function crossingCar(seed: number, id: number, roadX0: number): CrossingCar | null {
  if (hash01(seed, id, SALT_CAR) >= CROSSING_CAR.share) return null;
  const look = vehicleLook(hash01(seed, id, SALT_CAR + 1));
  const { length, width, height } = vehicleSize(look);
  return { look, x: roadX0 + CROSSING_CAR.acrossM, lateral: CROSSING_CAR.frontM + length / 2, halfWidth: width / 2, halfLength: length / 2, height };
}

/**
 * The crossings of a chunk, from its features: one per crossing whose road overlaps
 * [0, length), with its signal, and the car that waits there, where the chunk owns the road centre.
 */
export function crossingLayouts(seed: number, features: readonly ChunkFeature[], length: number): CrossingLayout[] {
  const out: CrossingLayout[] = [];
  for (const f of features) {
    if (f.kind !== 'crossing' || f.roadX1 <= 0 || f.roadX0 >= length) continue;
    const owned = ownsPoint({ length }, (f.roadX0 + f.roadX1) / 2);
    out.push({ id: f.id, roadX0: f.roadX0, roadX1: f.roadX1, signal: owned ? crossingSignal(f.roadX0, f.roadX1) : null, car: owned ? crossingCar(seed, f.id, f.roadX0) : null });
  }
  return out;
}

/**
 * The road's surface height above the ground datum at a lateral (m): the rail top across the
 * embankment's crest, down the ramp, then just above the ground out to CROSSING_ROAD_OUTER_M.
 */
export function crossingRoadHeight(lateral: number): number {
  const rail = trackCentreline(0).height;
  const crest = EMBANKMENT_CREST_HALF_WIDTH;
  if (lateral <= crest) return rail;
  if (lateral >= crest + CROSSING_RAMP_RUN_M) return CROSSING_ROAD_LIFT_M;
  return rail + ((lateral - crest) / CROSSING_RAMP_RUN_M) * (CROSSING_ROAD_LIFT_M - rail);
}

/** Where the road starts across the line (the embankment crest's far edge) and ends (m, lateral). */
export const CROSSING_ROAD_INNER = -EMBANKMENT_CREST_HALF_WIDTH;

/** Half the post assembly's reach along the line: the lamps' backplates or the sign's boards (m). */
const SIGN_HALF_SPAN = (CROSSING_SIGN_LENGTH / 2) * Math.cos((CROSSING_SIGN_ANGLE_DEG * Math.PI) / 180) + CROSSING_SIGN_WIDTH;
const POST_HALF_SPAN = Math.max(CROSSING_LAMP_HALF_SPACING + CROSSING_LAMP_PLATE_RADIUS, SIGN_HALF_SPAN);
/** The post assembly's reach across the line, either side of the post: its lamps' hoods (m). */
const POST_HALF_DEPTH = CROSSING_HOOD_DEPTH_M + 0.06;
/** The barrier's machine: half its size along and across the line, and its height (m). */
export const CROSSING_MACHINE_HALF_SIZE = 0.16;
export const CROSSING_MACHINE_HEIGHT = CROSSING_BARRIER_PIVOT_HEIGHT + 0.12;
/** The counterweight beyond the pivot (m). */
export const CROSSING_COUNTERWEIGHT_M = 0.5;

/** Footprints of every crossing in a chunk: the road (its deck on the track bed), the signal post, the barrier and the car waiting there. */
export const crossingFootprints: FootprintSource = (chunk, out) => {
  const source = 'near.crossings';
  const crest = EMBANKMENT_CREST_HALF_WIDTH;
  for (const c of chunk.near.crossings) {
    const x0 = Math.max(c.roadX0, 0);
    const x1 = Math.min(c.roadX1, chunk.length);
    const rail = trackCentreline(chunk.start + x0).height;
    const road = (kind: string, lateral0: number, lateral1: number, bottom: number, top: number, onTrackBed?: boolean): Footprint => ({
      source,
      kind,
      x0,
      x1,
      lateral0,
      lateral1,
      bottom,
      top,
      ...(onTrackBed ? { onTrackBed } : {}),
    });
    if (x1 > x0) {
      out.push(road('crossing-deck', -crest, crest, rail - CROSSING_DECK_DEPTH_M, rail, true));
      out.push(road('crossing-ramp', crest, crest + CROSSING_RAMP_RUN_M, 0, rail));
      out.push(road('crossing-road', crest + CROSSING_RAMP_RUN_M, CROSSING_ROAD_OUTER_M, 0, CROSSING_ROAD_LIFT_M));
    }
    if (c.car) {
      const { x, lateral, halfWidth, halfLength, height } = c.car;
      out.push({ source, kind: 'crossing-car', x0: x - halfWidth, x1: x + halfWidth, lateral0: lateral - halfLength, lateral1: lateral + halfLength, bottom: CROSSING_ROAD_LIFT_M, top: CROSSING_ROAD_LIFT_M + height });
    }
    const s = c.signal;
    if (!s) continue;
    out.push({
      source,
      kind: 'crossing-signal',
      x0: s.postX - POST_HALF_SPAN,
      x1: s.postX + POST_HALF_SPAN,
      lateral0: s.postLateral - POST_HALF_DEPTH,
      lateral1: s.postLateral + POST_HALF_DEPTH,
      bottom: 0,
      top: Math.max(CROSSING_HORN_HEIGHT + CROSSING_HORN_RADIUS, crossingSignTop()),
    });
    out.push({
      source,
      kind: 'crossing-barrier-machine',
      x0: s.pivotX - CROSSING_MACHINE_HALF_SIZE,
      x1: s.pivotX + CROSSING_MACHINE_HALF_SIZE,
      lateral0: CROSSING_MACHINE_LATERAL - CROSSING_MACHINE_HALF_SIZE,
      lateral1: CROSSING_MACHINE_LATERAL + CROSSING_MACHINE_HALF_SIZE,
      bottom: 0,
      top: CROSSING_MACHINE_HEIGHT,
    });
    // The arm sweeps from level, across the road (+x), up to nearly upright, its counterweight
    // behind the pivot (−x): the box round both.
    const up = (CROSSING_ARM_UP_DEG * Math.PI) / 180;
    const reach = CROSSING_ARM_LENGTH + CROSSING_ARM_RADIUS;
    out.push({
      source,
      kind: 'crossing-barrier-arm',
      x0: s.pivotX - CROSSING_COUNTERWEIGHT_M - CROSSING_ARM_RADIUS,
      x1: s.tipX + CROSSING_ARM_RADIUS,
      lateral0: s.armLateral - CROSSING_ARM_RADIUS,
      lateral1: s.armLateral + CROSSING_ARM_RADIUS,
      bottom: CROSSING_BARRIER_PIVOT_HEIGHT - CROSSING_COUNTERWEIGHT_M * Math.sin(up) - CROSSING_ARM_RADIUS,
      top: CROSSING_BARRIER_PIVOT_HEIGHT + reach * Math.sin(up),
    });
  }
};

/** The top of the crossing sign's boards above the ground (m). */
function crossingSignTop(): number {
  const a = (CROSSING_SIGN_ANGLE_DEG * Math.PI) / 180;
  return CROSSING_SIGN_HEIGHT + (CROSSING_SIGN_LENGTH / 2) * Math.sin(a) + (CROSSING_SIGN_WIDTH / 2) * Math.cos(a);
}

/** What a crossing's lights and barrier show. */
export interface CrossingState {
  /** Whether the lights are on: from CROSSING_WARNING_M before the train's front until its rear has cleared the road. */
  active: boolean;
  /** The lit lamp, 0 or 1 (CROSSING_LAMP_OFFSETS), or -1 while the lights are off. Never both. */
  lamp: number;
  /** How far the barrier is down: 1 down across the road, 0 up. */
  down: number;
}

/** A state to pass to {@link crossingState} as `out`, so a per-frame caller allocates nothing. */
export function createCrossingState(): CrossingState {
  return { active: false, lamp: -1, down: 0 };
}

const HALF_PERIOD_S = CROSSING_BLINK_PERIOD_S / 2;
/**
 * Ride time is summed frame by frame, so at a half-period boundary it may land a rounding
 * error either side of it, differently at 60 Hz and 120 Hz; the phase snaps across a boundary
 * within this many half-periods, so both rates switch on the same frame.
 */
const PHASE_SNAP = 1e-6;

function smoothstep(t: number): number {
  const c = Math.min(Math.max(t, 0), 1);
  return c * c * (3 - 2 * c);
}

/**
 * The state of a crossing whose road centre is at world distance `crossingX` (m), with the
 * train's seat at `trainDistance` (m) after `time` seconds of ride time (LayerFrame.time: it
 * stops while paused or frozen). Pure: the same inputs give the same state, whatever the frame
 * rate that led there. Writes into `out` and returns it.
 *
 * - The lights come on when the train's front is CROSSING_WARNING_M from the crossing and go off
 *   once its rear has cleared the road; the train reaches CROSSING_TRAIN_REACH_M either side of
 *   the seat.
 * - The two lamps take turns, each lit for half of CROSSING_BLINK_PERIOD_S, never both.
 * - The barrier lowers as the front comes from CROSSING_LOWER_START_M to CROSSING_LOWER_END_M
 *   before the crossing, so it is down well before the front reaches the road, stays down for
 *   the whole passage, and rises over the CROSSING_RAISE_M after the rear has cleared it.
 */
export function crossingState(
  crossingX: number,
  trainDistance: number,
  time: number,
  out: CrossingState = createCrossingState(),
): CrossingState {
  const approach = crossingX - (trainDistance + CROSSING_TRAIN_REACH_M);
  const cleared = trainDistance - CROSSING_TRAIN_REACH_M - (crossingX + CROSSING_ROAD_WIDTH_M / 2);
  out.active = approach <= CROSSING_WARNING_M && cleared < 0;
  if (out.active) {
    const n = Math.floor(time / HALF_PERIOD_S + PHASE_SNAP);
    out.lamp = ((n % 2) + 2) % 2;
  } else {
    out.lamp = -1;
  }
  if (cleared >= 0) out.down = 1 - smoothstep(cleared / CROSSING_RAISE_M);
  else out.down = smoothstep((CROSSING_LOWER_START_M - approach) / (CROSSING_LOWER_START_M - CROSSING_LOWER_END_M));
  return out;
}
