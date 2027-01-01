import { describe, expect, it } from 'vitest';
import { GOLDEN_HOUR } from '../palette';
import { createSkies, type DayHours } from './hours';
import { LiveSeason } from './LiveSeason';
import { createLook } from './toon';

describe('the live season', () => {
  it('puts another in force once and whole: the look first, which the rest asks, then the chunks and the hours, and the picture last, all of it in that one call', () => {
    const look = createLook(GOLDEN_HOUR);
    const told: string[] = [];
    const one = createSkies(GOLDEN_HOUR);
    const hours: DayHours = { day: one, golden: one, dusk: one, night: one };
    const tell = (what: string) => (): void => void told.push(`${what} ${look.season}`);
    const given: DayHours[] = [];
    const turn = (to: DayHours): void => {
      given.push(to);
      tell('hours')();
    };
    const season = new LiveSeason({ look, hours, world: { renew: tell('chunks') }, day: { turn }, hour: { settle: tell('whole') }, engine: { redraw: tell('drawn') } });
    season.put('summer');
    expect([season.now, told]).toEqual(['summer', []]);
    season.put('autumn');
    season.put('autumn');
    expect(season.now).toBe('autumn');
    expect(told).toEqual(['chunks autumn', 'hours autumn', 'whole autumn', 'drawn autumn', 'whole autumn']);
    season.put('summer');
    // Summer's are the very hours it was given.
    expect(given.at(-1)).toBe(hours);
  });
});
