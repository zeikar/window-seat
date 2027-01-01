/*
 * The seasons (#359). One is a way of drawing the line, not another line: src/world never hears of it, and every seed, place and link
 * is the same in all four. What is in force is render/LiveSeason.ts's. No Three.js.
 */

/** In the order a ride goes through them. */
export const SEASONS = ['summer', 'autumn', 'winter', 'spring'] as const;
export type Season = (typeof SEASONS)[number];

/** What a rider can choose: a season held, or the year going by. */
export type SeasonChoice = Season | 'passing';

/** The seasons that are offered. Another joins once it is good to look at; until then only the e2e and dev builds reach it. */
export const SEASONS_READY: readonly Season[] = ['summer', 'autumn', 'spring'];

/** The one that comes after, round and round. */
export const nextSeason = (season: Season): Season => SEASONS[(SEASONS.indexOf(season) + 1) % SEASONS.length]!;

/** What a rider chooses from where these are offered: the year going by as well once it has all four, first, as Auto is of the hours. */
export const choicesOf = (offered: readonly Season[]): readonly SeasonChoice[] => (SEASONS.every((season) => offered.includes(season)) ? ['passing', ...offered] : offered);
