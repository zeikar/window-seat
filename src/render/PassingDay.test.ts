import { describe, expect, it } from 'vitest';
import { DAY_START_REST_S, HOUR_SWITCH_S } from '../config';
import { GOLDEN_HOUR, SUMMER_DAY } from '../palette';
import { DayClock, type DayLine } from '../sim/DayClock';
import { createSkies, mixHours, mixSkiesInto, type DayHours, type Hour, type Skies } from './hours';
import { PassingDay } from './PassingDay';

const LINE: DayLine = { hiddenAhead: () => 0, tunnelAhead: () => Infinity, stopAhead: () => Infinity };
const HOURS = [SUMMER_DAY, GOLDEN_HOUR];

/** A day of short rests over a live hour that only tells what it was asked. */
function setup({ auto = true, atOnce = false, at = 0 } = {}) {
  const clock = new DayClock(
    [
      { hour: 'day', rest: 10, exit: 'open', passage: 60 },
      { hour: 'golden', rest: 10, exit: 'open', passage: 60 },
    ],
    LINE,
    { at },
  );
  const name = (hour: Hour): string => (hour === SUMMER_DAY ? 'day' : hour === GOLDEN_HOUR ? 'golden' : 'between');
  const told: string[] = [];
  const passes: { from: Hour; share: number; sun: number; quick: boolean }[] = [];
  const put: Hour[] = [];
  const mode = { atOnce };
  const inForce = mixHours(SUMMER_DAY, GOLDEN_HOUR, 0.3);
  const day = new PassingDay({
    clock,
    hours: HOURS,
    auto,
    atOnce: () => mode.atOnce,
    live: {
      put: (hour) => {
        put.push(hour);
        told.push(name(hour));
      },
      pass: (from, to, share, sun, quick = false) => {
        const way = `${name(from)}>${name(to)}`;
        if (told.at(-1) !== way) told.push(way);
        passes.push({ from, share, sun, quick });
      },
      copyTo: (out) => void mixSkiesInto(inForce, inForce, 0, out),
    },
  });
  const run = (seconds: number): void => {
    for (let i = 0; i < Math.round(seconds * 20); i++) day.update(0.05, i, 25);
  };
  return { clock, day, told, put, passes, mode, inForce, run };
}

describe('the passing day', () => {
  it('asks for nothing at rest, for the way between two hours as it passes, and for the hour itself as it arrives', () => {
    const { clock, day, told, passes, run } = setup();
    run(9.9);
    expect(told).toEqual([]);
    run(20);
    expect(passes.at(-1)).toMatchObject({ share: clock.share, sun: clock.sun, quick: false });
    run(160);
    expect(told).toEqual(['day>golden', 'golden', 'golden>day', 'day', 'day>golden']);
    // Paused, the day stands.
    const { share } = clock;
    for (let i = 0; i < 100; i++) day.update(0, 0, 0);
    expect(clock.share).toBe(share);
  });

  it('comes to a chosen hour evenly from whatever is in force, then holds it', () => {
    const { clock, day, told, passes, inForce, run } = setup();
    run(30);
    const { share } = clock;
    told.length = passes.length = 0;
    day.hold(1);
    expect([day.auto, day.switching]).toEqual([false, true]);
    run(HOUR_SWITCH_S - 0.1);
    expect(told).toEqual(['between>golden']);
    expect(passes[0]!.from).toEqual({ clear: inForce, rainy: inForce });
    let last = 0;
    for (const { share: at, sun, quick } of passes) {
      expect([sun, quick]).toEqual([at, true]);
      expect(at - last).toBeGreaterThan(0);
      expect(at - last).toBeLessThan((1.51 * 0.05) / HOUR_SWITCH_S);
      last = at;
    }
    run(200);
    expect(told).toEqual(['between>golden', 'golden']);
    expect(clock.share).toBe(share);
  });

  it('changes nothing for an hour it is at already', () => {
    const { day, told, run } = setup();
    day.hold(0);
    run(100);
    expect(told).toEqual([]);
    expect(day.auto).toBe(false);
  });

  it('goes on from the hour in force, resting there first as a ride begins', () => {
    const { clock, day, told, run } = setup({ auto: false });
    day.hold(1);
    // Chosen while the evening is still on its way: it comes first.
    run(1);
    day.goOn();
    run(HOUR_SWITCH_S);
    expect(told).toEqual(['between>golden', 'golden']);
    expect([day.auto, clock.from, clock.resting]).toEqual([true, 1, true]);
    run(DAY_START_REST_S - 3);
    expect(told).toHaveLength(2);
    run(10);
    expect(told.at(-1)).toBe('golden>day');
  });

  it('comes all at once where no time passes, and is whole as the ride pauses midway', () => {
    const frozen = setup({ auto: false, atOnce: true });
    frozen.day.hold(1);
    expect([frozen.told, frozen.day.switching]).toEqual([['golden'], false]);
    const paused = setup({ auto: false });
    paused.day.hold(1);
    paused.run(1);
    paused.day.settle();
    expect(paused.told).toEqual(['between>golden', 'golden']);
    paused.day.settle();
    expect(paused.told).toHaveLength(2);
  });

  describe('in another season', () => {
    const other = (stars: number): Skies => createSkies({ ...SUMMER_DAY, stars });
    const turned: DayHours = { day: other(1), golden: other(2), dusk: other(3), night: other(4) };

    it('puts the hour it rests in or holds there again, and one still on its way whole', () => {
      for (const [auto, hold, at] of [[true, null, 0], [false, 0, 0], [false, 1, 1]] as const) {
        const { day, put, run } = setup({ auto });
        if (hold !== null) day.hold(hold);
        run(1);
        put.length = 0;
        day.turn(turned);
        expect(put).toEqual([at === 0 ? turned.day : turned.golden]);
        expect([day.switching, day.hours[1]]).toEqual([false, turned.golden]);
      }
    });

    it('puts what lies between two hours there from its own, and goes on between those', () => {
      const { clock, day, put, passes, run } = setup();
      run(30);
      put.length = 0;
      day.turn(turned);
      expect((put[0] as Skies).clear.stars).toBeCloseTo(1 + clock.share, 9);
      run(0.05);
      expect(passes.at(-1)!.from).toBe(turned.day);
    });
  });

  it('tells the hour it is now: the nearer of two as it passes, and one the rider chose from that moment', () => {
    const { clock, day, run } = setup();
    expect(day.hour).toBe(0);
    while (clock.share < 0.49) run(0.05);
    expect(day.hour).toBe(0);
    while (clock.share < 0.51) run(0.05);
    expect(day.hour).toBe(1);
    day.hold(0);
    expect(day.hour).toBe(0);
    run(HOUR_SWITCH_S + 1);
    expect(day.hour).toBe(0);
    day.goOn();
    expect(day.hour).toBe(0);
  });
});
