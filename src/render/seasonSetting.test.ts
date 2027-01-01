import { describe, expect, it } from 'vitest';
import { SEASONS, SEASONS_READY, type SeasonChoice } from '../sim/season';
import { readStoredSeason, resolveSeason, SEASON_STORAGE_KEY, seasonParam, SeasonSetting, seasonsParam } from './seasonSetting';

describe('seasonParam', () => {
  it('takes a season that is offered by its name, and nothing else', () => {
    expect(seasonParam('?season=%20Summer&seed=7')).toBe('summer');
    for (const unknown of ['?season=monsoon', '?season=', '']) expect(seasonParam(unknown)).toBeNull();
    // None that is not ready, nor the year going by; an e2e or dev build offers them all.
    for (const season of SEASONS.filter((s) => !SEASONS_READY.includes(s))) {
      expect(seasonParam(`?season=${season}`)).toBeNull();
      expect(seasonParam(`?season=${season}`, SEASONS)).toBe(season);
    }
    expect(seasonParam('?season=passing', SEASONS)).toBeNull();
  });
});

describe('seasonsParam', () => {
  it('takes the seasons it names, in the order of the year, and is none where it names none', () => {
    expect(seasonsParam('?seasons=winter,monsoon,summer')).toEqual(['summer', 'winter']);
    for (const none of ['', '?seasons=', '?seasons=monsoon', '?season=winter']) expect(seasonsParam(none)).toBeNull();
  });
});

describe('the season chosen', () => {
  const blocked = {
    getItem: (): string | null => {
      throw new Error('blocked');
    },
    setItem: (): void => {
      throw new Error('blocked');
    },
  };

  it('is summer by default, the stored choice before that, and the URL’s before both', () => {
    const chosen = (search: string, stored: SeasonChoice | null) => resolveSeason(search, stored, SEASONS);
    expect([chosen('', null), chosen('', 'winter'), chosen('?season=spring', 'winter'), chosen('?season=monsoon', 'winter')]).toEqual(['summer', 'winter', 'spring', 'winter']);
    expect(resolveSeason('?season=autumn', null)).toBe('summer');
  });

  it('reads back only a choice that is offered, and none from a blocked storage', () => {
    for (const season of SEASONS) {
      expect(readStoredSeason({ getItem: (key) => (key === SEASON_STORAGE_KEY ? season : null) })).toBe(SEASONS_READY.includes(season) ? season : null);
    }
    expect(readStoredSeason({ getItem: () => 'winter' }, ['summer', 'winter'])).toBe('winter');
    expect([readStoredSeason({ getItem: () => 'monsoon' }), readStoredSeason(null), readStoredSeason(blocked)]).toEqual([null, null, null]);
  });

  it('is kept as often as it is chosen, and put in force where it is another', () => {
    const kept: string[] = [];
    const applied: SeasonChoice[] = [];
    const season = new SeasonSetting({ choice: 'summer', storage: { setItem: (key, value) => void kept.push(`${key}=${value}`) }, apply: (choice) => applied.push(choice) });
    expect([kept, applied, season.offered]).toEqual([[], [], SEASONS_READY]);
    for (const choice of ['summer', 'autumn', 'autumn'] as const) season.set(choice);
    expect(kept).toEqual(['summer', 'autumn', 'autumn'].map((c) => `${SEASON_STORAGE_KEY}=${c}`));
    expect(applied).toEqual(['autumn']);
    const forgetful = new SeasonSetting({ choice: 'summer', storage: blocked, apply: (choice) => applied.push(choice) });
    forgetful.set('winter');
    expect([forgetful.choice, applied.at(-1)]).toEqual(['winter', 'winter']);
  });
});
