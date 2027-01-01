import { describe, expect, it } from 'vitest';
import { SEASON_TURN } from '../config';
import { GOLDEN_HOUR } from '../palette';
import { createSkies, type DayHours } from './hours';
import { LiveSeason } from './LiveSeason';
import { createLook } from './toon';

/** The parts of a season that only tell what they were asked: `slots` to write again, and a light that takes `light` frames. */
function parts(slots = 3, light = 0, sheets = 0) {
  const look = createLook(GOLDEN_HOUR);
  const told: string[] = [];
  const one = createSkies(GOLDEN_HOUR);
  const hours: DayHours = { day: one, golden: one, dusk: one, night: one };
  const given: DayHours[] = [];
  const left = { slots: 0, light: 0 };
  /** What is printed ahead of a season, `sheets` of them, to hang one a frame. */
  const hanging = { left: 0 };
  const prints = {
    turn: () => void (hanging.left = sheets),
    next: () => {
      if (hanging.left === 0) return false;
      hanging.left--;
      tell('sheet');
      return true;
    },
    finish: () => {
      if (hanging.left > 0) tell('hung');
      hanging.left = 0;
    },
  };
  const tell = (what: string): void => void told.push(`${what} ${look.season}`);
  const world = {
    renew: () => tell('chunks'),
    startRenewal: () => {
      left.slots = slots;
      tell('kinds');
    },
    renewNext: () => {
      if (left.slots === 0) return false;
      left.slots--;
      tell('slot');
      return true;
    },
  };
  const trees = { seenFrom: null as number | null };
  const day = {
    turn: (to: DayHours) => {
      given.push(to);
      left.light = 0;
      tell('hours');
    },
    turnUnseen: () => {
      left.light = light;
      tell('light');
    },
    get turns() {
      return left.light > 0;
    },
    arrive: () => {
      if (left.light > 0) tell('there');
      left.light = 0;
    },
  };
  /** The light in force, still to be whole. */
  const hour = {
    arriving: false,
    settle: () => {
      hour.arriving = false;
      tell('whole');
    },
  };
  const engine = { hidden: false, redraw: () => tell('drawn') };
  const season = new LiveSeason({ look, hours, world, trees, day, hour, prints, engine });
  /** Frames from `ahead` (m) to the light, `moved` (m) each, and what each was asked. */
  const ride = (ahead: number, moved: number): { ahead: number; told: string[]; seenFrom: number | null }[] => {
    const frames = [];
    for (let at = ahead; at > 0; at -= moved) {
      told.length = 0;
      season.update(at, moved);
      if (left.light > 0) left.light--;
      frames.push({ ahead: at, told: [...told], seenFrom: trees.seenFrom });
    }
    return frames;
  };
  return { look, told, given, hours, trees, engine, season, ride, left, hour };
}

describe('the live season', () => {
  it('puts another in force once and whole: the look first, which the rest asks, then the chunks and the hours, and the picture last, all of it in that one call', () => {
    const { season, told, given, hours } = parts();
    season.put('summer');
    expect([season.now, told]).toEqual(['summer', []]);
    season.put('autumn');
    season.put('autumn');
    expect(season.now).toBe('autumn');
    expect(told).toEqual(['chunks autumn', 'hours autumn', 'whole autumn', 'drawn autumn', 'whole autumn']);
    season.put('summer');
    // Summer's are the very hours it was given.
    expect(given.at(-1)).toBe(hours);
  });

  it('comes over behind a tunnel’s wall a bit a frame: the look at once, then a slot each, then the trees, measured from where they are seen again (#370)', () => {
    const { season, told, trees, ride } = parts(3, 20);
    season.turn('autumn', 700);
    expect([season.now, season.turning, told, trees.seenFrom]).toEqual(['autumn', true, ['kinds autumn', 'light autumn'], Infinity]);
    const frames = ride(300, 1);
    expect(frames.slice(0, 5).map((f) => [f.told, f.seenFrom])).toEqual([[['slot autumn'], Infinity], [['slot autumn'], Infinity], [['slot autumn'], Infinity], [[], 700], [[], 700]]);
    // No more is asked of any frame; the trees have the time there is, and are in sight again shortly before the light.
    expect(frames.slice(3).every((f) => f.told.length === 0)).toBe(true);
    expect(frames.find((f) => f.seenFrom === null)!.ahead).toBe(SEASON_TURN.forcedM);
    expect(season.turning).toBe(false);
  });

  it('hangs what was printed of the season ahead a sheet a frame, after the land, and the rest before the light; or all at once (#379)', () => {
    const { season, ride, told } = parts(3, 0, 4);
    season.turn('autumn', 700);
    expect(ride(300, 1).filter((f) => f.told.length > 0).map((f) => f.told)).toEqual([['slot autumn'], ['slot autumn'], ['slot autumn'], ['sheet autumn'], ['sheet autumn'], ['sheet autumn'], ['sheet autumn']]);
    season.turn('winter', 1700);
    told.length = 0;
    // Six frames in the dark: three for the land, two for the sheets, and the last does what is left.
    expect(ride(60, 10).map((f) => f.told)).toEqual([['slot winter'], ['slot winter'], ['slot winter'], ['sheet winter'], ['hung winter'], []]);
    season.put('spring');
    expect(told).toContain('hung spring');
    expect(told.indexOf('hung spring')).toBeLessThan(told.indexOf('drawn spring'));
  });

  it('is whole before the light comes back, however few frames there are (#370)', () => {
    const { season, trees, ride } = parts(8, 50);
    season.turn('autumn', 700);
    const frames = ride(75, 25);
    expect(frames.map((f) => f.told.length)).toEqual([1, 9, 0]);
    expect(frames[1]!.told.slice(-2)).toEqual(['there autumn', 'whole autumn']);
    expect([season.turning, trees.seenFrom]).toEqual([false, null]);
    // The light is there, but not yet whole.
    const late = parts(0, 0);
    late.season.turn('autumn', 700);
    late.hour.arriving = true;
    expect([late.ride(75, 25).map((f) => f.told), late.season.turning]).toEqual([[[], ['whole autumn'], []], false]);
    // None, as of a jump along the line out of the dark.
    season.turn('winter', 900);
    season.update(0, 300);
    expect([season.turning, trees.seenFrom]).toEqual([false, null]);
  });

  it('is done at once out of sight, as the page is seen again, and where the rider puts one meanwhile (#370)', () => {
    const { season, told, trees, engine, left } = parts(5, 50);
    season.turn('autumn', 700);
    engine.hidden = true;
    season.update(300, 1);
    expect([season.turning, trees.seenFrom, left]).toEqual([false, null, { slots: 0, light: 0 }]);
    engine.hidden = false;
    season.turn('winter', 1700);
    season.finish();
    expect([season.turning, trees.seenFrom, left]).toEqual([false, null, { slots: 0, light: 0 }]);
    season.turn('spring', 2700);
    told.length = 0;
    season.put('summer');
    expect([season.now, season.turning, trees.seenFrom]).toEqual(['summer', false, null]);
    expect(told[0]).toBe('chunks summer');
    season.update(300, 1);
    season.finish();
    expect(told).toHaveLength(5);
    // The very season that is coming: there at once.
    season.turn('autumn', 3700);
    season.put('autumn');
    expect([season.turning, left.slots]).toEqual([false, 0]);
  });
});
