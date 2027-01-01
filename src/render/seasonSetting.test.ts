import { describe, expect, it } from 'vitest';
import { choicesOf, SEASONS, SEASONS_READY, type SeasonChoice } from '../sim/season';
import { firstSeason, readStoredSeason, resolveSeason, SEASON_STORAGE_KEY, seasonParam, SeasonSetting, seasonsParam, unchosen } from './seasonSetting';

describe('seasonParam', () => {
  it('takes a season that is offered by its name, and nothing else', () => {
    expect(seasonParam('?season=%20Summer&seed=7')).toBe('summer');
    for (const unknown of ['?season=monsoon', '?season=', '']) expect(seasonParam(unknown)).toBeNull();
    // None that is not ready, nor the year going by before all are (#370); an e2e or dev build offers them all.
    for (const season of SEASONS.filter((s) => !SEASONS_READY.includes(s))) {
      expect(seasonParam(`?season=${season}`)).toBeNull();
      expect(seasonParam(`?season=${season}`, SEASONS)).toBe(season);
    }
    expect(seasonParam('?season=passing', ['summer', 'autumn', 'winter'])).toBeNull();
    expect(seasonParam('?season=passing')).toBe(SEASONS.every((s) => SEASONS_READY.includes(s)) ? 'passing' : null);
    expect(seasonParam('?season=Passing', SEASONS)).toBe('passing');
  });
});

describe('seasonsParam', () => {
  it('takes the seasons it names, in the order of the year, and is none where it names none', () => {
    expect(seasonsParam('?seasons=winter,monsoon,summer')).toEqual(['summer', 'winter']);
    for (const none of ['', '?seasons=', '?seasons=monsoon', '?season=winter']) expect(seasonsParam(none)).toBeNull();
  });
});

describe('the year going by (#370)', () => {
  it('is offered, before the seasons, only with all four, and is then what a rider rides in who has chosen nothing', () => {
    expect([choicesOf(['summer']), unchosen(['summer'])]).toEqual([['summer'], 'summer']);
    expect([choicesOf(['summer', 'autumn', 'spring']), unchosen(['summer', 'autumn', 'spring'])]).toEqual([['summer', 'autumn', 'spring'], 'summer']);
    expect([choicesOf(SEASONS), unchosen(SEASONS)]).toEqual([['passing', ...SEASONS], 'passing']);
    const chosen = (search: string, stored: SeasonChoice | null): SeasonChoice => resolveSeason(search, stored, SEASONS, unchosen(SEASONS));
    expect([chosen('', null), chosen('', 'winter'), chosen('?season=spring', 'passing'), chosen('', 'passing')]).toEqual(['passing', 'winter', 'spring', 'passing']);
    expect(readStoredSeason({ getItem: () => 'passing' }, SEASONS)).toBe('passing');
    expect(readStoredSeason({ getItem: () => 'passing' }, ['summer', 'autumn'])).toBeNull();
  });

  it('begins in summer, or in the season a link names, and a season held in itself', () => {
    expect([firstSeason('', 'passing', SEASONS), firstSeason('?now=Winter', 'passing', SEASONS), firstSeason('?now=monsoon', 'passing', SEASONS)]).toEqual(['summer', 'winter', 'summer']);
    expect([firstSeason('?now=winter', 'passing', ['summer']), firstSeason('?now=winter', 'spring', SEASONS)]).toEqual(['summer', 'spring']);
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
    expect(resolveSeason('?season=autumn', null, ['summer'])).toBe('summer');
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
