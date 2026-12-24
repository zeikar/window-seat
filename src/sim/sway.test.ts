import { describe, expect, it } from 'vitest';
import { BUMP_NOD_RAD, CRUISE_SPEED, RAIL_JOINT_SPACING, SWAY_REFERENCE_SPEED, TURNOUT_JOLT } from '../config';
import type { Strike } from '../world/loop';
import { Ride } from './Ride';
import {
  AXLE_OFFSETS,
  createStrapSwing,
  createSwayPose,
  railJointBump,
  strapSwing,
  strikeBump,
  strikeNudge,
  swayGain,
  swayPose,
  type SwayPose,
} from './sway';

const REST: SwayPose = { roll: 0, pitch: 0, heave: 0, nod: 0, side: 0 };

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
    max.nod = Math.max(max.nod, Math.abs(pose.nod));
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
    expect(peak(0)).toEqual(REST);
    const speeds = [2, 5, 10, CRUISE_SPEED, 25, 40];
    const peaks = speeds.map((s) => peak(s));
    for (let i = 1; i < peaks.length; i++) {
      const [a, b] = [peaks[i - 1]!, peaks[i]!];
      expect(b.roll, `roll at ${speeds[i]}`).toBeGreaterThan(a.roll);
      expect(b.pitch, `pitch at ${speeds[i]}`).toBeGreaterThan(a.pitch);
      expect(b.heave, `heave at ${speeds[i]}`).toBeGreaterThan(a.heave);
      expect(b.nod, `nod at ${speeds[i]}`).toBeGreaterThan(a.nod);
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
      expect(peak(speed, 0), `speed ${speed}`).toEqual(REST);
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
    // Each knock is an axle reaching a joint: just past distance + offset = a multiple of the rail's length.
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
    expect(swayPose(knock, 0, 1, pose)).toEqual(REST);
    expect(swayPose(knock, CRUISE_SPEED, 1, pose).heave).toBeLessThan(0);
    // ... and it nods the view down, by a fraction of a degree.
    expect(pose.nod).toBeLessThan(0);
    expect(-pose.nod).toBeGreaterThan(0.5 * BUMP_NOD_RAD);
    expect(-pose.nod).toBeLessThan(0.25 * (Math.PI / 180));
    // Between knocks, there is no nod.
    const between = -AXLE_OFFSETS[1]! + RAIL_JOINT_SPACING - 3;
    expect(railJointBump(between)).toBeLessThan(0.05);
    expect(Math.abs(swayPose(between, CRUISE_SPEED, 1, pose).nod)).toBeLessThan(0.05 * BUMP_NOD_RAD);
  });
});

describe('a turnout’s jolts', () => {
  // Clear of every joint by more than a car's length, so that nothing but the turnout is felt.
  const STRIKES: readonly Strike[] = [
    { kind: 'blades', at: 1020 },
    { kind: 'frog', at: 1030 },
  ];
  const SLOW = 33 / 3.6;
  const over = (strikes: readonly Strike[] | undefined, visit: (pose: SwayPose, d: number) => void, speed = SLOW, amount = 1): void => {
    for (let d = 1000; d < 1060; d += 0.02) visit(swayPose(d, speed, amount, createSwayPose(), strikes), d);
  };

  it('are smaller than a joint’s, and a nudge to the side as well', () => {
    let joint = 0;
    for (let d = 0; d < RAIL_JOINT_SPACING; d += 0.01) joint = Math.max(joint, railJointBump(d));
    let [knock, towards, back] = [0, 0, 0];
    for (let d = 1000; d < 1060; d += 0.01) {
      knock = Math.max(knock, strikeBump(STRIKES, d));
      towards = Math.max(towards, strikeNudge(STRIKES, d));
      back = Math.min(back, strikeNudge(STRIKES, d));
    }
    expect(knock).toBeGreaterThan(0.3 * joint);
    expect(knock).toBeLessThan(0.7 * joint);
    // Towards the window over the blades, and back over the frog.
    expect(towards).toBeGreaterThan(0.2);
    expect(back).toBeLessThan(-0.4);
    over(STRIKES, ({ side }) => expect(Math.abs(side)).toBeLessThan(TURNOUT_JOLT.sideM));
  });

  it('fall as each axle passes, and leave the train as it was', () => {
    for (const { at } of STRIKES) {
      for (const offset of AXLE_OFFSETS) expect(strikeBump(STRIKES, at - offset + 0.3)).toBeGreaterThan(strikeBump(STRIKES, at - offset - 0.01));
    }
    const first = Math.min(...STRIKES.map(({ at }) => at)) - Math.max(...AXLE_OFFSETS);
    const last = Math.max(...STRIKES.map(({ at }) => at)) - Math.min(...AXLE_OFFSETS);
    for (const d of [first - 0.01, last + 20]) {
      expect(strikeBump(STRIKES, d)).toBe(0);
      expect(strikeNudge(STRIKES, d)).toBe(0);
      expect(swayPose(d, SLOW, 1, createSwayPose(), STRIKES)).toEqual(swayPose(d, SLOW, 1, createSwayPose()));
    }
  });

  it('are none on plain track, standing, or with reduced motion', () => {
    over(undefined, ({ side }) => expect(side).toBe(0));
    over(STRIKES, (pose) => expect(pose).toEqual(REST), 0);
    over(STRIKES, (pose) => expect(pose).toEqual(REST), SLOW, 0);
    for (let d = 1000; d < 1060; d += 0.5) {
      expect(strapSwing(d, 0, 1, 2, createStrapSwing(), STRIKES)).toEqual({ across: 0, along: 0 });
      expect(strapSwing(d, SLOW, 0, 2, createStrapSwing(), STRIKES)).toEqual({ across: 0, along: 0 });
    }
  });

  it('swing the straps across the car, no further than the sway itself does', () => {
    let most = 0;
    for (let d = 1000; d < 1100; d += 0.1) {
      const plain = strapSwing(d, SLOW, 1, 3, createStrapSwing());
      const swung = strapSwing(d, SLOW, 1, 3, createStrapSwing(), STRIKES);
      expect(swung.along).toBe(plain.along);
      most = Math.max(most, Math.abs(swung.across - plain.across));
    }
    expect(most).toBeGreaterThan(0.1 * (Math.PI / 180));
    expect(most).toBeLessThan(1 * (Math.PI / 180));
  });
});

