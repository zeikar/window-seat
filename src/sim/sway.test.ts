import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, RAIL_JOINT_SPACING, SWAY_REFERENCE_SPEED } from '../config';
import { Ride } from './Ride';
import { AXLE_OFFSETS, createSwayPose, railJointBump, swayGain, swayPose, type SwayPose } from './sway';

/** Felt as a knock: above this share of the nearest axle's full jolt. */
const KNOCK = 0.3;

/** The largest |roll|, |pitch| and |heave| over a stretch of line at a constant speed. */
function peak(speed: number, amount = 1): SwayPose {
  const pose = createSwayPose();
  const max = createSwayPose();
  for (let d = 0; d < 400; d += 0.05) {
    swayPose(d, speed, amount, pose);
    max.roll = Math.max(max.roll, Math.abs(pose.roll));
    max.pitch = Math.max(max.pitch, Math.abs(pose.pitch));
    max.heave = Math.max(max.heave, Math.abs(pose.heave));
  }
  return max;
}

/**
 * Ride from a standstill for `seconds` at a fixed dt, and return the ride distance of every
 * rail-joint knock: the first frame on which the knock felt at the seat rises above KNOCK of a
 * full jolt.
 */
function knockDistances(dt: number, seconds: number): number[] {
  const ride = new Ride({ speed: 0 });
  const knocks: number[] = [];
  let above = railJointBump(ride.distance) > KNOCK;
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    ride.update(dt);
    const now = railJointBump(ride.distance) > KNOCK;
    if (now && !above) knocks.push(ride.distance);
    above = now;
  }
  return knocks;
}

describe('sway', () => {
  it('is 0 at speed 0 and grows with speed', () => {
    expect(swayGain(0)).toBe(0);
    expect(peak(0)).toEqual({ roll: 0, pitch: 0, heave: 0 });
    const speeds = [2, 5, 10, CRUISE_SPEED, 25, 40];
    const peaks = speeds.map((s) => peak(s));
    for (let i = 1; i < peaks.length; i++) {
      const [a, b] = [peaks[i - 1]!, peaks[i]!];
      expect(b.roll, `roll at ${speeds[i]}`).toBeGreaterThan(a.roll);
      expect(b.pitch, `pitch at ${speeds[i]}`).toBeGreaterThan(a.pitch);
      expect(b.heave, `heave at ${speeds[i]}`).toBeGreaterThan(a.heave);
    }
    expect(swayGain(SWAY_REFERENCE_SPEED)).toBeCloseTo(1, 12);
    // Small: well under a degree of roll and a centimetre of heave at cruise.
    const cruise = peak(CRUISE_SPEED);
    expect(cruise.roll).toBeGreaterThan(0);
    expect(cruise.roll).toBeLessThan(Math.PI / 180);
    expect(cruise.heave).toBeLessThan(0.02);
  });

  it('gives zero offset at any speed when disabled', () => {
    for (const speed of [0, 1, CRUISE_SPEED, 30, 80]) {
      expect(peak(speed, 0), `speed ${speed}`).toEqual({ roll: 0, pitch: 0, heave: 0 });
    }
    // A partial amount scales the motion.
    const full = peak(CRUISE_SPEED, 1);
    const half = peak(CRUISE_SPEED, 0.5);
    expect(half.roll).toBeCloseTo(full.roll / 2, 12);
    expect(half.heave).toBeCloseTo(full.heave / 2, 12);
  });

  it('writes into its target without allocating, and is a pure function of distance', () => {
    const pose = createSwayPose();
    expect(swayPose(1234.5, CRUISE_SPEED, 1, pose)).toBe(pose);
    const again = swayPose(1234.5, CRUISE_SPEED, 1, createSwayPose());
    expect(again).toEqual(pose);
    // Far down the line (hours of riding), still finite and small.
    swayPose(3.6e6 + 0.37, CRUISE_SPEED, 1, pose);
    for (const v of Object.values(pose)) expect(Number.isFinite(v)).toBe(true);
    expect(Math.abs(pose.roll)).toBeLessThan(Math.PI / 180);
  });
});

describe('rail-joint bump', () => {
  it('repeats every rail length along the line', () => {
    for (const d of [0.1, 3.3, 7.77, 12.5, 19.9]) {
      expect(railJointBump(d + RAIL_JOINT_SPACING)).toBeCloseTo(railJointBump(d), 9);
      expect(railJointBump(d + 40 * RAIL_JOINT_SPACING)).toBeCloseTo(railJointBump(d), 9);
    }
  });

  it('knocks four times per rail: a pair for each bogie', () => {
    const knocks: number[] = [];
    let above = false;
    for (let d = 0; d < RAIL_JOINT_SPACING; d += 0.01) {
      const now = railJointBump(d) > KNOCK;
      if (now && !above) knocks.push(d);
      above = now;
    }
    expect(AXLE_OFFSETS).toHaveLength(4);
    expect(knocks).toHaveLength(4);
    // Each knock is an axle reaching a joint: just past distance + offset = a multiple of 25 m.
    const expected = AXLE_OFFSETS.map((o) => (((-o % RAIL_JOINT_SPACING) + RAIL_JOINT_SPACING) % RAIL_JOINT_SPACING)).sort(
      (a, b) => a - b,
    );
    knocks.forEach((k, i) => {
      expect(k - expected[i]!).toBeGreaterThan(0);
      expect(k - expected[i]!).toBeLessThan(0.2);
    });
  });

  it('follows distance, not wall time: the same knock positions at dt = 1/60 and 1/120', () => {
    // From a standstill, so the speed (and the time between knocks) changes throughout.
    const a = knockDistances(1 / 60, 20);
    const b = knockDistances(1 / 120, 20);
    expect(a.length).toBeGreaterThan(20);
    expect(b).toHaveLength(a.length);
    // Each knock is found within one frame's travel (< 0.3 m at these speeds) at either rate.
    a.forEach((d, i) => expect(Math.abs(d - b[i]!), `knock ${i}`).toBeLessThan(0.3));

    // At two very different constant speeds, the knocks fall on the same stretches of line.
    const at = (speed: number): number[] => {
      const knocks: number[] = [];
      let above = false;
      const dt = 1 / 120;
      for (let d = 0; d < 200; d += speed * dt) {
        const now = railJointBump(d) > KNOCK;
        if (now && !above) knocks.push(d);
        above = now;
      }
      return knocks;
    };
    const slow = at(5);
    const fast = at(25);
    expect(fast).toHaveLength(slow.length);
    fast.forEach((d, i) => expect(Math.abs(d - slow[i]!)).toBeLessThan(0.25));
  });

  it('is felt at the seat only when the train moves', () => {
    const pose = createSwayPose();
    // The knock's place on the line is where a jolt peaks; standing there, nothing moves.
    const knock = -AXLE_OFFSETS[1]! + RAIL_JOINT_SPACING + 0.3;
    expect(railJointBump(knock)).toBeGreaterThan(KNOCK);
    expect(swayPose(knock, 0, 1, pose)).toEqual({ roll: 0, pitch: 0, heave: 0 });
    expect(swayPose(knock, CRUISE_SPEED, 1, pose).heave).toBeLessThan(0);
  });
});
