// What the sounds outside the train are made of: the one place their voicing lives, as ../tone.ts is
// for the train's own. Frequencies in Hz, times in s, distances in m, levels as amplitudes at the
// listener. The numbers are ours, chosen after measuring recordings, of which nothing is kept.

import { LOOP_TRACK_SPACING_M } from '../../config';
import { smoothstep } from '../dsp';
import type { Season } from '../../sim/season';
import { LIFE } from '../../sim/seasonLife';
import { singsAs, type Hour } from '../stop/insects';

/** Sound goes this far in a second (m). */
export const SOUND_MPS = 343;

/** What the shut windows let in of the open: little above this. The train is the nearest thing by far. */
export const GLASS_HZ = 2200;

/**
 * A level crossing's bell: an electric one, two notes struck together from a horn on the signal post, in
 * odd overtones that die away at their own pace. It strikes each time the lamps change over.
 * - `level`: as loud as it gets;
 * - `falls`: how fast it goes with the distance from there: 1 as in the open air, more here, behind shut
 *   windows and over the train's own noise: it comes, passes and is gone;
 * - `notes`: a little over a semitone apart, which is what makes it sour;
 * - `overtones`: which, how loud, and how fast each dies away (to 1/e);
 * - `struck`: how fast a stroke comes up;
 * - `driven`: how hard the horn is driven: it bends, and the notes stain each other a little;
 * - `horns`: the one on the post the window shows, and the one across the line, behind the listener:
 *   `out` from the window, how loud, how much it is out of tune, and how late it strikes.
 */
export const BELL = {
  level: 0.19,
  falls: 1.5,
  notes: [700, 750],
  overtones: [
    { times: 1, level: 1, decay: 0.27 },
    { times: 3, level: 0.33, decay: 0.19 },
    { times: 5, level: 0.13, decay: 0.16 },
  ],
  struck: 0.0018,
  driven: 0.6,
  horns: [
    { out: null, level: 1, tuned: 1, late: 0 },
    { out: -7, level: 0.34, tuned: 0.9925, late: 0.035 },
  ],
} as const;

/**
 * A tunnel gives back what the train makes, off its lining:
 * - `ahead`, `reach`: an ear hears the lining this far to its own side, and begins to this much sooner: so
 *   the tunnel closes over from the side the train goes to, and opens from there again;
 * - `echo`: the lining's echo of the train's own sound: its paths (s), how long it takes to die away by
 *   60 dB, how dull it gets, and how loud;
 * - `roar`: the rolling that came off to the side and was lost in the open: bands of noise;
 * - `soft`: softened above this;
 * - `growth`: how the roar grows with speed (an exponent on the running gain);
 * - `uneven`: the lining's own unevenness: how much it stirs the roar (0–1), one stir each so many metres;
 * - `across`: what the ear away from the wall that is already there hears of it;
 * - `boom`: the air pushed ahead, as the train's front goes in; less as it comes out.
 */
export const TUNNEL = {
  ahead: 6,
  reach: 7,
  echo: { paths: [0.0193, 0.0267, 0.0331, 0.0397, 0.0463, 0.0539, 0.0613, 0.0709], dies: 0.7, dull: 1600, level: 0.24 },
  roar: [
    { hz: 82, q: 0.8, level: 0.022 },
    { hz: 200, q: 0.7, level: 0.087 },
    { hz: 470, q: 0.7, level: 0.096 },
    { hz: 950, q: 0.7, level: 0.027 },
    { hz: 2100, q: 0.7, level: 0.011 },
  ],
  soft: 1300,
  growth: 1.6,
  uneven: { depth: 0.22, metres: 9 },
  across: 0.35,
  boom: { hz: 62, q: 0.9, swells: 0.13, dies: 0.6, level: 2.6, out: 0.45 },
} as const;

/**
 * A bridge without ballast: the wheels' sound goes straight into the girders, whose webs hum in many wide
 * bands, none a note:
 * - `webs`: the bands, and `apart`: how differently the two sides of the deck are tuned;
 * - `soft`: softened above this;
 * - `rolling`, `struck`: what sets them going: the wheels' own noise, and the train's sound, its knocks above all;
 * - `swell`: a girder sounds this much more under its middle than over a pier (0–1);
 * - `edge`: over this length a bogie comes on to the bridge (m);
 * - `abutment`: the dull blow of an axle as it leaves the embankment.
 */
