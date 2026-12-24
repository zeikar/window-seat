import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, DAY_CROSSING, DAY_START_REST_S, DAY_STATIONS, DAY_TUNNEL, REDUCED_MOTION_SPEED, REDUCED_MOTION_SUN_CROSSING_M, SPEED_MAX, SPEED_MIN, STATION_SPACING_MIN_M } from '../config';
import { dayLine } from '../world/dayLine';
import { nextStop } from '../world/line';
import { tunnelHidesView } from '../world/tunnel';
import { DayClock, type DayLine, type DayStation } from './DayClock';
import { Ride } from './Ride';

/** A line with a tunnel's hidden stretch and a stop where asked (m), and nothing else. */
const lineWith = ({ hidden = [Infinity, Infinity], stop = Infinity } = {}): DayLine => ({
  hiddenAhead: (x) => (x >= hidden[0]! && x < hidden[1]! ? hidden[1]! - x : 0),
  tunnelAhead: (x) => (hidden[0]! >= x ? hidden[0]! - x : Infinity),
  stopAhead: (x) => (stop > x ? stop - x : Infinity),
});

const OPEN: readonly DayStation[] = [
  { hour: 'a', rest: 10, exit: 'open', passage: 200 },
  { hour: 'b', rest: 20, exit: 'open', passage: 200 },
];
const TUNNEL: readonly DayStation[] = [
  { hour: 'a', rest: 10, exit: 'tunnel', passage: 8 },
  { hour: 'b', rest: 20, exit: 'open', passage: 200 },
];

/** Run a clock along a line at one speed, from `at` (m), telling every step. */
function run(clock: DayClock, seconds: number, { speed = 20, dt = 0.05, at = 0, each = (_t: number, _x: number): void => {} } = {}): void {
  for (let i = 1; i <= Math.round(seconds / dt); i++) {
    clock.update(dt, at + i * dt * speed, speed);
    each(i * dt, at + i * dt * speed);
  }
}

