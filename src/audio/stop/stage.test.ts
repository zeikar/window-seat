import { describe, expect, it } from 'vitest';
import type { Season } from '../../sim/season';
import { LIFE } from '../../sim/seasonLife';
import { nextStop } from '../../world/line';
import { paddiesRound } from '../outside/distant';
import { OPEN, openDoor, SHUT, shutDoor } from './doors';
import { insects, type Hour } from './insects';
import { Filter, STOP_RATE, through } from './kit';
import { hasMelody, MELODY_MAX_S, melodyOf } from './melody';
import { makeStop, type Placer, type Stereo } from './stage';

const SEED = 7;

/** The stations a ride passes, one after another. */
function stations(seed: number, count: number): number[] {
  const ids: number[] = [];
  for (let at = 0; ids.length < count; ) {
    const { id, stop } = nextStop(seed, at);
    ids.push(id);
    at = stop;
  }
  return ids;
}

/** Where the train stands at those stations. */
function stops(seed: number, count: number): number[] {
  const at: number[] = [];
  while (at.length < count) at.push(nextStop(seed, at.at(-1) ?? 0).stop);
  return at;
}

const pitches = (seed: number, station: number): string => melodyOf(seed, station).map((n) => n.pitch).join(' ');

describe("a station's melody", () => {
  it('is the same each time, and not its neighbours\'', () => {
    for (const seed of [1, 7, 42]) {
      const ids = stations(seed, 60).filter((id) => hasMelody(seed, id));
      for (const [i, id] of ids.entries()) {
        expect(melodyOf(seed, id)).toEqual(melodyOf(seed, id));
        for (const other of ids.slice(i + 1, i + 6)) expect(pitches(seed, id)).not.toBe(pitches(seed, other));
      }
    }
  });

  it('fits its time, stays in a loudspeaker\'s range and in its key', () => {
    for (let id = 0; id < 600; id++) {
      const notes = melodyOf(SEED, id);
      const last = notes.at(-1)!;
      expect(last.at).toBeGreaterThan(3.2);
      expect(last.at).toBeLessThan(MELODY_MAX_S - 1.1);
      for (const { pitch } of notes) {
        expect(pitch).toBeGreaterThanOrEqual(53);
        expect(pitch).toBeLessThanOrEqual(97);
      }
      expect(new Set(notes.map((n) => n.pitch % 12)).size).toBeLessThanOrEqual(7);
    }
  });

  it('is missing at some stations, not at most', () => {
    const with_ = stations(SEED, 200).filter((id) => hasMelody(SEED, id)).length;
    expect(with_).toBeGreaterThan(120);
    expect(with_).toBeLessThan(170);
  });
});

describe('a door', () => {
  /** The mean level between two moments (s), in dB. */
  const level = (x: Float32Array, from: number, to: number): number => {
    const part = x.subarray(Math.round(from * STOP_RATE), Math.round(to * STOP_RATE));
    return 10 * Math.log10(part.reduce((sum, v) => sum + v * v, 0) / part.length + 1e-12);
  };
  const met = SHUT.moves + SHUT.slide;

  it('meets well above its air and its run, and all at once', () => {
    for (const variation of [1, 2, 3, 99]) {
      const shut = shutDoor(variation);
      const slam = level(shut, met, met + 0.1);
      expect(slam).toBeGreaterThan(level(shut, 0.05, 0.45) + 8);
      expect(slam).toBeGreaterThan(level(shut, 0.6, 1.5) + 8);
      // Within a hundredth of a second it is there: a blow, not a swell.
      expect(level(shut, met, met + 0.01)).toBeGreaterThan(slam + 2);
      expect(level(shut, met - 0.02, met)).toBeLessThan(slam - 12);
    }
  });

  it('rings on in the car after it, and dies away', () => {
    const shut = shutDoor(5);
    const slam = level(shut, met, met + 0.1);
    expect(level(shut, met + 0.25, met + 0.35)).toBeGreaterThan(slam - 32);
    expect(level(shut, 2.7, 2.9)).toBeLessThan(slam - 60);
    expect(level(openDoor(5), 2.7, 2.9)).toBeLessThan(slam - 60);
  });

  it('blows before it runs, and stops softer at the end of its rail', () => {
    const open = openDoor(5);
    const shut = shutDoor(5);
    expect(level(open, OPEN.moves + OPEN.slide, OPEN.moves + OPEN.slide + 0.1)).toBeLessThan(level(shut, met, met + 0.1) - 3);
    expect(level(shut, 0.02, 0.1)).toBeGreaterThan(level(shut, 0.3, 0.45));
  });

  it('is not the same twice, but the same for the same station', () => {
    expect(shutDoor(5)).toEqual(shutDoor(5));
    expect(shutDoor(5)).not.toEqual(shutDoor(6));
  });
});

