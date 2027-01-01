import { describe, expect, it, vi } from 'vitest';
import { DAY_STATIONS, QUALITY_AUTO_STORAGE_KEY, QUALITY_STORAGE_KEY } from './config';
import { readStoredTime, resolveTime, TimeOfDay } from './render/timeOfDay';
import { firstSeason, readStoredSeason, resolveSeason, SeasonSetting } from './render/seasonSetting';
import { readStoredWeather, resolveWeather, WeatherSetting } from './render/weatherSetting';
import { resolveSeed } from './seed';
import { choiceStorage, copyLink, hourParam, placeParam, shareLink, type SharedView } from './share';
import { SEASONS } from './sim/season';
import { nextStop, openingStation, stopAt } from './world/line';

const PAGE = 'https://example.org/window-seat/?seed=9&quality=high&utm_source=x#top';
const VIEW: SharedView = { seed: 7, distance: 5230.4, time: 'auto', hour: 'dusk', weather: 'auto', season: 'summer', seasonNow: 'summer' };
const search = (link: string): string => new URL(link).search;

describe('a link to a place (#255)', () => {
  it('holds the line, the place, the hour, the weather and the season, and nothing else of the page', () => {
    expect(shareLink(PAGE, VIEW)).toBe('https://example.org/window-seat/?seed=7&at=5230&time=auto&hour=dusk&weather=auto&season=summer');
    expect(shareLink(PAGE, { ...VIEW, time: 'night', weather: 'rain', season: 'winter' })).toBe('https://example.org/window-seat/?seed=7&at=5230&time=night&weather=rain&season=winter');
  });

  it('names the season there is as the year goes by, as it does the hour (#370)', () => {
    const link = shareLink(PAGE, { ...VIEW, season: 'passing', seasonNow: 'autumn' });
    expect(link).toBe('https://example.org/window-seat/?seed=7&at=5230&time=auto&hour=dusk&weather=auto&season=passing&now=autumn');
    const choice = resolveSeason(search(link), 'winter', SEASONS);
    expect([choice, firstSeason(search(link), choice, SEASONS)]).toEqual(['passing', 'autumn']);
  });

  it('is read back as it was made, whatever the one who opens it has chosen', () => {
    const link = shareLink(PAGE, VIEW);
    const history = { state: null, replaceState: vi.fn() };
    expect(resolveSeed({ href: link }, history)).toBe(7);
    expect(placeParam(search(link))).toBe(5230);
    expect(resolveTime(search(link), 'night')).toBe('auto');
    expect(DAY_STATIONS[hourParam(search(link), DAY_STATIONS)!]!.hour).toBe('dusk');
    expect(resolveWeather(search(link), 'rain')).toBe('auto');
    expect(resolveSeason(search(link), 'winter', SEASONS)).toBe('summer');
  });

  it('names no place or hour where it is not one', () => {
    for (const bad of ['', '?at=', '?at=x', '?at=Infinity', '?at=-Infinity', '?at=1e30', '?at=-1e30', '?at=NaN']) expect(placeParam(bad), bad).toBeNull();
    for (const bad of ['', '?hour=', '?hour=noon', '?hour=constructor']) expect(hourParam(bad, DAY_STATIONS), bad).toBeNull();
    expect(placeParam('?at=0')).toBe(0);
  });

  it('begins standing at a station when it was made there, and under way anywhere else', () => {
    for (const seed of [3, 7, 11]) {
      // From the one the ride opens at, before distance 0 (#279).
      let station = openingStation(seed);
      expect(station.stop).toBeLessThan(0);
      for (let i = 0; i < 6; i++, station = nextStop(seed, station.stop)) {
        const place = placeParam(search(shareLink(PAGE, { ...VIEW, seed, distance: station.stop })))!;
        expect(place).toBe(Math.round(station.stop));
        expect(stopAt(seed, place)).toBe(station);
        expect(stopAt(seed, station.stop + 60)).toBeNull();
        expect(stopAt(seed, station.stop - 60)).toBeNull();
      }
    }
  });

  it('goes on the clipboard, or into the address bar where the browser refuses', async () => {
    const page = (writeText: () => Promise<void>) => ({ navigator: { clipboard: { writeText } }, history: { state: 1, replaceState: vi.fn() } }) as unknown as Window & { history: { replaceState: ReturnType<typeof vi.fn> } };
    const open = page(() => Promise.resolve());
    expect(await copyLink('https://example.org/?at=1', open)).toBe(true);
    expect(open.history.replaceState).not.toHaveBeenCalled();
    const shut = page(() => Promise.reject(new Error('refused')));
    expect(await copyLink('https://example.org/?at=1', shut)).toBe(false);
    expect(shut.history.replaceState).toHaveBeenCalledWith(1, '', 'https://example.org/?at=1');
  });
});

