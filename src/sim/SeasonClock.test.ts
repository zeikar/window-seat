import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, DAY_START_REST_S, DAY_STATIONS, SEASON_TURN, SPEED_MAX, SPEED_MIN } from '../config';
import { dayLine } from '../world/dayLine';
import { nextStop, openingStation } from '../world/line';
import { tunnelHiddenAhead } from '../world/tunnel';
import { DayClock } from './DayClock';
import { Ride } from './Ride';
import { nextSeason, SEASONS } from './season';
import { DAY_LENGTH_S, SeasonClock } from './SeasonClock';

/** A line whose window is hidden from the first to the second of each pair (m). */
const tunnels = (...hidden: readonly (readonly [number, number])[]) => ({
  hiddenAhead: (x: number): number => hidden.reduce((ahead, [from, to]) => (x >= from && x < to ? to - x : ahead), 0),
});

/** Ride from `from` to `to` (m) at 20 m/s, and say where the season turned. */
function ride(clock: SeasonClock, from: number, to: number, { nights = (_x: number): number => 0, held = false } = {}): number[] {
  const turns: number[] = [];
  for (let x = from; x < to; x += 1) if (clock.update(0.05, x, 20, nights(x), held)) turns.push(x);
  return turns;
}

describe('the year going by', () => {
  it('turns in the tunnel a night ends in, in that very frame, and once', () => {
    const clock = new SeasonClock(tunnels([1000, 1400]), true);
    expect(ride(clock, 0, 3000, { nights: (x) => (x >= 1000 ? 1 : 0) })).toEqual([1000]);
    expect(clock.due).toBe(false);
  });

  it('changes nothing as a dawn breaks in the open, and turns at the mouth of the next tunnel', () => {
    const clock = new SeasonClock(tunnels([1000, 1400], [2000, 2400]), true);
    expect(ride(clock, 0, 900, { nights: (x) => (x >= 500 ? 1 : 0) })).toEqual([]);
    expect(clock.due).toBe(true);
    expect(ride(clock, 900, 3000, { nights: () => 1 })).toEqual([1000]);
  });

  it('waits for the next tunnel where this one hides the window no longer long enough', () => {
    // Due within it, with just under the seconds it takes, and just over.
    const least = SEASON_TURN.leastS * 20;
    for (const [at, turned] of [[1400 - least + 1, 2000], [1400 - least, 1400 - least]] as const) {
      expect(ride(new SeasonClock(tunnels([1000, 1400], [2000, 2400]), true), 0, 3000, { nights: (x) => (x >= at ? 1 : 0) })).toEqual([turned]);
    }
  });

  it('has no tunnel turn twice, whatever falls due in it', () => {
    const clock = new SeasonClock(tunnels([1000, 1400], [2000, 2400]), true);
    // A dawn in the open, and the next night ends in the tunnel that dawn's turn has waited for.
    expect(ride(clock, 0, 3000, { nights: (x) => (x >= 1100 ? 2 : x >= 500 ? 1 : 0) })).toEqual([1000]);
  });

  it('falls due after a day’s length of riding while the rider holds the hour, and then once a day', () => {
    expect(DAY_LENGTH_S / 60).toBeGreaterThan(24);
    expect(DAY_LENGTH_S / 60).toBeLessThan(31);
    const day = DAY_LENGTH_S * 20;
    const every = Array.from({ length: 100 }, (_, i) => [i * 1000 + 700, i * 1000 + 950] as const);
    const turns = ride(new SeasonClock(tunnels(...every), true), 0, 3.2 * day, { held: true });
    expect(turns).toHaveLength(3);
    let before = 0;
    for (const at of turns) {
      expect(at - before).toBeGreaterThanOrEqual(day - 1);
      expect(at - before).toBeLessThan(day + 1000);
      before = at;
    }
  });

  it('says when it is near, for what takes time to be made ready: where it waits for a tunnel, and before a day’s length of riding is over', () => {
    const clock = new SeasonClock(tunnels(), true);
    expect(clock.near).toBe(false);
    clock.update(DAY_LENGTH_S - SEASON_TURN.nearS - 1, 0, 20, 0, true);
    expect(clock.near).toBe(false);
    clock.update(2, 1, 20, 0, true);
    expect([clock.near, clock.due]).toEqual([true, false]);
    clock.pass(false);
    expect(clock.near).toBe(false);
    const dawn = new SeasonClock(tunnels(), true);
    dawn.update(1, 0, 20, 1, false);
    expect([dawn.near, dawn.due]).toEqual([true, true]);
  });

  it('stands while no time passes and while the rider holds a season, and begins with a whole day when it goes on', () => {
    const line = tunnels([0, 1e9]);
    const clock = new SeasonClock(line, false);
    expect(ride(clock, 0, 3000, { nights: (x) => (x >= 500 ? 1 : 0) })).toEqual([]);
    clock.pass(true);
    // The night that ended meanwhile is none of its own.
    expect(ride(clock, 3000, 6000, { nights: () => 1 })).toEqual([]);
    for (const dt of [0, -1, NaN]) expect(clock.update(dt, 7000, 20, 2, false)).toBe(false);
    const due = new SeasonClock(tunnels(), true);
    ride(due, 0, 1000, { nights: (x) => (x >= 500 ? 1 : 0) });
    expect(due.due).toBe(true);
    // A choice ends the passing at once, and what was due with it.
    due.pass(false);
    due.pass(true);
    expect(due.due).toBe(false);
    // Most of a day before it, and most of one after, are no day.
    const held = new SeasonClock(line, true);
    const most = 0.8 * DAY_LENGTH_S;
    expect(held.update(most, 0, 20, 0, true)).toBe(false);
    held.pass(false);
    held.pass(true);
    expect(held.update(most, 1, 20, 0, true)).toBe(false);
    expect(held.update(most, 2, 20, 0, true)).toBe(true);
  });

  it('goes round the year in its order', () => {
    expect(SEASONS.map(nextSeason)).toEqual(['autumn', 'winter', 'spring', 'summer']);
  });

  /** A real line ridden at a speed in steps of 0.1 s, until `over`, asking after each step. */
  function along(seed: number, speed: number, held: boolean, over: (t: number) => boolean, each: (turned: boolean, t: number, enough: boolean, year: SeasonClock, day: DayClock) => void): void {
    const line = dayLine(seed);
    const train = new Ride({ startAt: openingStation(seed), targetSpeed: speed, stops: (after) => nextStop(seed, after) });
    const day = new DayClock(DAY_STATIONS, line, { restLeft: DAY_START_REST_S });
    const year = new SeasonClock(line, true);
    for (let t = 0; !over(t); t += 0.1) {
      train.update(0.1);
      if (!held) day.update(0.1, train.distance, train.speed);
      const turned = year.update(0.1, train.distance, train.speed, day.nights, held);
      each(turned, t, tunnelHiddenAhead(seed, train.distance) >= SEASON_TURN.leastS * Math.max(train.speed, 1), year, day);
    }
  }

  it('on real lines turns behind a tunnel’s wall alone, for every day that breaks and for none twice, over four days on ten seeds at 20, 60 and 100 km/h', () => {
    let [days, dawns, turns, together] = [0, 0, 0, 0];
    const wrong: string[] = [];
    for (const speed of [SPEED_MIN, CRUISE_SPEED, SPEED_MAX])
      for (let seed = 1; seed <= 10; seed++) {
        let [broken, waiting] = [0, 0];
        along(seed, speed, false, () => broken >= 4 && waiting === 0, (turned, t, enough, year, { nights, unseen }) => {
          if (nights > broken) {
            broken = nights;
            waiting++;
            if (!unseen) dawns++;
          }
          // It was asked for and there is time, and no such tunnel goes by while one is asked for.
          if (turned !== (waiting > 0 && enough)) wrong.push(`seed ${seed} at ${speed} m/s after ${t} s`);
          if (turned) {
            turns++;
            together += waiting - 1;
            waiting = 0;
          }
          if (year.due !== waiting > 0) wrong.push(`seed ${seed} at ${speed} m/s after ${t} s: due`);
        });
        days += broken;
      }
    expect(wrong).toEqual([]);
    expect(turns).toBe(days - together);
    expect(days).toBeGreaterThanOrEqual(120);
    expect(dawns).toBeGreaterThan(10);
    // A second day seldom breaks before a tunnel comes.
    expect(together / days).toBeLessThan(0.1);
  }, 30000);

  it('and with the hour held, at least a day apart, in the first tunnel after that', () => {
    for (const speed of [SPEED_MIN, CRUISE_SPEED, SPEED_MAX])
      for (let seed = 1; seed <= 4; seed++) {
        let last = 0;
        let turns = 0;
        along(seed, speed, true, (t) => t > 4 * DAY_LENGTH_S, (turned, t, enough, year) => {
          if (year.due && enough) expect.unreachable(`seed ${seed} at ${speed} m/s after ${t} s`);
          if (!turned) return;
          expect(enough).toBe(true);
          expect(t - last).toBeGreaterThan(DAY_LENGTH_S - 0.2);
          last = t;
          turns++;
        });
        expect(turns).toBeGreaterThan(0);
      }
  }, 30000);
});