describe('a stop in its place', () => {
  /** Notes what is put where, and hands it to both ears by the side it comes from. */
  const places: [number, number][] = [];
  const placer: Placer = (along, out) => {
    places.push([along, out]);
    return {
      add(x, left, right, i) {
        left[i]! += along > 0 ? x : x / 2;
        right[i]! += along > 0 ? x / 2 : x;
      },
    };
  };
  const station = stations(SEED, 20).find((id) => hasMelody(SEED, id))!;
  const request = { seed: SEED, station, stop: 9000, doors: 'right', hour: 'day', opening: false } as const;

  it('lies outside the window with the doors on the right, and behind the seat with them on the left', () => {
    places.length = 0;
    makeStop(request, placer);
    expect(places.length).toBeGreaterThan(10);
    expect(places.every(([, out]) => out > 0)).toBe(true);
    places.length = 0;
    makeStop({ ...request, doors: 'left', hour: 'dusk' }, placer);
    expect(places.every(([, out]) => out < 0)).toBe(true);
  }, 20_000);

  it('has room to spare, is sound all through, and is the same each time', () => {
    const sounds = makeStop(request, placer);
    expect(Object.keys(sounds).sort()).toEqual(['chime', 'melody', 'open', 'outside', 'shut', 'whistle']);
    for (const stereo of Object.values(sounds) as Stereo[]) {
      for (const ear of stereo) {
        const peak = ear.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
        expect(peak).toBeGreaterThan(0.002);
        expect(peak).toBeLessThan(0.95);
        expect(ear.every(Number.isFinite)).toBe(true);
      }
    }
    expect(makeStop(request, placer).shut).toEqual(sounds.shut);
  }, 20_000);

  it('has the insects of the hour: other ones by day, at the golden hour, at dusk and by night', () => {
    const singers = (hour: Hour): number => insects(hour, 5).length;
    expect([singers('day'), singers('golden'), singers('dusk'), singers('night')]).toEqual([3, 3, 5, 4]);
    // The night's are the dusk's without the last cicada; no other two hours share a singer.
    const [day, golden, dusk, night] = (['day', 'golden', 'dusk', 'night'] as const).map((hour) => insects(hour, 5).map(({ sound }) => sound));
    expect(dusk!.slice(0, 4)).toEqual(night);
    for (const sound of day!) expect([...golden!, ...dusk!].some((other) => other.every((x, i) => x === sound[i]))).toBe(false);
  }, 20_000);

  it('has those of them the season has: none in winter, whose open air is a little duller, and more crickets in autumn (#365)', () => {
    const hours = ['day', 'golden', 'dusk', 'night'] as const;
    const singers = (season: Season): number[] => hours.map((hour) => insects(hour, 5, season).length);
    expect([singers('autumn'), singers('winter'), singers('spring')]).toEqual([[0, 4, 4, 4], [0, 0, 0, 0], [0, 0, 4, 4]]);
    const [summer, autumn] = (['summer', 'autumn'] as const).map((season) => insects('night', 5, season));
    expect(autumn!.map(({ sound }) => sound)).toEqual(summer!.map(({ sound }) => sound));
    for (const [i, { level }] of autumn!.entries()) expect(level).toBeCloseTo(summer![i]!.level * LIFE.crickets.autumn, 9);
    const wet = stops(SEED, 20).find((stop) => paddiesRound(SEED, stop).length > 0)!;
    const at = (season: Season) => makeStop({ ...request, stop: wet, hour: 'night', season, opening: true }, placer);
    const [winter, spring, fall] = [at('winter'), at('spring'), at('autumn')];
    expect([winter.overcast, fall.overcast, spring.overcast !== undefined]).toEqual([undefined, undefined, true]);
    const power = (x: Float32Array): number => x.reduce((sum, v) => sum + v * v, 0);
    expect(power(winter.outside[0])).toBeGreaterThan(0);
    // By day autumn has the same air, and nobody in it either.
    const air = makeStop({ ...request, stop: wet, season: 'autumn', opening: true }, placer).outside[0];
    const high = (x: Float32Array): number => power(through(x.slice(), [new Filter('high', 1500)]));
    expect(10 * Math.log10(power(winter.outside[0]) / power(air))).toBeGreaterThan(-4);
    expect(10 * Math.log10(high(winter.outside[0]) / high(air))).toBeLessThan(-6);
    // The doors, the chime and all else are the same.
    expect(winter.shut).toEqual(spring.shut);
  }, 20_000);

  it('has the frogs of the paddies round it by night, from where they lie, and none where there are no paddies', () => {
    const outside = (stop: number, hour: Hour): [Stereo, string[]] => {
      places.length = 0;
      const { outside } = makeStop({ ...request, stop, hour, opening: true }, placer);
      return [outside, places.map(String)];
    };
    const wet = stops(SEED, 20).find((stop) => paddiesRound(SEED, stop).length > 0)!;
    const dry = stops(SEED, 20).find((stop) => paddiesRound(SEED, stop).length === 0)!;
    const [[night, sung], [quiet, unsung]] = [outside(wet, 'night'), outside(dry, 'night')];
    // Placed twice over: once for an open sky and once for a closed one (#191).
    expect([...new Set(sung.filter((place) => !unsung.includes(place)))]).toEqual(paddiesRound(SEED, wet).map(({ along, out }) => `${along},${out}`));
    // Faint: under the crickets by the platform, but there.
    const power = (x: Float32Array): number => x.reduce((sum, v) => sum + v * v, 0);
    const frogs = power(night[0].map((x, i) => x - quiet[0][i]!)) / power(quiet[0]);
    expect(10 * Math.log10(frogs)).toBeLessThan(-3);
    expect(10 * Math.log10(frogs)).toBeGreaterThan(-30);
    expect(outside(wet, 'dusk')[1]).toEqual(outside(dry, 'dusk')[1]);
  }, 20_000);

  it("has nothing but those frogs under a closed sky, and louder; nothing where or when there are none (#191)", () => {
    const at = (some: boolean, hour: Hour) => {
      const stop = stops(SEED, 20).find((stop) => paddiesRound(SEED, stop).length > 0 === some)!;
      places.length = 0;
      return { ...makeStop({ ...request, stop, hour, opening: true }, placer), paddies: paddiesRound(SEED, stop) };
    };
    const { outside, overcast, paddies } = at(true, 'night');
    const theirs = paddies.map(({ along, out }) => `${along},${out}`);
    // The open sky's part has them as they were, the closed one's alone after it.
    expect(places.map(String).filter((place) => theirs.includes(place))).toHaveLength(2 * theirs.length);
    const share = (x: Float32Array): number => x.reduce((sum, v, i) => sum + v * overcast![0][i]!, 0) / overcast![0].reduce((sum, v) => sum + v * v, 0);
    // How much of it is in the open sky's part tells how much louder it is than there.
    expect(-20 * Math.log10(share(outside[0]))).toBeGreaterThan(2);
    expect(-20 * Math.log10(share(outside[0]))).toBeLessThan(6);
    expect(at(false, 'night').overcast).toBeUndefined();
    expect(at(true, 'dusk').overcast).toBeUndefined();
  }, 20_000);

  it('makes only what is heard where the ride opens', () => {
    expect(Object.keys(makeStop({ ...request, opening: true }, placer)).sort()).toEqual(['chime', 'outside', 'shut']);
  }, 20_000);
});