describe('a choice made on a page opened from a link (#335)', () => {
  /** A page at `href`, and a storage that holds `kept`. */
  const opened = (href: string, kept: Record<string, string> = {}) => {
    const location = { href };
    const replaceState = vi.fn((_state: unknown, _unused: string, url?: string | URL | null) => void (location.href = String(url)));
    const stored = new Map(Object.entries(kept));
    const storage = choiceStorage(
      { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value), removeItem: (key) => void stored.delete(key) },
      { location, history: { state: 1, replaceState } },
    )!;
    return { location, replaceState, storage, search: () => search(location.href) };
  };
  const LINK = 'https://example.org/window-seat/?seed=7&at=5230&time=auto&hour=dusk&weather=clear&season=passing&now=winter&quality=high#top';

  it('holds through a reload, where the link’s own won; the seed, the place and what was not touched stay the link’s', () => {
    const page = opened(LINK, { 'window-seat.weather': 'rain' });
    const time = new TimeOfDay({ choice: resolveTime(page.search(), readStoredTime(page.storage)), storage: page.storage, apply: () => {} });
    time.set('night');
    expect(page.replaceState).toHaveBeenLastCalledWith(1, '', expect.anything());
    expect(page.location.href).toBe('https://example.org/window-seat/?seed=7&at=5230&weather=clear&season=passing&now=winter&quality=high#top');
    expect(resolveTime(page.search(), readStoredTime(page.storage))).toBe('night');
    // The weather that was not touched is still the link's, over the one kept.
    expect(resolveWeather(page.search(), readStoredWeather(page.storage))).toBe('clear');
    const weather = new WeatherSetting({ choice: 'clear', storage: page.storage, apply: () => {} });
    // Chosen again, the same is a choice too.
    weather.set('clear');
    page.storage.setItem(QUALITY_STORAGE_KEY, 'low');
    new SeasonSetting({ choice: 'passing', storage: page.storage, apply: () => {} }).set('autumn');
    expect(page.search()).toBe('?seed=7&at=5230');
    expect(resolveSeason(page.search(), readStoredSeason(page.storage, SEASONS), SEASONS)).toBe('autumn');
    // Nothing left to take out: the browser counts these.
    time.set('day');
    expect(page.replaceState).toHaveBeenCalledTimes(4);
  });

  it('leaves the address alone until then, for what is no choice, and for one that can’t be kept', () => {
    const page = opened(LINK);
    page.storage.setItem(QUALITY_AUTO_STORAGE_KEY, '{}');
    page.storage.removeItem(QUALITY_AUTO_STORAGE_KEY);
    expect(page.replaceState).not.toHaveBeenCalled();
    const full = choiceStorage(
      { getItem: () => null, setItem: () => { throw new Error('full'); }, removeItem: () => {} },
      { location: page.location, history: { state: null, replaceState: page.replaceState } },
    );
    new TimeOfDay({ choice: 'auto', storage: full, apply: () => {} }).set('night');
    expect(page.location.href).toBe(LINK);
    expect(choiceStorage(null, { location: page.location, history: { state: null, replaceState: page.replaceState } })).toBeNull();
  });
});
