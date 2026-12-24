import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, RAIL_JOINT_SPACING, TRAIN_LENGTH_M, TRAVEL_SCREEN_X } from '../config';
import { AXLE_OFFSETS } from '../sim/sway';
import { createPlace, placeAt, sideOf } from './place';
import { EARS } from './tone';
import { AXLES, CAR_LENGTH_M, CARS, COUPLING_AHEAD, OWN_FROM } from './train';

/** When each axle crosses one joint, front to rear, after the first (s at the ride's cruise). */
const at = AXLES.map((axle) => (AXLES[0]!.offset - axle.offset) / CRUISE_SPEED);
/** The four at the coupling. */
const four = AXLES.slice(2, 6);

describe('the train as heard', () => {
  it("has the carriage's own axles where the bump has them", () => {
    AXLE_OFFSETS.forEach((offset, i) => expect(AXLES[OWN_FROM + i]!.offset).toBeCloseTo(offset, 9));
    expect(AXLES.map((a) => a.own)).toEqual(AXLES.map((_, i) => i >= OWN_FROM));
  });

  it("is the world's train: two cars, no wheel beyond its ends", () => {
    expect(CARS * CAR_LENGTH_M).toBe(TRAIN_LENGTH_M);
    expect(AXLES).toHaveLength(CARS * 4);
    const front = COUPLING_AHEAD + CAR_LENGTH_M;
    for (const { offset } of AXLES) {
      expect(offset).toBeLessThan(front);
      expect(offset).toBeGreaterThan(front - TRAIN_LENGTH_M);
    }
  });

  it('knocks two, four, two at each joint, then rests', () => {
    // Each bogie's two are close, and the coupling's two pairs nearly run on from each other.
    for (const pair of [0, 2, 4, 6]) {
      expect(at[pair + 1]! - at[pair]!).toBeGreaterThan(0.1);
      expect(at[pair + 1]! - at[pair]!).toBeLessThan(0.15);
    }
    const [front, middle, rear] = [at[2]! - at[1]!, at[4]! - at[3]!, at[6]! - at[5]!] as const;
    expect(middle).toBeGreaterThan(0.2);
    expect(middle).toBeLessThan(0.3);
    expect(front).toBeGreaterThan(2 * middle);
    expect(rear).toBeGreaterThan(2 * middle);
    // The whole train crosses a joint before it reaches the next, and the rest is the longest gap.
    const rest = RAIL_JOINT_SPACING / CRUISE_SPEED - at[7]!;
    expect(rest).toBeGreaterThan(Math.max(front, rear));
  });

  it('is loudest at the coupling, its end bogies softer but heard', () => {
    for (const axle of four) expect(axle.loss).toBeLessThan(3);
    const [front, rear] = [AXLES[0]!.loss, AXLES[7]!.loss];
    expect(rear).toBeGreaterThan(four[0]!.loss + 1);
    expect(front).toBeGreaterThan(rear);
    expect(front).toBeLessThan(8);
  });

  it('knocks from the side the train is bound for to the other, under the seat', () => {
    const sides = four.map((axle) => sideOf(axle.offset, EARS.floorM) * TRAVEL_SCREEN_X);
    for (let i = 1; i < sides.length; i++) expect(sides[i]!).toBeLessThan(sides[i - 1]!);
    const lean = (offset: number): number => {
      const { left, right } = placeAt(offset, EARS.floorM, createPlace());
      return (right - left) * TRAVEL_SCREEN_X;
    };
    expect(lean(AXLES[0]!.offset)).toBeGreaterThan(0);
    expect(lean(AXLES.at(-1)!.offset)).toBeLessThan(0);
  });
});