export const BRIDGE = {
  webs: [
    { hz: 96, q: 2, level: 0.55 },
    { hz: 173, q: 2.2, level: 0.8 },
    { hz: 268, q: 2.4, level: 0.9 },
    { hz: 391, q: 2.4, level: 1 },
    { hz: 560, q: 2.4, level: 1.1 },
    { hz: 845, q: 2, level: 0.8 },
    { hz: 1500, q: 1.2, level: 0.55 },
  ],
  apart: 0.06,
  soft: 1700,
  rolling: 0.183,
  struck: 0.875,
  growth: 1.3,
  swell: 0.35,
  edge: 1.6,
  abutment: { hz: 105, q: 0.9, swells: 0.007, dies: 0.05, level: 4.4, uneven: 0.6 },
} as const;

/**
 * The train met at a passing loop (otherTrain.ts), on the next track: heard through the shut glass, as our doors
 * stand open on the other side. Measured where trains ran past at a few metres: they swell by some 15 dB in two or three
 * seconds, hold level within a dB or two, and are gone sooner than they came; most of it lies from 150 to 1200 Hz.
 * - `out`: how far out from the window its wheels are; `near`: within this it is about as loud as it gets, its sides
 *   sounding with its wheels, and beyond it falls off as in the open; `gone`: it fades between these distances, and is
 *   silent beyond (m);
 * - `glass`: the shut windows soften all of it above this;
 * - `rush`: the wheels' rush of each bogie and the air it stirs; it grows with the speed by `growth`, and drifts by
 *   `drift` (dB) over `wave` metres;
 * - `knock`: its wheels on a joint, against ours: they come through the air, not the floor;
 * - `drive`: its motors: how loud, how much sooner than the rest they are lost with the distance (an exponent), how
 *   they are tuned against ours, and how hard they work to keep its speed;
 * - `thump`: the air its front pushes against our side, and its tail lets go: a soft swell of the lowest
 *   notes, so many metres wide, at the fastest it runs;
 * - `hum`: its fans and pumps, all the while; `rub`, `sigh`: the brakes', as our own (../tone.ts), and the breath they
 *   let go `before` it pulls away (s);
 * - `settles`: what we leave moving behind us falls still this slowly (a time constant, s);
 * - `changes`: one that is called off, or takes another's place, while it is heard fades over this long (s).
 */
export const OTHER_TRAIN = {
  out: 4,
  near: 7,
  gone: [35, 85],
  glass: 1900,
  rush: {
    bands: [
      { hz: 55, q: 0.8, level: 0.1 },
      { hz: 105, q: 0.8, level: 0.12 },
      { hz: 230, q: 0.8, level: 0.125 },
      { hz: 480, q: 0.8, level: 0.11 },
      { hz: 980, q: 0.8, level: 0.085 },
      { hz: 2100, q: 0.7, level: 0.05 },
    ],
    level: 2,
    growth: 2,
    drift: 2,
    wave: 7,
  },
  knock: { db: -5, brighter: 1.4, spread: 6 },
  drive: { level: 4.2, falls: 1.5, tuned: 0.93, keeps: 0.45 },
  thump: { hz: 68, q: 0.9, level: 1.3, wide: 3.2, tail: 0.5 },
  hum: { bands: [{ hz: 145, q: 1.2, level: 0.02 }, { hz: 330, q: 1.4, level: 0.012 }, { hz: 900, q: 0.8, level: 0.005 }] },
  rub: { hz: [420, 980], q: 1, level: 0.05, below: 2.8 },
  sigh: { after: 0.7, hz: 1300, q: 0.55, level: 0.09, attack: 0.09, decay: 0.42, before: 0.5 },
  settles: 0.8,
  changes: 0.6,
} as const;

/** How one platform's face is heard: how loud, softened above what (Hz), how much later its echo comes (s), and TUNNEL's `reach`. */
export interface PlatformFace {
  readonly level: number;
  readonly soft: number;
  readonly late: number;
  readonly reach: number;
}

/**
 * A platform along the line: its face gives back the wheels' rush. Kept after TUNNEL's way of closing
 * over, only nearer.
 * - `near`: under the window, a hand's breadth away;
 * - `across`: where the doors open on the other side, the one beyond the passing loop: farther by the
 *   loop's track (LOOP_TRACK_SPACING_M), which its echo goes twice, and with the loop's ballast between;
 * - `behind`: our own there, as near as `near`, but heard through the car from behind the rider.
 */
