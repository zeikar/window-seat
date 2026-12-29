import { describe, expect, it, vi } from 'vitest';
import { DAY_STATIONS } from './config';
import { resolveTime } from './render/timeOfDay';
import { resolveWeather } from './render/weatherSetting';
import { resolveSeed } from './seed';
import { copyLink, hourParam, placeParam, shareLink, type SharedView } from './share';
import { nextStop, openingStation, stopAt } from './world/line';

const PAGE = 'https://example.org/window-seat/?seed=9&quality=high&utm_source=x#top';
const VIEW: SharedView = { seed: 7, distance: 5230.4, time: 'auto', hour: 'dusk', weather: 'auto' };
const search = (link: string): string => new URL(link).search;

describe('a link to a place (#255)', () => {
  it('holds the line, the place, the hour and the weather, and nothing else of the page', () => {
    expect(shareLink(PAGE, VIEW)).toBe('https://example.org/window-seat/?seed=7&at=5230&time=auto&hour=dusk&weather=auto');
    expect(shareLink(PAGE, { ...VIEW, time: 'night', weather: 'rain' })).toBe('https://example.org/window-seat/?seed=7&at=5230&time=night&weather=rain');
  });

  it('is read back as it was made, whatever the one who opens it has chosen', () => {
    const link = shareLink(PAGE, VIEW);
    const history = { state: null, replaceState: vi.fn() };
    expect(resolveSeed({ href: link }, history)).toBe(7);
    expect(placeParam(search(link))).toBe(5230);
    expect(resolveTime(search(link), 'night')).toBe('auto');
    expect(DAY_STATIONS[hourParam(search(link), DAY_STATIONS)!]!.hour).toBe('dusk');
    expect(resolveWeather(search(link), 'rain')).toBe('auto');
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
