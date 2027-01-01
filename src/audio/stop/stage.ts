import { hash, hash01 } from '../../sim/random';
import type { Season } from '../../sim/season';
import { LIFE } from '../../sim/seasonLife';
import type { DoorSide } from '../../world/line';
import { distantFrogs } from '../outside/distant';
import { RAIN_FROGS } from '../outside/tone';
import { openDoor, shutDoor } from './doors';
import { insects, SONG_S, type Hour } from './insects';
import { decibels, Filter, samples, through, type Samples } from './kit';
import { hasMelody, MELODY_MAX_S, melodyOf, play } from './melody';
import { doorChime, openAir, platformSpeaker, whistle } from './platform';
import { BEHIND, DOORS_OUT, type Part } from './scene';

/*
 * A stop's sounds put in their places round the seat: all that is played of them, in two channels,
 * made once for each station.
 */

/** Puts one channel at a place for two ears, sample by sample (../place.ts). */
export interface Placing {
  add(x: number, left: Float32Array, right: Float32Array, i: number): void;
}

/** The place `along` the line ahead of the seat and `out` from the window (m), behind the seat where negative. */
export type Placer = (along: number, out: number) => Placing;

export type Stereo = readonly [Samples, Samples];

export interface StopRequest {
  readonly seed: number;
  readonly station: number;
  /** Where the train stands (m along the line): the frogs of the paddies round it are the land's (../outside/distant.ts). */
  readonly stop: number;
  /** The side the doors open on: the right is the window's. */
  readonly doors: DoorSide;
  readonly hour: Hour;
  /** Summer unless given. */
  readonly season?: Season;
  /** The ride opens here: only what is heard there is made. */
  readonly opening: boolean;
}

export type StopSounds = Readonly<Partial<Record<Part, Stereo>>> & {
  /** Everything beyond the doors that goes on and on: a loop. */
  readonly outside: Stereo;
  /** What is left of it under a closed sky, if anything is: the night's frogs, louder. The rain itself is the audio thread's (../outside/rain.ts). */
  readonly overcast?: Stereo;
};

/** How loud each part is at the ear (dB, against its maker's own level), full scale being 1. */
const LEVELS_DB = { doors: -5.5, melody: -18, whistle: -18, chime: -17.5, insects: -20, air: -34 } as const;
/** In winter the land is a little duller: its open air is softened above this (Hz). */
const WINTER_AIR_HZ = 700;

/**
 * The doorways of a car open and shut together, but not quite. Ours: along the line (m), how much softer than the
 * nearest (dB), from when to when it may be late (s), and what comes through of it (Hz). The last two are the next car's.
 */
const DOORWAYS = [
  [3.3, 0, 0, 0, 16000], [-3.9, -5, 0.018, 0.06, 9000], [9.8, -10, 0.05, 0.13, 4200], [-10.6, -11, 0.09, 0.19, 3600],
  [-17.5, -15, 0.24, 0.42, 1300],
] as const;

/** The platform's nearest loudspeaker, and the guard at the train's tail: along, and out from the doors' side of the car (m). */
const SPEAKER = [5.5, 4] as const;
const GUARD_AT = [-21, 1.6] as const;

