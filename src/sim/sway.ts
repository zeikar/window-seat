import {
  BOGIE_AXLE_SPACING,
  BOGIE_CENTRE_SPACING,
  BUMP_FALLOFF_M,
  BUMP_HEAVE_M,
  BUMP_NOD_RAD,
  BUMP_PITCH_RAD,
  BUMP_RISE_M,
  RAIL_JOINT_SPACING,
  SEAT_AHEAD_OF_CENTRE,
  STRAP_DECAY_S,
  STRAP_KNOCK_RAD,
  STRAP_LAG_S,
  STRAP_PERIOD_S,
  STRAP_SWAY_ACROSS_RAD,
  STRAP_SWAY_ALONG_RAD,
  SWAY_HEAVE_M,
  SWAY_HEAVE_WAVELENGTH_M,
  SWAY_REFERENCE_SPEED,
  SWAY_ROLL_RAD,
  SWAY_ROLL_WAVELENGTH_M,
  SWAY_ROLL_WOBBLE_WAVELENGTH_M,
  TURNOUT_JOLT,
} from '../config';
import type { Strike } from '../world/loop';

// Carriage sway, the rail-joint bump and a turnout's, as pure functions of the ride's distance and speed.
//
// Everything is a function of the distance travelled, never of wall time: the phase of the sway
// and the place of every jolt come from where the train is on the line, so any frame rate
// samples the same motion, and a stopped train holds still. Speed sets only the amplitude.

/** The carriage body's offset from rest. */
export interface SwayPose {
  /** Roll about the line's axis (rad). */
  roll: number;
  /** Pitch about the lateral axis (rad), nose up positive. */
  pitch: number;
  /** Vertical offset (m). */
  heave: number;
  /**
   * The rail-joint knock's vertical nod of the view (rad), about the line's axis like the roll,
   * negative nodding down. It rocks the world outside against the interior.
   */
  nod: number;
  /** Sideways offset (m), towards the window positive: a turnout's nudge. */
  side: number;
}

export function createSwayPose(): SwayPose {
  return { roll: 0, pitch: 0, heave: 0, nod: 0, side: 0 };
}

/**
 * How strongly the carriage moves at a speed (m/s): 0 standing still, 1 at the reference
 * speed, and growing with speed, more slowly the faster it goes (it tends to 2).
 */
export function swayGain(speed: number): number {
  if (!(speed > 0)) return 0;
  const x = speed / SWAY_REFERENCE_SPEED;
  return (2 * x) / (1 + x);
}

/** One axle of the carriage: along-line offset ahead of the seat (m) and its jolt's weight. */
interface Axle {
  readonly offset: number;
  readonly weight: number;
}

/** The four axles, front bogie first; nearer the seat knocks harder. */
const AXLES: readonly Axle[] = (() => {
  const offsets = [1, -1].flatMap((bogie) =>
    [1, -1].map((axle) => (bogie * BOGIE_CENTRE_SPACING) / 2 + (axle * BOGIE_AXLE_SPACING) / 2 - SEAT_AHEAD_OF_CENTRE),
  );
  const raw = offsets.map((offset) => 1 / (1 + Math.abs(offset) / BUMP_FALLOFF_M));
  const max = Math.max(...raw);
  return offsets.map((offset, i) => ({ offset, weight: (raw[i] ?? 0) / max }));
})();

/** Along-line offsets of the axles ahead of the seat (m), front bogie first. */
export const AXLE_OFFSETS: readonly number[] = AXLES.map((a) => a.offset);
/** How hard each axle knocks at the seat, in the same order: 1 for the nearest. */
export const AXLE_WEIGHTS: readonly number[] = AXLES.map((a) => a.weight);

/** One axle's jolt, `distance` (m) past a joint: rises to 1 at BUMP_RISE_M, then dies away. */
function jolt(distance: number): number {
  const x = distance / BUMP_RISE_M;
  return x * Math.exp(1 - x);
}

/** Distance (m) past the last joint behind an along-line position: in [0, RAIL_JOINT_SPACING). */
function pastJoint(position: number): number {
  const u = position % RAIL_JOINT_SPACING;
  return u < 0 ? u + RAIL_JOINT_SPACING : u;
}

