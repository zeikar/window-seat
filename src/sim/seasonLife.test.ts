import { describe, expect, it } from 'vitest';
import { SONGS } from '../audio/outside/chorus';
import { SEASON_FIELDS } from '../config';
import { SIGHTING_KINDS } from '../world/birds';
import { SEASONS } from './season';
import { LIFE } from './seasonLife';

describe('what is heard and seen in which season (#365)', () => {
  it('names every voice and every visitor there is, and nobody else', () => {
    // A singer or a visitor that is added has to say when it is there.
    expect(Object.keys(LIFE).sort()).toEqual([...SONGS, ...SIGHTING_KINDS, 'rain', 'fireworks'].sort());
  });

  it('is summer as it was, and each season something otherwise', () => {
    for (const [name, by] of Object.entries(LIFE)) {
      expect(Object.keys(by), name).toEqual([...SEASONS]);
      expect(by.summer, name).toBe(1);
      for (const season of SEASONS) expect(by[season], name).toBeGreaterThanOrEqual(0);
    }
    for (const season of ['autumn', 'winter', 'spring'] as const) expect(Object.values(LIFE).some((by) => by[season] !== 1), season).toBe(true);
  });

  it('has who needs the water only where the paddies hold it', () => {
    for (const season of SEASONS) expect([LIFE.frogs[season] > 0, LIFE.egrets[season] > 0], season).toEqual([SEASON_FIELDS[season].wet > 0, SEASON_FIELDS[season].wet > 0]);
  });
});
