import { describe, expect, it } from 'vitest';
import { landUseAt } from '../../world/landuse';
import { nextStop, openingStation } from '../../world/line';
import { STOP_RATE } from '../stop/kit';
import { distantFrogs, paddiesRound } from './distant';
import { DISTANT } from './tone';

/** Some hundred stops of several lines, from the one the ride opens at. */
const STOPS = [1, 2, 7, 42].flatMap((seed) => {
  const at: { seed: number; stop: number }[] = [];
  while (at.length < 25) at.push({ seed, stop: at.length === 0 ? openingStation(seed).stop : nextStop(seed, at.at(-1)!.stop).stop });
  return at;
});

describe('the paddies round a stop', () => {
  it('are the ones the window shows, within earshot, and none are missed', () => {
    let some = 0;
    for (const { seed, stop } of STOPS) {
      const paddies = paddiesRound(seed, stop);
      for (const { along, out, loud } of paddies) {
        expect(Math.hypot(along, out)).toBeLessThanOrEqual(DISTANT.reach);
        // Just within its nearest corner or edge.
        expect([-0.1, 0.1].some((d) => landUseAt(seed, stop + along + d, out + 0.1)?.kind === 'paddy')).toBe(true);
        expect(loud).toBeGreaterThan(0);
      }
      let seen = false;
      for (let along = -390; along < 400 && !seen; along += 20) {
        for (let out = 12; out < 390 && !seen; out += 20) seen = Math.hypot(along, out) < DISTANT.reach && landUseAt(seed, stop + along, out)?.kind === 'paddy';
      }
      if (seen) expect(paddies.length).toBeGreaterThan(0);
      if (paddies.length > 0) some++;
    }
    // Stations lie in villages: most have none.
    expect(some).toBeGreaterThan(20);
    expect(some).toBeLessThan(80);
  });

  it('have frogs at a level that goes by their area and the way, the same each time', () => {
    const { seed, stop } = STOPS.find((at) => paddiesRound(at.seed, at.stop).length > 0)!;
    const [frogs, again] = [distantFrogs(seed, stop), distantFrogs(seed, stop)];
    expect(frogs).toEqual(again);
    expect(frogs.map(({ level }) => level)).toEqual(paddiesRound(seed, stop).map(({ loud }) => DISTANT.level * Math.min(loud, DISTANT.most)));
    // As long as the station's own singers go round.
    for (const { sound } of frogs) expect(sound.length).toBe(14 * STOP_RATE);
  });
});
