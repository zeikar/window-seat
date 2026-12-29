import { describe, expect, it } from 'vitest';
import {
  CRUISE_SPEED,
  OPENING_DWELL_S,
  OPENING_STOP_BY_S,
  OPENING_STOP_RESERVE_S,
  REDUCED_MOTION_SPEED,
  SPEED_MAX,
  SPEED_MIN,
  STATION_BRAKE_DECEL,
  STATION_BRAKE_DECEL_MAX,
  STATION_DEPART_ACCEL,
  STATION_DWELL_S,
  WINDOW_HALF_WIDTH_M,
} from '../config';
import { stretchAt } from '../world/biomes';
import { featureAt, featuresIn, nextStop, openingStation } from '../world/line';
import { hash, hash01, MAX_SEED } from './random';
import { Ride, type RideState, type StopLookup, type StopTarget } from './Ride';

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

/** One station, and none after it. */
const STATION: StopTarget = { start: 960, end: 1040, stop: 1000 };
const only =
  (station: StopTarget): StopLookup =>
  (after) =>
    station.stop > after ? station : null;
/** The real line's stations for a seed. */
const line =
  (seed: number): StopLookup =>
  (after) =>
    nextStop(seed, after);

/** Run until `done` holds or `seconds` pass; returns the time taken (s), or NaN on timeout. */
function runUntil(ride: Ride, dt: number, done: (ride: Ride) => boolean, seconds: number): number {
  const steps = Math.ceil(seconds / dt);
  for (let i = 1; i <= steps; i++) {
    ride.update(dt);
    if (done(ride)) return i * dt;
  }
  return Number.NaN;
}

/** The states a ride passes through over `seconds`, repeats collapsed. */
function states(ride: Ride, dt: number, seconds: number): RideState[] {
  const seen: RideState[] = [ride.state];
  for (let i = 0; i < Math.ceil(seconds / dt); i++) {
    ride.update(dt);
    if (seen[seen.length - 1] !== ride.state) seen.push(ride.state);
  }
  return seen;
}

/** Whether the whole window span, centred on `distance`, lies inside the platform. */
function windowInside(distance: number, platform: StopTarget): boolean {
  return distance - WINDOW_HALF_WIDTH_M >= platform.start && distance + WINDOW_HALF_WIDTH_M <= platform.end;
}

