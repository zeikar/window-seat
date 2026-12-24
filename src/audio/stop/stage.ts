import { hash } from '../../sim/random';
import { openDoor, shutDoor } from './doors';
import { insects, SONG_S, type Hour } from './insects';
import { decibels, Filter, samples, through, type Samples } from './kit';
import { hasMelody, MELODY_MAX_S, melodyOf, play } from './melody';
import { doorChime, openAir, platformSpeaker, whistle } from './platform';
import type { Part } from './scene';

/*
 * A stop's sounds put in their places round the seat: all that is played of them, in two channels,
 * made once for each station.
 */

/** The side the doors open on, seen the way the train goes: the right is the window's. */
export type Side = 'left' | 'right';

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
  readonly doors: Side;
  readonly hour: Hour;
  /** The ride opens here: only what is heard there is made. */
  readonly opening: boolean;
}

export type StopSounds = Readonly<Partial<Record<Part, Stereo>>> & {
  /** Everything beyond the doors that goes on and on: a loop. */
  readonly outside: Stereo;
};

/** How loud each part is at the ear (dB, against its maker's own level), full scale being 1. */
const LEVELS_DB = { doors: -8.5, melody: -18, whistle: -18, chime: -17.5, insects: -20, air: -34 } as const;

/** The doorways of our car either side of the seat, and the nearest of the car ahead and beyond: along the line (m), how much softer (dB), how late (s). */
const DOORWAYS = [[3.3, 0, 0], [-3.9, -1.5, 0.03], [9.8, -9, 0.012], [-10.6, -10, 0.055]] as const;

/** From the window to the doors: just past it where they are on its side, and across the aisle where not (m). */
const DOORS_OUT = { right: 0.8, left: -2.6 } as const;

/** What comes from behind is a little duller, and softer. */
const BEHIND = { above: 4500, db: -2.5 } as const;

/** The platform's nearest loudspeaker, and the guard at the train's tail: along, and out from the doors' side of the car (m). */
const SPEAKER = [5.5, 4] as const;
const GUARD_AT = [-21, 1.6] as const;

/** Makes what is heard of one stop. The same request, the same samples. */
export function makeStop({ seed, station, doors, hour, opening }: StopRequest, placer: Placer): StopSounds {
  const variation = hash(seed, station, 0x57a6);
  const behind = doors === 'left';
  const put = (parts: readonly Heard[], seconds: number, echo = true): Stereo => heard(parts, seconds, placer, behind, echo);
  /** A place beyond the doors, `out` from the car's side. */
  const beyond = (along: number, out: number): readonly [number, number] => [along, behind ? DOORS_OUT.left - out : DOORS_OUT.right + out];

  const doorways = (make: (variation: number) => Samples): Heard[] =>
    DOORWAYS.map(([along, db, at], i) => ({ sound: make(hash(variation, i, 1)), at, db: LEVELS_DB.doors + db, place: [along, DOORS_OUT[doors]] }));
  const outside = put(
    [
      ...insects(hour, variation).map(({ sound, along, out, level }): Heard => ({ sound, at: 0, db: LEVELS_DB.insects + 20 * Math.log10(level), place: beyond(along, out) })),
      { sound: openAir(variation, SONG_S), at: 0, db: LEVELS_DB.air, place: beyond(-1.5, 3) },
      { sound: openAir(variation ^ 1, SONG_S), at: 0, db: LEVELS_DB.air, place: beyond(4, 3) },
    ],
    SONG_S,
    false,
  );
  const chime = put([{ sound: doorChime(), at: 0, db: LEVELS_DB.chime, place: [3.3, DOORS_OUT[doors]] }, { sound: doorChime(), at: 0.011, db: LEVELS_DB.chime - 2, place: [-3.9, DOORS_OUT[doors]] }], 1.1);
  const shut = put(doorways(shutDoor), 2.8);
  if (opening) return { outside, chime, shut };
  const sounds: { -readonly [K in keyof StopSounds]: StopSounds[K] } = { outside, chime, shut, open: put(doorways(openDoor), 2.9) };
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

