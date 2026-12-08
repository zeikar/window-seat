import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED } from '../config';
import { Ride } from './Ride';

function run(ride: Ride, steps: number, dt: number): Ride {
  for (let i = 0; i < steps; i++) ride.update(dt);
  return ride;
}

describe('Ride', () => {
  it('defaults to cruising at about 60 km/h', () => {
    const ride = new Ride();
    expect(ride.targetSpeed * 3.6).toBeCloseTo(60, 6);
    expect(ride.speed).toBe(ride.targetSpeed);
    expect(ride.distance).toBe(0);
    expect(ride.paused).toBe(false);
  });

  it('gives the same distance at 60 Hz and 120 Hz while cruising', () => {
    const a = run(new Ride(), 60, 1 / 60);
    const b = run(new Ride(), 120, 1 / 120);
    expect(a.distance).toBeCloseTo(CRUISE_SPEED, 9);
    expect(Math.abs(a.distance - b.distance)).toBeLessThan(1e-9);
  });

  it('gives the same distance and speed at 60 Hz and 120 Hz while easing', () => {
    const a = run(new Ride({ speed: 0 }), 60, 1 / 60);
    const b = run(new Ride({ speed: 0 }), 120, 1 / 120);
    expect(a.speed).toBeGreaterThan(0);
    expect(a.speed).toBeLessThan(CRUISE_SPEED);
    expect(Math.abs(a.distance - b.distance)).toBeLessThan(1e-9);
    expect(Math.abs(a.speed - b.speed)).toBeLessThan(1e-9);
    // One second at 60 Hz equals a single 1 s step: the integration is exact, not Euler.
    const c = run(new Ride({ speed: 0 }), 1, 1);
    expect(Math.abs(a.distance - c.distance)).toBeLessThan(1e-9);
  });

  it('eases up to the target without overshoot', () => {
    const ride = new Ride({ speed: 0, targetSpeed: 20 });
    let previous = ride.speed;
    for (let i = 0; i < 60 * 30; i++) {
      ride.update(1 / 60);
      expect(ride.speed).toBeGreaterThanOrEqual(previous);
      expect(ride.speed).toBeLessThanOrEqual(20);
      previous = ride.speed;
    }
    expect(ride.speed).toBeCloseTo(20, 3);
  });

  it('eases down to a lower target without overshoot, and stops at zero', () => {
    const ride = new Ride({ speed: 30, targetSpeed: 30 });
    ride.setTargetSpeed(10);
    let previous = ride.speed;
    for (let i = 0; i < 60 * 30; i++) {
      ride.update(1 / 60);
      expect(ride.speed).toBeLessThanOrEqual(previous);
      expect(ride.speed).toBeGreaterThanOrEqual(10);
      previous = ride.speed;
    }
    expect(ride.speed).toBeCloseTo(10, 3);

    ride.setTargetSpeed(-5);
    expect(ride.targetSpeed).toBe(0);
    const before = ride.distance;
    run(ride, 60 * 60, 1 / 60);
    expect(ride.speed).toBeGreaterThanOrEqual(0);
    expect(ride.distance).toBeGreaterThan(before);
  });

  it('holds distance and speed constant while paused, then continues', () => {
    const ride = run(new Ride({ speed: 0 }), 30, 1 / 60);
    const { distance, speed } = ride;
    ride.pause();
    expect(ride.paused).toBe(true);
    run(ride, 600, 1 / 60);
    expect(ride.distance).toBe(distance);
    expect(ride.speed).toBe(speed);
    ride.resume();
    ride.update(1 / 60);
    expect(ride.distance).toBeGreaterThan(distance);
  });

  it('ignores non-positive and non-finite dt', () => {
    const ride = new Ride();
    for (const dt of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) ride.update(dt);
    expect(ride.distance).toBe(0);
    expect(ride.speed).toBe(CRUISE_SPEED);
  });

  it('keeps float64 precision far down the line', () => {
    const ride = new Ride({ distance: 1e9 });
    run(ride, 60, 1 / 60);
    expect(ride.distance - 1e9).toBeCloseTo(CRUISE_SPEED, 4);
  });
});