export const PLATFORM = {
  ahead: 4,
  near: { level: 1, soft: 1500, late: 0, reach: 4.5 },
  across: { level: 0.32, soft: 1200, late: (2 * LOOP_TRACK_SPACING_M) / SOUND_MPS, reach: 8.5 },
  behind: { level: 0.28, soft: 800, late: 0, reach: 4.5 },
  rush: [
    { hz: 420, q: 0.8, level: 0.07 },
    { hz: 1150, q: 0.7, level: 0.0126 },
    { hz: 2500, q: 0.7, level: 0.0025 },
  ],
  growth: 1.1,
  echo: 0.063,
} as const;

/** One kind of singer along the line, heard from the moving train. */
export interface ChorusTone {
  /** One may sit in each stretch of this length along the line (m), and does in this share of them. */
  readonly every: number;
  readonly share: number;
  /** How far out from the window they sit, from and to (m). */
  readonly out: readonly [number, number];
  readonly level: number;
  /** How the distance softens them: 1 as in the open air, 0 not at all. */
  readonly falls: number;
  /** At this speed (m/s) half is left of them; the train's own sound has the rest. */
  readonly halfAt: number;
}

export const FROGS: ChorusTone = { every: 13, share: 0.8, out: [16, 60], level: 0.27, falls: 0.7, halfAt: 9 };
export const CICADAS: ChorusTone = { every: 17, share: 0.7, out: [16, 50], level: 0.125, falls: 0.7, halfAt: 7 };
/** The cicadas of the evening sit deeper in the wood, and carry far. */
export const HIGURASHI: ChorusTone = { every: 17, share: 0.7, out: [16, 50], level: 0.165, falls: 0.6, halfAt: 8 };
export const CRICKETS: ChorusTone = { every: 15, share: 0.7, out: [14, 40], level: 0.13, falls: 0.7, halfAt: 7 };
/** The sea breaks along its shore, whose distance the world knows. */
export const SEA = { every: 48, level: 0.34, falls: 0.5, halfAt: 9 } as const;
/** The hour or the land changes: its singers come and go this slowly (a time constant, s). */
export const CHORUS_COMES_S = 1.6;

/** How much each kind of singer sings: 1 is a summer night's or day's whole chorus. */
export interface HourSongs {
  readonly frogs: number;
  readonly cicadas: number;
  readonly higurashi: number;
  readonly crickets: number;
  /** How many of summer's frogs there are for the rain to call out; all of them unless given. */
  readonly called?: number;
}

/** Who sings along the line at each hour of summer, as at its stations (../stop/insects.ts); the frogs by night. */
export const HOUR_SONGS: Readonly<Record<Hour, HourSongs>> = {
  day: { frogs: 0, cicadas: 1, higurashi: 0, crickets: 0 },
  golden: { frogs: 0, cicadas: 0, higurashi: 1, crickets: 0 },
  dusk: { frogs: 0, cicadas: 0, higurashi: 0.5, crickets: 0.8 },
  night: { frogs: 1, cicadas: 0, higurashi: 0, crickets: 1 },
};

/** And at each hour of a season: as many of summer's as it has (sim/seasonLife.ts, #365). */
export function songsAt(hour: Hour, season: Season): HourSongs {
  if (season === 'summer') return HOUR_SONGS[hour];
  const { frogs, cicadas, higurashi, crickets } = HOUR_SONGS[singsAs(hour, season)];
  return {
    frogs: frogs * LIFE.frogs[season],
    cicadas: cicadas * LIFE.cicadas[season],
    higurashi: higurashi * LIFE.higurashi[season],
    crickets: crickets * LIFE.crickets[season],
    called: LIFE.frogs[season],
  };
}

/**
 * The frogs of the paddies round a station by night, as the doors stand open (../stop/stage.ts):
 * - `reach`: none farther than this is heard (m); `aside`: farther along the line than this, a paddy lies behind or ahead;
 * - `level`: how loud a hectare of them is, against the crickets, from a hundred metres; `most`: and never louder than so much of it;
 * - `clear`: the air takes the top off above this many Hz over a metre of it.
 */
export const DISTANT = { reach: 400, aside: 100, level: 2.2, most: 0.7, clear: 900_000 } as const;

