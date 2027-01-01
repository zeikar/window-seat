import type { Season } from './season';

/*
 * What is heard and seen in which season (#365), against summer, which is 1: 0 is not there at all. Every voice of the land outside
 * (audio/outside/chorus.ts, SONGS) and every visitor to it (world/birds.ts, SIGHTING_KINDS) is named here, those of all seasons too.
 * It is asked where one is shown or heard, never where the world places it: the line is the same in all four. Who is both seen and heard,
 * the fireworks, has one row for both.
 */

type BySeason = Readonly<Record<Season, number>>;

const ALWAYS: BySeason = { summer: 1, autumn: 1, winter: 1, spring: 1 };
const SUMMER_ALONE: BySeason = { summer: 1, autumn: 0, winter: 0, spring: 0 };
/** Where there is water in the paddies (config.ts, SEASON_FIELDS). */
const WITH_THE_WATER: BySeason = { summer: 1, autumn: 0, winter: 0, spring: 1 };

export const LIFE = {
  cicadas: SUMMER_ALONE,
  higurashi: SUMMER_ALONE,
  // Autumn is theirs.
  crickets: { summer: 1, autumn: 1.4, winter: 0, spring: 0.3 },
  frogs: WITH_THE_WATER,
  surf: ALWAYS,
  // Snow makes no sound.
  rain: { summer: 1, autumn: 1, winter: 0, spring: 1 },
  fireworks: SUMMER_ALONE,
  // They wade.
  egrets: WITH_THE_WATER,
  // Here from spring to the end of summer.
  swallows: { summer: 1, autumn: 0, winter: 0, spring: 1 },
  perched: ALWAYS,
  kite: ALWAYS,
  homing: ALWAYS,
} as const;