describe('DayClock', () => {
  it('rests in an hour, passes to the next and rests in it, round and round', () => {
    const three: DayStation[] = ['day', 'evening', 'night'].map((hour) => ({ hour, rest: 10, exit: 'open', passage: 100 }));
    const clock = new DayClock(three, lineWith());
    const seen: string[] = [];
    run(clock, 660, {
      each: () => {
        const now = clock.resting ? three[clock.from]!.hour : `${three[clock.from]!.hour}>${three[clock.to]!.hour}`;
        if (seen.at(-1) !== now) seen.push(now);
      },
    });
    expect(seen).toEqual(['day', 'day>evening', 'evening', 'evening>night', 'night', 'night>day', 'day', 'day>evening', 'evening', 'evening>night', 'night', 'night>day', 'day']);
  });

  it('starts anywhere in the round, with as much rest left as asked', () => {
    const clock = new DayClock(OPEN, lineWith(), { at: 1, restLeft: 4 });
    run(clock, 3.9);
    expect([clock.from, clock.resting]).toEqual([1, true]);
    run(clock, 1);
    expect([clock.from, clock.to, clock.resting]).toEqual([1, 0, false]);
  });

  it('stands still for a dt of 0, and for anything that is no time', () => {
    const clock = new DayClock(OPEN, lineWith());
    run(clock, 90);
    const { share, sun } = clock;
    expect(share).toBeGreaterThan(0.2);
    for (const dt of [0, -1, NaN]) for (let i = 0; i < 1000; i++) clock.update(dt, i, 20);
    expect([clock.share, clock.sun]).toEqual([share, sun]);
  });

  it('never steps back or jumps, in its share or its sun', () => {
    const clock = new DayClock(OPEN, lineWith());
    let share = 0;
    let sun = 0;
    run(clock, 209, {
      each: () => {
        expect(clock.share - share).toBeGreaterThanOrEqual(0);
        expect(clock.sun - sun).toBeGreaterThanOrEqual(0);
        // 1.5 is the soft ends' steepest; the sun's quick way is over 40 s here.
        expect(clock.share - share).toBeLessThan((1.51 * 0.05) / 200);
        expect(clock.sun - sun).toBeLessThan((1.51 * 0.05 * 0.6) / 40);
        ({ share, sun } = clock);
      },
    });
    expect(share).toBeGreaterThan(0.99);
    expect(sun).toBeGreaterThan(0.98);
  });

  it('comes to the same day at any frame rate', () => {
    const at = (dt: number): number[] => {
      const clock = new DayClock(OPEN, lineWith({ hidden: [1500, 1800] }));
      run(clock, 90, { dt });
      return [clock.share, clock.sun];
    };
    const [share, sun] = at(1 / 120);
    for (const dt of [1 / 60, 1 / 30, 0.1]) {
      expect(Math.abs(at(dt)[0]! - share!)).toBeLessThan(2e-3);
      expect(Math.abs(at(dt)[1]! - sun!)).toBeLessThan(0.02);
    }
  });

  describe('the sun, in the open', () => {
    it('stays near the hour it leaves, crosses quickly, and stays near the other', () => {
      const clock = new DayClock(OPEN, lineWith());
      let between = 0;
      run(clock, 209, { each: () => (between += clock.sun > DAY_CROSSING.from + 0.001 && clock.sun < DAY_CROSSING.to - 0.001 ? 0.05 : 0) });
      expect(between).toBeGreaterThan(35);
      expect(between).toBeLessThan(DAY_CROSSING.lengthM / 20 + 0.1);
    });

    it('crosses by the distance ridden', () => {
      const out = [10, 20].map((speed) => {
        const clock = new DayClock(OPEN, lineWith());
        let [from, to] = [0, 0];
        run(clock, 209, {
          speed,
          each: (_, x) => {
            from ||= clock.crossing ? x : 0;
            to ||= clock.sun >= DAY_CROSSING.to ? x : 0;
          },
        });
        return to - from;
      });
      for (const length of out) expect(Math.abs(length - DAY_CROSSING.lengthM)).toBeLessThan(5);
    });

    it('takes a longer line under reduced motion, no faster there than outside its crossing, and still finds room between stops', () => {
      expect(REDUCED_MOTION_SUN_CROSSING_M + DAY_CROSSING.clearOfStopM).toBeLessThan(STATION_SPACING_MIN_M);
      const clock = new DayClock(DAY_STATIONS, lineWith(), { restLeft: 1, crossingM: REDUCED_MOTION_SUN_CROSSING_M });
      const fastest = { crossing: 0, near: 0 };
      let last = 0;
      run(clock, 400, {
        speed: REDUCED_MOTION_SPEED,
        each: () => {
          if (clock.from === 0) {
            const kind = clock.crossing ? 'crossing' : 'near';
            fastest[kind] = Math.max(fastest[kind], clock.sun - last);
          }
          last = clock.sun;
        },
      });
      expect(fastest.crossing).toBeGreaterThan(0);
      expect(fastest.crossing).toBeLessThan(1.5 * fastest.near);
    });

    it('stands with the train, and the colours with it: at a stop no shadow creeps', () => {
      const clock = new DayClock(OPEN, lineWith());
      run(clock, 90);
      expect(clock.crossing).toBe(true);
      const { sun, share } = clock;
      for (let i = 0; i < 100; i++) clock.update(0.05, 1800, 0);
      expect(clock.sun).toBe(sun);
      expect(clock.share).toBe(share);
    });

    it('waits for a stop to be behind, and does not cross into one', () => {
      const stop = 2000;
      const clock = new DayClock(OPEN, lineWith({ stop }));
      let out = 0;
      run(clock, 209, { each: (_, x) => (out ||= clock.crossing ? x : 0) });
      expect(out).toBeGreaterThanOrEqual(stop);
      const clear = new DayClock(OPEN, lineWith({ stop: 5000 }));
      out = 0;
      run(clear, 209, { each: (_, x) => (out ||= clear.crossing ? x : 0) });
      expect(out).toBeCloseTo(20 * (10 + 200 * DAY_CROSSING.earliest), -1);
    });

    it('waits for a tunnel that comes in time, and is across before its end', () => {
      const hidden = [2200, 2400];
      const clock = new DayClock(OPEN, lineWith({ hidden }));
      let out = 0;
      let across = 0;
      run(clock, 209, {
        each: (_, x) => {
          out ||= clock.crossing ? x : 0;
          across ||= clock.sun >= DAY_CROSSING.to ? x : 0;
        },
      });
      expect(out).toBeGreaterThanOrEqual(hidden[0]!);
      expect(across).toBeGreaterThan(out);
      expect(across).toBeLessThanOrEqual(hidden[1]! - 20 * DAY_TUNNEL.marginS + 1);
    });
  });

  describe('through a tunnel', () => {
    it('stays in its hour until one comes that is long enough, then is whole before the light', () => {
      for (const speed of [SPEED_MIN, CRUISE_SPEED, SPEED_MAX]) {
        const length = speed * (DAY_TUNNEL.leastS + DAY_TUNNEL.marginS + 1);
        const hidden = [1000, 1000 + length];
        const clock = new DayClock(TUNNEL, lineWith({ hidden }));
        run(clock, 1100 / speed + 10, {
          speed,
          each: (_, x) => {
            if (x < hidden[0]!) expect([clock.from, clock.share]).toEqual([0, 0]);
            if (x > hidden[1]! - speed * DAY_TUNNEL.marginS + 0.1 * speed) expect(clock.from).toBe(1);
            if (clock.from === 0) expect(clock.sun).toBe(clock.share);
          },
        });
        expect(clock.from).toBe(1);
      }
    });

    it('lets one pass that is too short', () => {
      const clock = new DayClock(TUNNEL, lineWith({ hidden: [1000, 1000 + 20 * (DAY_TUNNEL.leastS + DAY_TUNNEL.marginS) - 5] }));
      run(clock, 100);
      expect([clock.from, clock.resting]).toEqual([0, true]);
    });

    it('is whole in time though the rider speeds up in it', () => {
      const clock = new DayClock(TUNNEL, lineWith({ hidden: [1000, 1200] }));
      let x = 800;
      let light = NaN;
      for (let t = 0; t < 60; t += 0.05) {
        const speed = x < 1030 ? SPEED_MIN : SPEED_MAX;
        x += speed * 0.05;
        clock.update(0.05, x, speed);
        if (x > 1200 && Number.isNaN(light)) light = clock.from;
      }
      expect(light).toBe(1);
    });
  });

  it('takes about twenty minutes for a whole day on real lines, turning back only in tunnels and crossing at no stop', () => {
    const days: number[] = [];
    const golden: number[] = [];
    for (let seed = 1; seed <= 12; seed++) {
      const ride = new Ride({ startAt: nextStop(seed, 0), stops: (after) => nextStop(seed, after) });
      const clock = new DayClock(DAY_STATIONS, dayLine(seed), { restLeft: DAY_START_REST_S });
      let day = 0;
      let last = 0;
      for (let t = 0; t < 2 * 3600; t += 0.1) {
        const { from, resting, share, sun } = clock;
        ride.update(0.1);
        clock.update(0.1, ride.distance, ride.speed);
        if (from === 1 && !resting) expect(tunnelHidesView(seed, ride.distance)).toBe(true);
        if (ride.state === 'STOPPED' && !resting && clock.from === 0) expect([clock.share, clock.sun]).toEqual([share, sun]);
        if (clock.from === from) continue;
        if (clock.from === 1 && last === 0 && golden.length < seed) golden.push(t);
        if (clock.from === 0) {
          if (last > 0) days.push(t - last);
          last = t;
          day++;
        }
      }
      expect(day).toBeGreaterThan(1);
    }
    const mean = days.reduce((sum, d) => sum + d, 0) / days.length;
    expect(mean / 60).toBeGreaterThan(16);
    expect(mean / 60).toBeLessThan(26);
    // The first evening is within a sitting: the start's rest and one passage, some seconds more behind a stop.
    expect(Math.max(...golden) / 60).toBeLessThan(8);
  }, 30000);
});
