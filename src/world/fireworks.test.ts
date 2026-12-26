import { describe, expect, it } from 'vitest';
import { FIREWORKS, VIEW_HALF_WIDTH_TAN } from '../config';
import { DUSK, GOLDEN_HOUR, NIGHT, RAINY_NIGHT, SUMMER_DAY } from '../palette';
import { stretchAt } from './biomes';
import { shoreLateral } from './coast';
import { LONGEST_BURN_S, SHELLS, showIn, shownUnder, showNear, volley, volleysAt, type FireworkShow } from './fireworks';

const SEEDS = [1, 3, 7, 11, 2024];
const SHOWS = SEEDS.flatMap((seed) => Array.from({ length: 60 }, (_, cell) => ({ seed, show: showIn(seed, cell) })).filter((s): s is { seed: number; show: FireworkShow } => s.show !== null));

describe('the fireworks of a night (#254)', () => {
  it('are a find, and to be met in an evening: a show in every ten to twenty kilometres, and never two in one window', () => {
    const every = (SEEDS.length * 60 * FIREWORKS.cellM) / SHOWS.length;
    expect(every).toBeGreaterThan(10_000);
    expect(every).toBeLessThan(20_000);
    for (const seed of SEEDS) {
      const xs = SHOWS.filter((s) => s.seed === seed).map(({ show }) => show.x);
      for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThanOrEqual(FIREWORKS.cellM / 2);
    }
  });

  it('go up over the sea or behind a village, some of each', () => {
    for (const { seed, show } of SHOWS) {
      if (show.sea) expect(shoreLateral(seed, show.x)).toBeLessThan(show.lateral);
      else expect(stretchAt(seed, show.x).stretch.biome).toBe('village');
    }
    const sea = SHOWS.filter(({ show }) => show.sea).length;
    expect(sea).toBeGreaterThan(SHOWS.length / 6);
    expect(sea).toBeLessThan((SHOWS.length * 5) / 6);
  });

  it('are found from anywhere they are seen from, the nearest first', () => {
    for (const { seed, show } of SHOWS.slice(0, 40)) {
      const sees = show.lateral * VIEW_HALF_WIDTH_TAN;
      expect(showNear(seed, show.x, sees)).toEqual(show);
      for (const d of [-1200, 1200]) expect(showNear(seed, show.x + d, sees)).toEqual(show);
    }
    expect(showNear(7, SHOWS[0]!.show.x, 0)).toBeNull();
  });

  it('are the same whenever they are asked for, and every shell of a time is among its volleys', () => {
    const { seed, show } = SHOWS[3]!;
    const all = Array.from({ length: 300 }, (_, i) => volley(seed, show, i - 100)).flat();
    expect(volley(seed, show, 12)).toEqual(volley(seed, show, 12));
    for (let t = -100; t < 300; t += 3.7) {
      const [first, last] = volleysAt(t);
      const there = Array.from({ length: last - first + 1 }, (_, i) => volley(seed, show, first + i)).flat();
      for (const s of all) if (s.at > t - LONGEST_BURN_S && s.at < t + FIREWORKS.riseS) expect(there).toContainEqual(s);
    }
    expect(new Set(all.map(({ kind }) => kind)).size).toBe(Object.keys(SHELLS).length);
  });

  it('go up one at a time under reduced motion, and seldom', () => {
    const { seed, show } = SHOWS[0]!;
    const count = (calm: boolean): number => Array.from({ length: 240 }, (_, n) => volley(seed, show, n, calm)).flat().length;
    for (let n = 0; n < 240; n++) {
      const shells = volley(seed, show, n, true);
      expect(shells.length).toBeLessThanOrEqual(1);
      expect(shells.every(({ full }) => full === 1)).toBe(true);
    }
    expect(count(true)).toBeLessThan(count(false) / 3);
    expect(count(true)).toBeGreaterThan(40);
  });

  it('wait for the night and a clear sky', () => {
    expect(shownUnder(NIGHT.stars)).toBe(1);
    for (const { stars } of [SUMMER_DAY, GOLDEN_HOUR, DUSK, RAINY_NIGHT]) expect(shownUnder(stars)).toBe(0);
  });
});
