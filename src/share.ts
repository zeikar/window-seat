import { QUALITY_PARAM, QUALITY_STORAGE_KEY } from './config';
import type { QualityStorage } from './render/quality';
import type { TimeChoice } from './render/timeOfDay';
import { HOUR_PARAM, TIME_PARAM, TIME_STORAGE_KEY } from './render/timeOfDay';
import { SEASON_NOW_PARAM, SEASON_PARAM, SEASON_STORAGE_KEY } from './render/seasonSetting';
import { WEATHER_PARAM, WEATHER_STORAGE_KEY } from './render/weatherSetting';
import { SEED_PARAM, type SeedHistory, type SeedLocation } from './seed';
import type { Season, SeasonChoice } from './sim/season';
import type { WeatherChoice } from './sim/Weather';

/*
 * A link that begins the ride at a place (#255): the line's seed, the distance along it, and what the rider sees by,
 * the hour, the weather and the season. The ride goes on from there as any other. Nothing is kept anywhere but in the link.
 */

/** The URL parameter that holds where along the line the ride begins (m). */
export const PLACE_PARAM = 'at';

/** The farthest a link begins (m), either way: a hundred hours' ride. A ride opens a little before distance 0. */
const FARTHEST_M = 1e7;

/** The place `?at=` begins the ride at (m), or null where it names none. */
export function placeParam(search: string): number | null {
  const value = new URLSearchParams(search).get(PLACE_PARAM)?.trim();
  if (!value) return null;
  const place = Number(value);
  return Math.abs(place) <= FARTHEST_M ? place : null;
}

/** The hour of `hours` that `?hour=` names, by its place among them, or null. */
export function hourParam(search: string, hours: readonly { readonly hour: string }[]): number | null {
  const value = new URLSearchParams(search).get(HOUR_PARAM)?.trim().toLowerCase();
  const at = hours.findIndex(({ hour }) => hour === value);
  return at < 0 ? null : at;
}

export interface SharedView {
  readonly seed: number;
  /** The distance along the line (m). */
  readonly distance: number;
  readonly time: TimeChoice;
  /** The hour it is, while the day passes. */
  readonly hour: string;
  readonly weather: WeatherChoice;
  /** Summer is named as well: whoever opens the link may have chosen another. */
  readonly season: SeasonChoice;
  /** The season it is, while the year goes by. */
  readonly seasonNow: Season;
}

/** The link to a view, on the page at `href`: only what the view needs, and none of the page's other parameters. */
export function shareLink(href: string, { seed, distance, time, hour, weather, season, seasonNow }: SharedView): string {
  const url = new URL(href);
  url.search = '';
  url.hash = '';
  url.searchParams.set(SEED_PARAM, String(seed));
  url.searchParams.set(PLACE_PARAM, String(Math.round(distance)));
  url.searchParams.set(TIME_PARAM, time);
  if (time === 'auto') url.searchParams.set(HOUR_PARAM, hour);
  url.searchParams.set(WEATHER_PARAM, weather);
  url.searchParams.set(SEASON_PARAM, season);
  if (season === 'passing') url.searchParams.set(SEASON_NOW_PARAM, seasonNow);
  return url.href;
}

/** Put a link on the clipboard; where the browser refuses, in the address bar instead. Returns whether it is on the clipboard. */
export async function copyLink(link: string, page: Pick<Window, 'navigator' | 'history'>): Promise<boolean> {
  try {
    await page.navigator.clipboard.writeText(link);
    return true;
  } catch {
    page.history.replaceState(page.history.state, '', link);
    return false;
  }
}

/** What the address may name of a setting, by the key the rider's own choice is kept under. */
const NAMED_IN_ADDRESS: Readonly<Record<string, readonly string[]>> = {
  [TIME_STORAGE_KEY]: [TIME_PARAM, HOUR_PARAM],
  [WEATHER_STORAGE_KEY]: [WEATHER_PARAM],
  [SEASON_STORAGE_KEY]: [SEASON_PARAM, SEASON_NOW_PARAM],
  [QUALITY_STORAGE_KEY]: [QUALITY_PARAM],
};

/**
 * The storage the settings keep the rider's choices in, on a page that may have been opened from a link. What the address
 * names wins at every load, so a choice kept takes that setting out of it, or a reload would bring the link's back. The
 * seed, the place and the settings not touched stay.
 */
export function choiceStorage(storage: QualityStorage | null, page: { readonly location: SeedLocation; readonly history: SeedHistory }): QualityStorage | null {
  if (!storage) return null;
  return {
    getItem: (key) => storage.getItem(key),
    removeItem: (key) => storage.removeItem(key),
    setItem(key, value) {
      // First, as it may throw: a choice that can't be kept leaves the link's.
      storage.setItem(key, value);
      const url = new URL(page.location.href);
      const named = NAMED_IN_ADDRESS[key]?.filter((param) => url.searchParams.has(param)) ?? [];
      if (named.length === 0) return;
      for (const param of named) url.searchParams.delete(param);
      page.history.replaceState(page.history.state, '', url);
    },
  };
}
