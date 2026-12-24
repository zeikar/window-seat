import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, RAIL_JOINT_SPACING, TRAIN_LENGTH_M, TRAVEL_SCREEN_X } from '../config';
import { AXLE_OFFSETS } from '../sim/sway';
import { createPlace, placeAt, sideOf } from './place';
import { EARS } from './tone';
import { AXLES, CAR_LENGTH_M, CARS, COUPLING_AHEAD, OWN_FROM } from './train';

/** The axles by when they cross a joint, from the first of the four (s at the ride's cruise). */
const order = (() => {
  const first = AXLES.findIndex((a) => !a.own && a.loss < 6);
  return AXLES.map((axle) => {
    const behind = (AXLES[first]!.offset - axle.offset + RAIL_JOINT_SPACING) % RAIL_JOINT_SPACING;
    return { axle, at: behind / CRUISE_SPEED };
  }).sort((a, b) => a.at - b.at);
})();
const near = order.filter(({ axle }) => axle.loss < 6);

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

  it('knocks in fours: two and two, then a rest', () => {
    expect(near).toHaveLength(4);
    const [a, b, c, d] = near.map(({ at }) => at) as [number, number, number, number];
    expect(b - a).toBeCloseTo(d - c, 6);
    expect(b - a).toBeGreaterThan(0.1);
    expect(b - a).toBeLessThan(0.15);
    expect(c - a).toBeGreaterThan(0.3);
    expect(c - a).toBeLessThan(0.45);
    expect(RAIL_JOINT_SPACING / CRUISE_SPEED - d).toBeGreaterThan(0.9);
    // Nearly as loud as each other, and what passes in the rest far fainter.
    for (const { axle } of near) expect(axle.loss).toBeLessThan(3);
    for (const { axle } of order) if (!near.some((n) => n.axle === axle)) expect(axle.loss).toBeGreaterThanOrEqual(12);
  });

  it('knocks from the side the train is bound for to the other, under the seat', () => {
    const sides = near.map(({ axle }) => sideOf(axle.offset, EARS.floorM) * TRAVEL_SCREEN_X);
    for (let i = 1; i < sides.length; i++) expect(sides[i]!).toBeLessThan(sides[i - 1]!);
    const lean = (offset: number): number => {
      const { left, right } = placeAt(offset, EARS.floorM, createPlace());
      return (right - left) * TRAVEL_SCREEN_X;
    };
    expect(lean(AXLES[0]!.offset)).toBeGreaterThan(0);
    expect(lean(AXLES.at(-1)!.offset)).toBeLessThan(0);
  });
});
