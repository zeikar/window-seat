import type { TimeChoice } from './render/timeOfDay';
import { TIME_PARAM } from './render/timeOfDay';
import { WEATHER_PARAM } from './render/weatherSetting';
import { SEED_PARAM } from './seed';
import type { WeatherChoice } from './sim/Weather';

/*
 * A link that begins the ride at a place (#255): the line's seed, the distance along it, and what the rider sees by,
 * the hour and the weather. The ride goes on from there as any other. Nothing is kept anywhere but in the link.
 */

/** The URL parameter that holds where along the line the ride begins (m). */
export const PLACE_PARAM = 'at';
/** And the one with the hour the passing day begins in, which goes on from there. */
export const HOUR_PARAM = 'hour';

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
}

/** The link to a view, on the page at `href`: only what the view needs, and none of the page's other parameters. */
export function shareLink(href: string, { seed, distance, time, hour, weather }: SharedView): string {
  const url = new URL(href);
  url.search = '';
  url.hash = '';
  url.searchParams.set(SEED_PARAM, String(seed));
  url.searchParams.set(PLACE_PARAM, String(Math.round(distance)));
  url.searchParams.set(TIME_PARAM, time);
  if (time === 'auto') url.searchParams.set(HOUR_PARAM, hour);
  url.searchParams.set(WEATHER_PARAM, weather);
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