/**
 * The rail-joint knock felt at the seat, at a ride distance: the sum of every axle's jolt as it
 * crosses the joints laid every RAIL_JOINT_SPACING metres from distance 0. The two axles of a
 * bogie knock in a quick pair ("ta-tan"), the far bogie's pair follows, softer. 0 between
 * knocks, at most about 1; independent of speed and frame rate.
 */
export function railJointBump(distance: number): number {
  let sum = 0;
  for (const axle of AXLES) sum += axle.weight * jolt(pastJoint(distance + axle.offset));
  return sum;
}

/** Like {@link railJointBump}, but signed by bogie: the front bogie's knocks +, the rear's −. */
function railJointPitch(distance: number): number {
  let sum = 0;
  for (const axle of AXLES) {
    sum += Math.sign(axle.offset) * axle.weight * jolt(pastJoint(distance + axle.offset));
  }
  return sum;
}

/** Nothing lies in the track but its joints. */
const PLAIN: readonly Strike[] = [];

/** Beyond this many rises a jolt has died away. */
const JOLT_ENDS = 16;

/**
 * The knock of a turnout's strikes at the seat, against a joint's ({@link railJointBump}): the same axles, each jolting
 * as it passes one. `byBogie` signs it as {@link railJointPitch}.
 */
export function strikeBump(strikes: readonly Strike[], distance: number, byBogie = false): number {
  let sum = 0;
  for (let s = 0; s < strikes.length; s++) {
    const { kind, at } = strikes[s]!;
    for (let a = 0; a < AXLES.length; a++) {
      const { offset, weight } = AXLES[a]!;
      const past = distance + offset - at;
      if (past > 0 && past < JOLT_ENDS * BUMP_RISE_M) sum += TURNOUT_JOLT.knock[kind] * weight * jolt(past) * (byBogie ? Math.sign(offset) : 1);
    }
  }
  return sum;
}

/** How far the strikes nudge the body towards the window, 1 being the whole nudge of the nearest axle. */
export function strikeNudge(strikes: readonly Strike[], distance: number): number {
  const { lean, riseM } = TURNOUT_JOLT;
  let sum = 0;
  for (let s = 0; s < strikes.length; s++) {
    const { kind, at } = strikes[s]!;
    for (let a = 0; a < AXLES.length; a++) {
      const { offset, weight } = AXLES[a]!;
      const past = distance + offset - at;
      if (past > 0 && past < JOLT_ENDS * riseM) sum += lean[kind] * weight * jolt((past * BUMP_RISE_M) / riseM);
    }
  }
  return sum;
}

const TAU = Math.PI * 2;

/** The body roll's shape along the line: two incommensurate waves, within ±1. */
function rollShape(distance: number): number {
  return (
    0.7 * Math.sin((TAU * distance) / SWAY_ROLL_WAVELENGTH_M) +
    0.3 * Math.sin((TAU * distance) / SWAY_ROLL_WOBBLE_WAVELENGTH_M + 1.3)
  );
}

/** The sway's overall scale: speed gain times the motion amount (0 when either is off). */
function swayScale(speed: number, amount: number): number {
  return swayGain(speed) * (Number.isFinite(amount) ? Math.max(amount, 0) : 0);
}

/**
 * The carriage's pose at a ride distance and speed, written into `target` (no allocation).
 * `amount` scales everything: 1 is the full motion, 0 turns it off (reduced motion), whatever
 * the speed. At speed 0 the pose is at rest. `strikes` are those of the turnouts about (world/loop.ts).
 */
export function swayPose(distance: number, speed: number, amount: number, target: SwayPose, strikes: readonly Strike[] = PLAIN): SwayPose {
  const gain = swayScale(speed, amount);
  if (gain === 0 || !Number.isFinite(distance)) {
    target.roll = 0;
    target.pitch = 0;
    target.heave = 0;
    target.nod = 0;
    target.side = 0;
    return target;
  }
  const heave = Math.sin((TAU * distance) / SWAY_HEAVE_WAVELENGTH_M + 0.7);
  const bump = railJointBump(distance) + strikeBump(strikes, distance);
  const nudge = strikeNudge(strikes, distance);
  // A wheel dropping over the joint gap jolts the body down, dips the end it is under, and
  // nods the view down for a moment.
  target.roll = gain * (SWAY_ROLL_RAD * rollShape(distance) + TURNOUT_JOLT.rollRad * nudge);
  target.heave = gain * (SWAY_HEAVE_M * heave - BUMP_HEAVE_M * bump);
  target.pitch = -gain * BUMP_PITCH_RAD * (railJointPitch(distance) + strikeBump(strikes, distance, true));
  target.nod = -gain * BUMP_NOD_RAD * bump;
  target.side = gain * TURNOUT_JOLT.sideM * nudge;
  return target;
}