/** What the weather does to those who sing (0–1 each): the insects are silent once the sky has closed over so far, from and to. */
const HUSHED = [0.25, 0.8] as const;
/** How much of the insects is left under such a sky: all of them (1) down to none. */
export const insectsUnder = (overcast: number): number => 1 - smoothstep(HUSHED[0], HUSHED[1], overcast);
/** The tree frogs like the rain: in the heaviest there are so many more of them by night, and this share of a night's by day. */
export const RAIN_FROGS = { more: 0.6, byDay: 0.3 } as const;

/**
 * The rain (rain.ts), heard from under it: single drops, each struck by chance, so that no pattern ever comes round. All
 * numbers are the heaviest rain's: less of it is fewer drops, and smaller ones (`least`: what a drop of the first is, against those).
 * - `roof`: the car's sheet steel, dull behind its lining, over three `spots` of it (along, out: m): `drops` a second on
 *   each, struck in these bands and softened above `soft`; `small`: what most drops are against the few biggest, which are what `level` tells;
 * - `glass`: drops on the window in front, one by one: `still` a second at a stand and `run` more at a cruise, into which the
 *   train drives them: harder (`driven`: against one at a stand) and brighter (`brighter`). `hz` from and to, `pane` the glass itself under them;
 * - `land`: the rain on all the land outside, a hiss; each band as the shut windows let it in, and more with the doors open;
 * - `shelter`: on the platform's roof, by the doors: heard as they stand open, little through them shut (`shut`);
 * - `eaves`: what runs off its edge: `drops` a second in the rain, `after` while it is only wet still. `muffled`: how much
 *   lower they sound through the shut doors, and how much is left of them;
 * - `roofM`: that roof's reach either side of the stop, from there on gone by the second (m); `stands`: at this speed half is left of both (m/s);
 * - `ahead`, `reach`: a tunnel closes over the roof as over the ear on that side (TUNNEL), over the window as over the eye;
 * - `gusts`: how much more and less it falls from moment to moment (a share), and over how long (s);
 * - `comes`: what the weather says is taken up over this long (a time constant, s), so that a jump of the ride makes no step.
 */
export const RAIN = {
  least: 0.45,
  roof: {
    level: 0.74,
    drops: 300,
    small: 0.1,
    spots: [[3.5, 1], [-3.5, 1], [0, 1]],
    bands: [
      { hz: 190, q: 1, level: 0.9 },
      { hz: 370, q: 1.1, level: 1 },
      { hz: 720, q: 1.1, level: 0.75 },
      { hz: 1400, q: 0.9, level: 0.45 },
    ],
    soft: 1700,
  },
  glass: { level: 0.36, still: 4, run: 14, driven: 1.35, brighter: 1.35, hz: [1300, 2900], q: 1.4, dry: 0.0028, small: 0.2, pane: { hz: 460, q: 1.4, level: 0.6 }, spots: [-1.7, 0.6, -0.9, 1.5, 0.1, -1.3, 1, -0.4], out: 0.6 },
  land: [
    { hz: 480, q: 0.5, shut: 0.014, open: 0.02 },
    { hz: 1300, q: 0.5, shut: 0.0064, open: 0.0168 },
    { hz: 3400, q: 0.6, shut: 0.0012, open: 0.0068 },
  ],
  shelter: { level: 0.42, drops: 160, small: 0.15, shut: 0.25, bands: [{ hz: 620, q: 0.9, level: 0.8 }, { hz: 1500, q: 0.9, level: 1 }, { hz: 3100, q: 0.8, level: 0.6 }], soft: 3600 },
  eaves: { level: 0.9, drops: 7, after: 0.8, hz: [900, 2600], q: 2.2, dry: 0.0025, small: 0.3, muffled: { hz: 0.5, level: 0.45 }, spots: [1.6, -3.4, 5.8, -7.5, 9.5, -12] },
  roofM: [10, 24],
  stands: 1.2,
  ahead: 3,
  reach: 5,
  gusts: { share: 0.3, seconds: [2.3, 7.1] },
  comes: 0.25,
} as const;

/** Inside a tunnel the rest of the world outside is gone; it goes over so many metres to either side of the mouth. */
export const SHUT_IN_M = 7;

/**
 * How the sounds outside keep up with the ride: what a frame puts right in the train's place is taken up within
 * `withinS` (a time constant), and so is the lamps' time, by at most a share `stretch` of the time that passes, which no ear
 * takes for a change of pitch. Farther off than `jumpM`, or `jumpS`, it is put there at once.
 */
export const KEEPS_UP = { withinS: 0.25, stretch: 0.004, jumpM: 3, jumpS: 0.1 } as const;
