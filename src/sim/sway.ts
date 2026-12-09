import {
  BOGIE_AXLE_SPACING,
  BOGIE_CENTRE_SPACING,
  BUMP_FALLOFF_M,
  BUMP_HEAVE_M,
  BUMP_PITCH_RAD,
  BUMP_RISE_M,
  RAIL_JOINT_SPACING,
  SEAT_AHEAD_OF_CENTRE,
  SWAY_HEAVE_M,
  SWAY_HEAVE_WAVELENGTH_M,
  SWAY_REFERENCE_SPEED,
  SWAY_ROLL_RAD,
  SWAY_ROLL_WAVELENGTH_M,
  SWAY_ROLL_WOBBLE_WAVELENGTH_M,
} from '../config';

// Carriage sway and the rail-joint bump, as pure functions of the ride's distance and speed.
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
}

export function createSwayPose(): SwayPose {
  return { roll: 0, pitch: 0, heave: 0 };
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

const TAU = Math.PI * 2;

/**
 * The carriage's pose at a ride distance and speed, written into `target` (no allocation).
 * `amount` scales everything: 1 is the full motion, 0 turns it off (reduced motion), whatever
 * the speed. At speed 0 the pose is at rest.
 */
export function swayPose(distance: number, speed: number, amount: number, target: SwayPose): SwayPose {
  const gain = swayGain(speed) * (Number.isFinite(amount) ? Math.max(amount, 0) : 0);
  if (gain === 0 || !Number.isFinite(distance)) {
    target.roll = 0;
    target.pitch = 0;
    target.heave = 0;
    return target;
  }
  const roll =
    0.7 * Math.sin((TAU * distance) / SWAY_ROLL_WAVELENGTH_M) +
    0.3 * Math.sin((TAU * distance) / SWAY_ROLL_WOBBLE_WAVELENGTH_M + 1.3);
  const heave = Math.sin((TAU * distance) / SWAY_HEAVE_WAVELENGTH_M + 0.7);
  // A wheel dropping over the joint gap jolts the body down, and dips the end it is under.
  target.roll = gain * SWAY_ROLL_RAD * roll;
  target.heave = gain * (SWAY_HEAVE_M * heave - BUMP_HEAVE_M * railJointBump(distance));
  target.pitch = -gain * BUMP_PITCH_RAD * railJointPitch(distance);
  return target;
}
