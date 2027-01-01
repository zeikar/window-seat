import { describe, expect, it } from 'vitest';
import { DAY_START_REST_S, DAY_TUNNEL, HOUR_SWITCH_S, SEASON_TURN } from '../config';
import { GOLDEN_HOUR, NIGHT, SUMMER_DAY } from '../palette';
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

  describe('as another season comes over in a tunnel (#370)', () => {
    const other = (name: number): Skies => createSkies({ ...SUMMER_DAY, stars: name });
    const turned: DayHours = { day: other(1), golden: other(2), dusk: other(3), night: other(4) };
    /** A day of four hours, its night about to end, `hidden` (m) from distance 0 on. */
    function inTunnel(hidden: number, at = 3, auto = true) {
      const line: DayLine = { hiddenAhead: (x) => (x >= 0 ? Math.max(hidden - x, 0) : 0), tunnelAhead: () => Infinity, stopAhead: () => Infinity };
      const station = { rest: 10, exit: 'open', passage: 60 } as const;
      const clock = new DayClock([{ hour: 'day', ...station }, { hour: 'golden', ...station }, { hour: 'dusk', ...station }, { hour: 'night', rest: 10, exit: 'tunnel', passage: 8 }], line, { at, restLeft: 0.01 });
      const told: { from: Hour; to: Hour; share: number; quick: boolean }[] = [];
      const put: Hour[] = [];
      const live = {
        put: (hour: Hour) => void put.push(hour),
        pass: (from: Hour, to: Hour, share: number, _sun: number, quick = false) => void told.push({ from, to, share, quick }),
        copyTo: (out: ReturnType<typeof createSkies>) => void mixSkiesInto(NIGHT, NIGHT, 0, out),
      };
      const day = new PassingDay({ clock, hours: [SUMMER_DAY, GOLDEN_HOUR, GOLDEN_HOUR, NIGHT], auto, live }, at);
      /** Ride on at 20 m/s, from `from` (m), until something is put, and tell where. */
      const on = (from: number): number => {
        let x = from;
        for (; put.length === 0 && x < 1e4; x += 1) day.update(0.05, x, 20);
        return x;
      };
      return { clock, day, told, put, on };
    }

    it('goes from the old night to the new day in one passage, by steps, and is there before the light', () => {
      // The shortest, too, that a night ends in.
      for (const hidden of [400, 20 * (DAY_TUNNEL.leastS + DAY_TUNNEL.marginS) + 1]) {
        const { clock, day, told, put, on } = inTunnel(hidden);
        day.update(0.05, 0, 20);
        expect(clock.unseen).toBe(true);
        day.turnUnseen(turned);
        expect([day.turns, day.switching, day.hour, clock.from, clock.resting]).toEqual([true, false, 0, 0, true]);
        const there = on(1);
        expect(hidden - there).toBeGreaterThanOrEqual(20 * DAY_TUNNEL.marginS - 1);
        expect([put, day.turns]).toEqual([[turned.day], false]);
        const way = told.filter(({ to }) => to === turned.day);
        expect(way[0]!.from).toEqual({ clear: NIGHT, rainy: NIGHT });
        way.reduce((before, { share, quick }) => {
          expect(quick).toBe(false);
          expect(share - before).toBeLessThanOrEqual(1.6 * Math.max(0.05 / SEASON_TURN.lightS, 1 / (hidden - 20 * DAY_TUNNEL.marginS)));
          return share;
        }, 0);
        expect(way.at(-1)!.share).toBeGreaterThan(0.99);
        // The day goes on from its rest.
        day.update(0.05, 1e5, 20);
        expect([clock.from, clock.resting]).toEqual([0, true]);
      }
    });

    it('goes to the hour held, in the new season, and to one chosen on the way, each before the light', () => {
      for (const hidden of [400, SEASON_TURN.leastS * 20]) {
        const held = inTunnel(hidden, 1, false);
        held.day.turnUnseen(turned);
        expect(hidden - held.on(0)).toBeGreaterThanOrEqual(20 * DAY_TUNNEL.marginS - 1);
        expect(held.put).toEqual([turned.golden]);
      }
      const chosen = inTunnel(100, 1, false);
      chosen.day.turnUnseen(turned);
      chosen.day.update(0.05, 1, 20);
      chosen.day.hold(3);
      expect([chosen.day.turns, chosen.day.switching, chosen.day.hour]).toEqual([true, true, 3]);
      expect(100 - chosen.on(2)).toBeGreaterThanOrEqual(20 * DAY_TUNNEL.marginS - 1);
      expect(chosen.put).toEqual([turned.night]);
    });

    it('has an evening that is on its way stand where it is, in the new season, and go on after it', () => {
      const { clock, day, put, told, on } = inTunnel(1000, 0);
      for (let i = 0; i < 600; i++) day.update(0.05, -1000, 20);
      const { share } = clock;
      expect(share).toBeGreaterThan(0.2);
      day.turnUnseen(turned);
      on(0);
      expect(clock.share).toBe(share);
      expect((put[0] as Skies).clear.stars).toBeCloseTo(1 + share, 9);
      expect((put[0] as Skies).clear.sunAzimuthDeg).toBeCloseTo(SUMMER_DAY.sunAzimuthDeg, 9);
      day.update(0.05, 500, 20);
      expect(told.at(-1)).toMatchObject({ from: turned.day, to: turned.golden, share: clock.share });
      expect(clock.share).toBeGreaterThan(share);
    });

    it('has the sun of such an evening where the clock has it, half across', () => {
      // Out of the dark it has ridden while the sun set out across, and into the next tunnel with it on its way.
      const line: DayLine = { hiddenAhead: (x) => (x >= 0 ? 400 - x : 0), tunnelAhead: () => Infinity, stopAhead: () => Infinity };
      const clock = new DayClock([{ hour: 'day', rest: 10, exit: 'open', passage: 60, crosses: true }, { hour: 'golden', rest: 10, exit: 'open', passage: 60 }], line, { restLeft: 0.01 });
      const put: Hour[] = [];
      const day = new PassingDay({ clock, hours: HOURS, auto: true, live: { put: (hour) => void put.push(hour), pass: () => {}, copyTo: (out) => void mixSkiesInto(SUMMER_DAY, SUMMER_DAY, 0, out) } }, 0);
      for (let i = 0; i < 1e4 && !(clock.crossing && clock.sun > 0.4); i++) day.update(0.05, -1000, 20);
      expect(Math.abs(clock.sun - clock.share)).toBeGreaterThan(0.05);
      const [noon, evening] = [createSkies(SUMMER_DAY), createSkies(GOLDEN_HOUR)];
      day.turnUnseen({ day: noon, golden: evening, dusk: evening, night: evening });
      for (let x = 0; put.length === 0; x++) day.update(0.05, x, 20);
      const [from, to] = [SUMMER_DAY.sunAzimuthDeg, GOLDEN_HOUR.sunAzimuthDeg];
      expect((put[0] as Skies).clear.sunAzimuthDeg).toBeCloseTo(from + (to - from) * clock.sun, 6);
    });

    it('leaves the hours chosen after it their own pace in the open', () => {
      const { day, told, on } = inTunnel(400);
      day.update(0.05, 0, 20);
      day.turnUnseen(turned);
      on(1);
      day.hold(1);
      expect([day.switching, day.turns]).toEqual([true, false]);
      told.length = 0;
      for (let i = 0; i < 5; i++) day.update(0.05, 1000, 20);
      expect(told).toHaveLength(5);
      expect(told.at(-1)!.share).toBeLessThan(0.5);
    });

    it('stands as the ride pauses in the dark, and is there at once where all has to be whole', () => {
      const { day, put } = inTunnel(400);
      day.update(0.05, 0, 20);
      day.turnUnseen(turned);
      day.update(0.05, 1, 20);
      day.settle();
      expect([put, day.turns]).toEqual([[], true]);
      day.arrive();
      day.arrive();
      expect([put, day.turns]).toEqual([[turned.day], false]);
      // And a season put at once takes the place of one on its way.
      day.turnUnseen(turned);
      day.turn(turned);
      expect([put.length, day.turns]).toEqual([2, false]);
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