/** A hanging strap's swing from its rail, relative to the carriage body. */
export interface StrapSwing {
  /** About the line's axis (rad): towards (+) and away from the window. */
  across: number;
  /** About the lateral axis (rad): along the line, in the picture plane. */
  along: number;
}

export function createStrapSwing(): StrapSwing {
  return { across: 0, along: 0 };
}

/** Rail joints behind an axle summed into a strap's ring: older knocks have died away. */
const RING_JOINTS = 4;

/** A strap's ring `t` seconds after a knock: starts at 0, swings with `period`, dies away. */
function ring(t: number, period: number): number {
  return Math.exp(-t / STRAP_DECAY_S) * Math.sin((TAU * t) / period);
}

/**
 * The swing a rail-joint knock rings up in a strap (about ±1 at the nearest axle), at a ride
 * distance and speed (> 0): each axle's last few joints, timed by how long ago at this speed;
 * front-bogie knocks kick it one way, rear-bogie knocks the other.
 */
function knockRing(distance: number, speed: number, period: number): number {
  let sum = 0;
  for (const axle of AXLES) {
    const past = pastJoint(distance + axle.offset);
    let s = 0;
    for (let k = 0; k < RING_JOINTS; k++) s += ring((past + k * RAIL_JOINT_SPACING) / speed, period);
    sum += Math.sign(axle.offset) * axle.weight * s;
  }
  return sum;
}

/** How a turnout's nudges ring a strap across the car: each axle's, timed by how long ago at this speed (> 0). */
function nudgeRing(strikes: readonly Strike[], distance: number, speed: number, period: number): number {
  let sum = 0;
  for (let s = 0; s < strikes.length; s++) {
    const { kind, at } = strikes[s]!;
    for (let a = 0; a < AXLES.length; a++) {
      const { offset, weight } = AXLES[a]!;
      const past = distance + offset - at;
      if (past > 0) sum += TURNOUT_JOLT.lean[kind] * weight * ring(past / speed, period);
    }
  }
  return sum;
}

/** A per-strap fraction in [0, 1), so neighbouring straps never swing in step. */
function strapFraction(index: number): number {
  const x = Math.abs(index * 0.6180339887498949 + 0.31);
  return x - Math.floor(x);
}

/**
 * The swing of hanging strap `index` at a ride distance and speed, written into `target` (no
 * allocation). A pure function of (distance, speed, amount, index): each strap trails the
 * body's sway by a short pendulum lag (a little different per strap) and rings after every
 * rail-joint knock, and across the car after a turnout's nudge. Zero at speed 0 or with the motion off; small and bounded otherwise.
 */
export function strapSwing(
  distance: number,
  speed: number,
  amount: number,
  index: number,
  target: StrapSwing,
  strikes: readonly Strike[] = PLAIN,
): StrapSwing {
  const gain = swayScale(speed, amount);
  if (gain === 0 || !Number.isFinite(distance)) {
    target.across = 0;
    target.along = 0;
    return target;
  }
  const f = strapFraction(index);
  // The pendulum lags the body: it swings to where the body was a moment ago.
  const lagged = distance - speed * STRAP_LAG_S * (0.8 + 0.4 * f);
  const period = STRAP_PERIOD_S * (0.9 + 0.2 * f);
  // Hanging free, it swings against the body's roll.
  target.across = -gain * (STRAP_SWAY_ACROSS_RAD * rollShape(lagged) + TURNOUT_JOLT.strapRad * nudgeRing(strikes, distance, speed, period));
  target.along =
    gain *
    (STRAP_KNOCK_RAD * knockRing(distance, speed, period) +
      STRAP_SWAY_ALONG_RAD * Math.sin((TAU * lagged) / SWAY_ROLL_WOBBLE_WAVELENGTH_M + TAU * f));
  return target;
}