describe('station stops', () => {
  it('runs through RUNNING, BRAKING, STOPPED, DEPARTING and back to RUNNING at a station', () => {
    const ride = new Ride({ stops: only(STATION) });
    expect(ride.state).toBe('RUNNING');
    expect(states(ride, 1 / 60, 200)).toEqual(['RUNNING', 'BRAKING', 'STOPPED', 'DEPARTING', 'RUNNING']);
    expect(ride.speed).toBe(ride.targetSpeed);
    expect(ride.plannedStop).toBeNull();

    // Each phase in turn: braking begins at the braking distance, the stop holds for the dwell,
    // and the departure accelerates back up to the target.
    const again = new Ride({ stops: only(STATION) });
    const brakingAt = STATION.stop - CRUISE_SPEED ** 2 / (2 * STATION_BRAKE_DECEL);
    runUntil(again, 1 / 60, (r) => r.state === 'BRAKING', 100);
    expect(again.distance).toBeGreaterThan(brakingAt - 1e-6);
    expect(again.distance).toBeLessThan(brakingAt + CRUISE_SPEED / 60);
    expect(again.plannedStop).toBe(STATION);
    const braking = runUntil(again, 1 / 60, (r) => r.state === 'STOPPED', 100);
    expect(braking).toBeCloseTo(CRUISE_SPEED / STATION_BRAKE_DECEL, 1);
    expect(again.speed).toBe(0);
    expect(again.distance).toBe(STATION.stop);
    expect(again.dwellRemaining).toBeGreaterThan(STATION_DWELL_S - 1 / 60);
    const dwell = runUntil(again, 1 / 60, (r) => r.state !== 'STOPPED', 100);
    expect(again.state).toBe('DEPARTING');
    expect(dwell).toBeCloseTo(STATION_DWELL_S, 1);
    const departing = runUntil(again, 1 / 60, (r) => r.state === 'RUNNING', 100);
    expect(departing).toBeCloseTo(CRUISE_SPEED / STATION_DEPART_ACCEL, 1);
    expect(again.speed).toBe(CRUISE_SPEED);
  });

  it('stops with the window centre at the platform middle at dt = 1/60, 1/120 and 0.1, the window inside the platform', () => {
    const seed = 7;
    const station = nextStop(seed, 0);
    // The distance every whole second of the ride, at each frame rate.
    const tracks: number[][] = [];
    for (const dt of [1 / 60, 1 / 120, 0.1]) {
      const ride = new Ride({ stops: line(seed) });
      const perSecond = Math.round(1 / dt);
      const track: number[] = [];
      for (let i = 1; ride.state !== 'STOPPED' && i < 600 * perSecond; i++) {
        ride.update(dt);
        if (i % perSecond === 0) track.push(ride.distance);
      }
      expect(ride.state).toBe('STOPPED');
      expect(Math.abs(ride.distance - station.stop), `dt ${dt}`).toBeLessThan(1e-6);
      expect(windowInside(ride.distance, station), `dt ${dt}`).toBe(true);
      expect(ride.speed).toBe(0);
      tracks.push(track);
    }
    // The braking itself is the same at every frame rate: it begins at the same moment and
    // follows the same closed-form curve.
    const [a, b, c] = tracks as [number[], number[], number[]];
    const n = Math.min(a.length, b.length, c.length);
    expect(n).toBeGreaterThan(CRUISE_SPEED / STATION_BRAKE_DECEL);
    for (let i = 0; i < n; i++) {
      expect(Math.abs((a[i] ?? 0) - (b[i] ?? 0))).toBeLessThan(1e-6);
      expect(Math.abs((a[i] ?? 0) - (c[i] ?? 0))).toBeLessThan(1e-6);
    }
  });

  it('never stops past the platform end, from random distances and speeds up to SPEED_MAX (property)', () => {
    let stops = 0;
    let runThroughs = 0;
    for (let i = 0; i < 300; i++) {
      const seed = hash(2026, i, 1);
      const r = (salt: number) => hash01(seed, i, salt);
      const ahead = nextStop(seed, 20_000);
      // Half the cases join anywhere; the other half just before a station, some inside its
      // braking distance or on its platform.
      const start = r(1) < 0.5 ? r(2) * 40_000 : ahead.stop - 750 + r(3) * 800;
      const speed = r(4) * SPEED_MAX;
      const target = SPEED_MIN + r(5) * (SPEED_MAX - SPEED_MIN);
      const dt = [1 / 60, 1 / 120, 0.1][i % 3] ?? 0.1;
      const first = nextStop(seed, start);
      // A third of the cases raise the target to SPEED_MAX shortly before the station.
      const raiseAt = r(6) < 1 / 3 ? first.stop - r(7) * 900 : Number.POSITIVE_INFINITY;
      const ride = new Ride({ distance: start, speed, targetSpeed: target, stops: line(seed) });
      let previous: RideState = ride.state;
      let stoppedAt: number | null = null;
      for (let step = 0; step < 900 / dt; step++) {
        if (ride.distance >= raiseAt) ride.setTargetSpeed(SPEED_MAX);
        ride.update(dt);
        if (ride.state === 'STOPPED' && previous !== 'STOPPED') {
          // Wherever it stops, it is at a station with the whole window on the platform.
          const at = featureAt(seed, ride.distance);
          const context = `case ${i}: seed ${seed}, from ${start} at ${speed}, stopped at ${ride.distance}`;
          expect(at?.kind, context).toBe('station');
          expect(windowInside(ride.distance, at as StopTarget), context).toBe(true);
          expect(ride.plannedStop, context).toBe(at);
          stoppedAt = ride.distance;
        }
        previous = ride.state;
        if (stoppedAt !== null || ride.distance > first.end) break;
      }
      const context = `case ${i}: seed ${seed}, from ${start} at ${speed} towards ${target}`;
      if (stoppedAt !== null) {
        stops++;
        expect(stoppedAt, context).toBeGreaterThanOrEqual(first.stop - 1e-6);
        // Joined beyond the reach of the comfortable braking distance at any speed, the train
        // stops exactly at the middle.
        if (first.stop - start > SPEED_MAX ** 2 / (2 * STATION_BRAKE_DECEL) + 1) {
          expect(Math.abs(stoppedAt - first.stop), context).toBeLessThan(1e-6);
        }
      } else {
        // It ran through (it joined too late to stop on the platform) and plans the next one.
        expect(ride.distance, context).toBeGreaterThan(first.end);
        runThroughs++;
        expect(ride.plannedStop!.stop, context).toBeGreaterThan(first.stop);
        expect(first.stop - start, context).toBeLessThan(SPEED_MAX ** 2 / (2 * STATION_BRAKE_DECEL_MAX) + 1);
      }
    }
    expect(stops).toBeGreaterThan(150);
    expect(runThroughs).toBeGreaterThan(10);
  });

  it('stops beyond the middle with the strongest braking when only that keeps the window on the platform', () => {
    // Joined 20 m short of the middle at 8 m/s: the comfortable deceleration needs 53 m, the
    // strongest 32 m, which still leaves the window inside the 40 m half-platform.
    const ride = new Ride({ distance: STATION.stop - 20, speed: 8, targetSpeed: 8, stops: only(STATION) });
    runUntil(ride, 1 / 60, (r) => r.state === 'STOPPED', 60);
    expect(ride.distance).toBeCloseTo(STATION.stop - 20 + 64 / (2 * STATION_BRAKE_DECEL_MAX), 6);
    expect(windowInside(ride.distance, STATION)).toBe(true);

    // Joined later still, the strongest braking cannot keep it on the platform: it runs through.
    const late = new Ride({ distance: STATION.stop - 20, speed: SPEED_MAX, stops: only(STATION) });
    expect(states(late, 1 / 60, 30)).toEqual(['RUNNING']);
    expect(late.distance).toBeGreaterThan(STATION.end);
    expect(late.plannedStop).toBeNull();
  });

  it('holds the state and the dwell while paused', () => {
    const ride = new Ride({ stops: only(STATION) });
    runUntil(ride, 1 / 60, (r) => r.state === 'STOPPED', 200);
    ride.update(5);
    const left = ride.dwellRemaining;
    expect(left).toBeCloseTo(STATION_DWELL_S - 5, 1);
    ride.pause();
    for (let i = 0; i < 6000; i++) ride.update(1 / 60);
    expect(ride.state).toBe('STOPPED');
    expect(ride.dwellRemaining).toBe(left);
    expect(ride.distance).toBe(STATION.stop);
    ride.resume();
    ride.update(left - 0.05);
    expect(ride.state).toBe('STOPPED');
    ride.update(0.1);
    expect(ride.state).toBe('DEPARTING');

    // Paused while braking, it holds its speed and distance, then stops in the same place.
    const braking = new Ride({ stops: only(STATION) });
    runUntil(braking, 1 / 60, (r) => r.state === 'BRAKING', 100);
    braking.update(3);
    const { distance, speed } = braking;
    braking.pause();
    braking.update(10);
    expect([braking.state, braking.distance, braking.speed]).toEqual(['BRAKING', distance, speed]);
    braking.resume();
    runUntil(braking, 1 / 60, (r) => r.state === 'STOPPED', 100);
    expect(braking.distance).toBe(STATION.stop);
  });

  it('tells where it stands or last stood, and for how long, the same at any step (#177)', () => {
    for (const dt of [1 / 60, 1 / 24, 0.1]) {
      const ride = new Ride({ stops: only(STATION), distance: STATION.stop - 200 });
      expect([ride.stoodAt, ride.stood]).toEqual([null, 0]);
      let last = 0;
      while (ride.state !== 'RUNNING' || ride.distance < STATION.stop) {
        ride.update(dt);
        expect(ride.stood).toBeGreaterThanOrEqual(last);
        last = ride.stood;
        if (ride.state === 'STOPPED') expect(ride.stood + ride.dwellRemaining).toBeCloseTo(STATION_DWELL_S, 9);
        expect(ride.stoodAt).toBe(ride.state === 'BRAKING' || ride.distance < STATION.stop ? null : STATION.stop);
      }
      expect(ride.stood).toBeCloseTo(STATION_DWELL_S, 9);
      ride.resetStops();
      expect([ride.stoodAt, ride.stood]).toEqual([null, 0]);
    }
  });

  it('takes a speed change while braking or stopped as the speed to depart towards', () => {
    const ride = new Ride({ stops: only(STATION) });
    runUntil(ride, 1 / 60, (r) => r.state === 'BRAKING', 100);
    ride.update(2);
    ride.setTargetSpeed(SPEED_MAX);
    let previous = ride.speed;
    // Braking carries on down to the stop regardless.
    runUntil(
      ride,
      1 / 60,
      (r) => {
        expect(r.speed).toBeLessThanOrEqual(previous);
        previous = r.speed;
        return r.state === 'STOPPED';
      },
      100,
    );
    expect(ride.distance).toBe(STATION.stop);
    ride.setTargetSpeed(SPEED_MIN);
    ride.setTargetSpeed(SPEED_MAX);
    runUntil(ride, 1 / 60, (r) => r.state === 'RUNNING', 200);
    expect(ride.speed).toBe(SPEED_MAX);
    expect(ride.targetSpeed).toBe(SPEED_MAX);
  });

  it('stops in the right place at the reduced-motion speed', () => {
    for (const seed of [7, 11, 12345]) {
      const ride = new Ride({ targetSpeed: REDUCED_MOTION_SPEED, stops: line(seed) });
      const station = nextStop(seed, 0);
      runUntil(ride, 1 / 60, (r) => r.state === 'BRAKING', 1000);
      // It begins braking later, at its own (shorter) braking distance.
      const brakingAt = station.stop - REDUCED_MOTION_SPEED ** 2 / (2 * STATION_BRAKE_DECEL);
      expect(Math.abs(ride.distance - brakingAt)).toBeLessThan(REDUCED_MOTION_SPEED / 60);
      runUntil(ride, 1 / 60, (r) => r.state === 'STOPPED', 100);
      expect(Math.abs(ride.distance - station.stop)).toBeLessThan(1e-6);
      expect(windowInside(ride.distance, station)).toBe(true);
      runUntil(ride, 1 / 60, (r) => r.state === 'RUNNING', 100);
      expect(ride.speed).toBe(REDUCED_MOTION_SPEED);
    }
  });

  it('plans afresh after a jump along the line, departing again if it was stopped', () => {
    const seed = 7;
    const ride = new Ride({ stops: line(seed) });
    runUntil(ride, 1 / 60, (r) => r.state === 'STOPPED', 600);
    ride.distance += 10_000;
    ride.resetStops();
    expect(ride.state).toBe('DEPARTING');
    expect(ride.plannedStop).toBeNull();
    ride.update(1 / 60);
    expect(ride.plannedStop).toBe(nextStop(seed, ride.distance));
    runUntil(ride, 1 / 60, (r) => r.state === 'STOPPED', 600);
    expect(Math.abs(ride.distance - nextStop(seed, ride.distance - 1).stop)).toBeLessThan(1e-6);
  });

  it('starts standing at the station it opens at: at its stop point, STOPPED for the opening dwell, then departs', () => {
    for (const seed of [7, 9, 0x5eed]) {
      const first = openingStation(seed);
      const ride = new Ride({ distance: 123, speed: 5, startAt: first, stops: line(seed) });
      // At the stop point (the window's centre at the platform's middle, inside the platform), at rest.
      expect(ride.distance).toBe(first.stop);
      expect(windowInside(ride.distance, first)).toBe(true);
      expect(ride.speed).toBe(0);
      expect(ride.state).toBe('STOPPED');
      expect(ride.dwellRemaining).toBe(OPENING_DWELL_S);
      expect(ride.plannedStop).toBe(first);
      // It stands still for the dwell, a moment short of it, at any frame rate.
      run(ride, Math.round((OPENING_DWELL_S - 0.5) * 60), 1 / 60);
      expect(ride.state).toBe('STOPPED');
      expect(ride.distance).toBe(first.stop);
      expect(ride.dwellRemaining).toBeCloseTo(0.5, 9);
      // Then it departs, easing up at the departure's acceleration, and plans the next station.
      const departed = runUntil(ride, 1 / 60, (r) => r.state === 'DEPARTING', 1);
      // On the frame where the dwell runs out, or the next when rounding leaves a sliver of it.
      expect(departed).toBeGreaterThan(0.5 - 1e-9);
      expect(departed).toBeLessThan(0.5 + 1 / 60 + 1e-9);
      expect(ride.plannedStop).toBe(nextStop(seed, first.stop));
      expect(ride.plannedStop!.stop).toBeGreaterThan(first.stop);
      run(ride, 60, 1 / 60);
      expect(ride.distance).toBeGreaterThan(first.stop);
      expect(ride.speed).toBeGreaterThan(0);
      expect(ride.speed).toBeLessThanOrEqual(STATION_DEPART_ACCEL * 1.6);
      runUntil(ride, 1 / 60, (r) => r.state === 'RUNNING', 60);
      expect(ride.state).toBe('RUNNING');
      expect(ride.speed).toBe(CRUISE_SPEED);
      // At the next station it stands for the whole dwell.
      runUntil(ride, 1 / 60, (r) => r.state === 'STOPPED', 900);
      expect(ride.dwellRemaining).toBeGreaterThan(STATION_DWELL_S - 1 / 60);
    }
  });

  it('starts at a station the same way at 60 Hz and 120 Hz, and holds the dwell while paused', () => {
    const seed = 7;
    const first = openingStation(seed);
    const a = new Ride({ startAt: first, stops: line(seed) });
    const b = new Ride({ startAt: first, stops: line(seed) });
    run(a, 60 * 30, 1 / 60);
    run(b, 120 * 30, 1 / 120);
    expect(Math.abs(a.distance - b.distance)).toBeLessThan(1e-6);
    expect(a.state).toBe(b.state);
    const c = new Ride({ startAt: first, stops: line(seed) });
    c.pause();
    run(c, 60 * 60, 1 / 60);
    expect(c.state).toBe('STOPPED');
    expect(c.dwellRemaining).toBe(OPENING_DWELL_S);
    c.resume();
    c.update(1 / 60);
    expect(c.dwellRemaining).toBeCloseTo(OPENING_DWELL_S - 1 / 60, 9);
  });

  it('departs a start at a station towards the reduced-motion speed', () => {
    const first = openingStation(7);
    const ride = new Ride({ startAt: first, targetSpeed: REDUCED_MOTION_SPEED, stops: line(7) });
    runUntil(ride, 1 / 60, (r) => r.state === 'RUNNING', OPENING_DWELL_S + 60);
    expect(ride.speed).toBe(REDUCED_MOTION_SPEED);
  });

  it('put down anywhere along the line goes on as the ride that came there: braking, or drawing away, near a station (#275)', () => {
    for (const targetSpeed of [CRUISE_SPEED, REDUCED_MOTION_SPEED, SPEED_MAX]) {
      for (const seed of [3, 7, 0x9e3779b9, 0xdeadbeef]) {
        // One of them the station a ride opens at, before distance 0 (#279).
        const station = seed === 7 ? openingStation(seed) : nextStop(seed, 5000);
        const came = new Ride({ distance: station.stop - 900, targetSpeed, stops: line(seed) });
        const seen = new Set<RideState>();
        while (came.distance < station.stop + 900) {
          run(came, 60, 1 / 60);
          if (came.state === 'STOPPED') continue;
          const put = new Ride({ distance: came.distance, targetSpeed, stops: line(seed) });
          const where = `seed ${seed}, ${came.distance - station.stop} m from the stop at ${targetSpeed} m/s`;
          expect(put.state, where).toBe(came.state);
          expect(Math.abs(put.speed - came.speed), where).toBeLessThan(1e-6);
          expect(Math.abs(put.acceleration - came.acceleration), where).toBeLessThan(1e-6);
          if (came.state === 'DEPARTING') {
            expect(put.stoodAt).toBe(station.stop);
            expect(put.stood).toBeCloseTo(came.stood, 9);
          }
          seen.add(put.state);
          runUntil(put, 1 / 60, (r) => r.state === 'STOPPED', 900);
          expect(Math.abs(put.distance - (came.distance < station.stop ? station : nextStop(seed, station.stop)).stop), where).toBeLessThan(1e-6);
          expect(put.dwellRemaining).toBeGreaterThan(STATION_DWELL_S - 1 / 30);
        }
        expect([...seen]).toEqual(['RUNNING', 'BRAKING', 'DEPARTING', 'RUNNING'].filter((s, i, all) => all.indexOf(s) === i));
      }
    }
  });

  it('put down between two stations too close to reach its speed brakes as soon as it must', () => {
    const [a, b]: StopTarget[] = [{ start: 0, end: 80, stop: 40 }, { start: 100, end: 180, stop: 140 }] as const;
    const stops: StopLookup = (after) => (a!.stop > after ? a! : b!.stop > after ? b! : null);
    const leaving = new Ride({ distance: 60, stops });
    expect([leaving.state, leaving.speed]).toEqual(['DEPARTING', Math.sqrt(2 * STATION_DEPART_ACCEL * 20)]);
    const arriving = new Ride({ distance: 120, stops });
    expect([arriving.state, arriving.speed]).toEqual(['BRAKING', Math.sqrt(2 * STATION_BRAKE_DECEL * 20)]);
    for (const ride of [leaving, arriving]) {
      runUntil(ride, 1 / 60, (r) => r.state === 'STOPPED', 60);
      expect(ride.distance).toBe(b!.stop);
    }
  });

  it('keeps the speed it is given, wherever it is put', () => {
    const ride = new Ride({ distance: STATION.stop - 50, speed: CRUISE_SPEED, stops: only(STATION) });
    expect([ride.state, ride.speed]).toEqual(['RUNNING', CRUISE_SPEED]);
  });

  it('fits the opening dwell, what pulling away and braking lose, and the dwell in the opening stop reserve', () => {
    // Braking from cruise at a takes v/a and covers v²/2a, which cruising covers in v/2a; pulling away the same.
    const brakingLoss = CRUISE_SPEED / (2 * STATION_BRAKE_DECEL);
    const departingLoss = CRUISE_SPEED / (2 * STATION_DEPART_ACCEL);
    expect(OPENING_DWELL_S + departingLoss + brakingLoss + STATION_DWELL_S).toBeLessThanOrEqual(OPENING_STOP_RESERVE_S);
  });

  it('from where the page opens it, passes a crossing, a village stretch and a tunnel and stops at a station within 300 s, for 200 seeds small and big (Done when, #279)', () => {
    let worst = 0;
    for (let i = 0; i < 200; i++) {
      const seed = i < 20 ? i : i < 40 ? MAX_SEED + 20 - i : hash(i, 0x5eed, 26);
      const opening = openingStation(seed);
      const ride = new Ride({ startAt: opening, stops: line(seed) });
      const time =
        runUntil(ride, 1 / 60, (r) => r.state === 'DEPARTING', OPENING_STOP_BY_S) + runUntil(ride, 1 / 60, (r) => r.state === 'STOPPED', OPENING_STOP_BY_S);
      expect(time, `seed ${seed}`).toBeLessThanOrEqual(OPENING_STOP_BY_S);
      worst = Math.max(worst, time);
      const d = ride.distance;
      const station = featureAt(seed, d);
      expect(station?.kind, `seed ${seed}`).toBe('station');
      expect(windowInside(d, station as StopTarget), `seed ${seed}`).toBe(true);
      const passed = featuresIn(seed, opening.end, d).filter((f) => f.end <= d);
      expect(passed.some((f) => f.kind === 'crossing'), `seed ${seed}`).toBe(true);
      expect(passed.some((f) => f.kind === 'tunnel'), `seed ${seed}`).toBe(true);
      const village = stretchAt(seed, d).stretch;
      expect(village.biome, `seed ${seed}`).toBe('village');
      expect(village.start, `seed ${seed}`).toBeLessThan(d);
    }
    // Leaves room for the dwell inside the 300 s.
    expect(worst + STATION_DWELL_S).toBeLessThanOrEqual(OPENING_STOP_BY_S);
  });
});