describe('strap swing', () => {
  const DEG = Math.PI / 180;

  it('is zero at rest and with the motion off, for every strap', () => {
    const swing = createStrapSwing();
    for (let i = 0; i < 15; i++) {
      for (let d = 0; d < 300; d += 1.7) {
        expect(strapSwing(d, 0, 1, i, swing)).toEqual({ across: 0, along: 0 });
        expect(strapSwing(d, CRUISE_SPEED, 0, i, swing)).toEqual({ across: 0, along: 0 });
      }
    }
  });

  it('swings within a few degrees at any speed, more at speed', () => {
    const swing = createStrapSwing();
    const peakAt = (speed: number) => {
      let peak = 0;
      for (let i = 0; i < 15; i++) {
        for (let d = 0; d < 500; d += 0.11) {
          strapSwing(d, speed, 1, i, swing);
          expect(Number.isFinite(swing.across) && Number.isFinite(swing.along)).toBe(true);
          peak = Math.max(peak, Math.abs(swing.across), Math.abs(swing.along));
        }
      }
      return peak;
    };
    const slow = peakAt(3);
    const cruise = peakAt(CRUISE_SPEED);
    const fast = peakAt(40);
    expect(slow).toBeGreaterThan(0);
    expect(cruise).toBeGreaterThan(slow);
    expect(cruise).toBeGreaterThan(1 * DEG);
    expect(cruise).toBeLessThan(8 * DEG);
    expect(fast).toBeLessThan(12 * DEG);
  });

  it('is a pure function of distance, speed, amount and strap, writing into its target', () => {
    const a = createStrapSwing();
    expect(strapSwing(1234.5, CRUISE_SPEED, 1, 3, a)).toBe(a);
    expect(strapSwing(1234.5, CRUISE_SPEED, 1, 3, createStrapSwing())).toEqual(a);
    // Neighbouring straps never swing exactly in step.
    expect(strapSwing(1234.5, CRUISE_SPEED, 1, 4, createStrapSwing())).not.toEqual(a);
    // Far down the line, still finite and small.
    strapSwing(3.6e6 + 0.37, CRUISE_SPEED, 1, 7, a);
    expect(Math.abs(a.across)).toBeLessThan(8 * DEG);
    expect(Math.abs(a.along)).toBeLessThan(8 * DEG);
  });

  it('lags the body: it trails the roll, and rings along the line after a knock', () => {
    // Trailing: the strap's across swing is the body's roll shape a short distance back.
    const pose = createSwayPose();
    const swing = createStrapSwing();
    let best = { lag: 0, score: -Infinity };
    for (let lag = 0; lag <= 10; lag += 0.25) {
      let score = 0;
      for (let d = 100; d < 400; d += 0.5) {
        swayPose(d - lag, CRUISE_SPEED, 1, pose);
        strapSwing(d, CRUISE_SPEED, 1, 0, swing);
        score -= swing.across * pose.roll;
      }
      if (score > best.score) best = { lag, score };
    }
    expect(best.lag).toBeGreaterThan(1);
    expect(best.lag).toBeLessThan(8);
    // Ringing: just after the nearest axle crosses a joint, the along swing changes sign as it
    // dies away, and stays well inside its peak once the next knocks are far off.
    const joint = -AXLE_OFFSETS[1]! + 4 * RAIL_JOINT_SPACING;
    const along: number[] = [];
    for (let d = joint; d < joint + CRUISE_SPEED * 1.2; d += 0.2) along.push(strapSwing(d, CRUISE_SPEED, 1, 0, swing).along);
    const signs = new Set(along.map((v) => Math.sign(v)));
    expect(signs.has(1) && signs.has(-1)).toBe(true);
  });
});