/** Makes what is heard of one stop. The same request, the same samples. */
export function makeStop({ seed, station, stop, doors, hour, season = 'summer', opening }: StopRequest, placer: Placer): StopSounds {
  const variation = hash(seed, station, 0x57a6);
  const behind = doors === 'left';
  const put = (parts: readonly Heard[], seconds: number, echo = true): Stereo => heard(parts, seconds, placer, behind, echo);
  /** A place beyond the doors, `out` from the car's side. */
  const beyond = (along: number, out: number): readonly [number, number] => [along, behind ? DOORS_OUT.left - out : DOORS_OUT.right + out];

  const doorways = (make: (variation: number) => Samples, salt: number): Heard[] =>
    DOORWAYS.map(([along, db, soonest, latest, above], i) => ({
      sound: through(make(hash(variation, i, salt)), [new Filter('low', above)]),
      at: soonest + (latest - soonest) * hash01(variation, i, salt + 7),
      db: LEVELS_DB.doors + db,
      place: [along, DOORS_OUT[doors]],
    }));
  const croak = hour === 'night' ? LIFE.frogs[season] : 0;
  const frogs = (croak > 0 ? distantFrogs(seed, stop) : []).map(({ sound, along, out, level }): Heard => ({ sound, at: 0, db: LEVELS_DB.insects + 20 * Math.log10(level * croak), place: [along, out] }));
  const air = (own: number): Samples => (season === 'winter' ? through(openAir(own, SONG_S), [new Filter('low', WINTER_AIR_HZ)]) : openAir(own, SONG_S));
  const outside = put(
    [
      ...insects(hour, variation, season).map(({ sound, along, out, level }): Heard => ({ sound, at: 0, db: LEVELS_DB.insects + 20 * Math.log10(level), place: beyond(along, out) })),
      ...frogs,
      { sound: air(variation), at: 0, db: LEVELS_DB.air, place: beyond(-1.5, 3) },
      { sound: air(variation ^ 1), at: 0, db: LEVELS_DB.air, place: beyond(4, 3) },
    ],
    SONG_S,
    false,
  );
  const overcast = frogs.length > 0 ? { overcast: put(frogs.map((frog) => ({ ...frog, db: frog.db + 20 * Math.log10(1 + RAIN_FROGS.more) })), SONG_S, false) } : {};
  const chime = put([{ sound: doorChime(), at: 0, db: LEVELS_DB.chime, place: [3.3, DOORS_OUT[doors]] }, { sound: doorChime(), at: 0.011, db: LEVELS_DB.chime - 2, place: [-3.9, DOORS_OUT[doors]] }], 1.1);
  const shut = put(doorways(shutDoor, 1), 3.2);
  if (opening) return { outside, ...overcast, chime, shut };
  const sounds: { -readonly [K in keyof StopSounds]: StopSounds[K] } = { outside, ...overcast, chime, shut, open: put(doorways(openDoor, 2), 3.2) };
  sounds.whistle = put([{ sound: whistle(variation), at: 0, db: LEVELS_DB.whistle, place: beyond(...GUARD_AT) }], 1);
  if (hasMelody(seed, station)) {
    const tune = platformSpeaker(play(melodyOf(seed, station), MELODY_MAX_S));
    sounds.melody = put([{ sound: tune, at: 0, db: LEVELS_DB.melody, place: beyond(...SPEAKER) }], MELODY_MAX_S);
  }
  return sounds;
}

interface Heard {
  readonly sound: Samples;
  readonly at: number;
  readonly db: number;
  /** Along the line, and out from the window (m). */
  readonly place: readonly [number, number];
}

/** Puts sounds in their places, and the carriage's echo round them. */
function heard(parts: readonly Heard[], seconds: number, placer: Placer, behind: boolean, echo: boolean): Stereo {
  const length = samples(seconds);
  const [left, right] = [new Float32Array(length), new Float32Array(length)];
  for (const { sound, at, db, place } of parts) {
    const own = behind ? through(sound.slice(), [new Filter('low', BEHIND.above, 0.55)]) : sound;
    const level = decibels(db + (behind ? BEHIND.db : 0));
    const placing = placer(...place);
    const from = samples(at);
    for (let n = 0; n < own.length && from + n < length; n++) placing.add(own[n]! * level, left, right, from + n);
  }
  if (echo) {
    addEcho(left, ECHO_PATHS[0]);
    addEcho(right, ECHO_PATHS[1]);
    // Nothing is cut off at the end.
    const fade = samples(0.12);
    for (let n = 0; n < fade; n++) {
      left[length - 1 - n]! *= n / fade;
      right[length - 1 - n]! *= n / fade;
    }
  }
  return [left, right];
}

/** The carriage's own short echo, along other ways to each ear (s). */
const ECHO_PATHS = [[0.0163, 0.0209, 0.0271], [0.0179, 0.0223, 0.0293]] as const;
const ECHO = { decay: 0.24, level: 0.16, dull: 0.5 } as const;

function addEcho(sound: Samples, paths: readonly number[]): void {
  const dry = sound.slice();
  for (const seconds of paths) {
    const line = new Float32Array(samples(seconds));
    const back = 10 ** ((-3 * seconds) / ECHO.decay);
    let dull = 0;
    for (let n = 0, at = 0; n < sound.length; n++, at = at + 1 === line.length ? 0 : at + 1) {
      const late = line[at]!;
      dull += (late - dull) * ECHO.dull;
      line[at] = dry[n]! + dull * back;
      sound[n]! += dull * ECHO.level;
    }
  }
}

