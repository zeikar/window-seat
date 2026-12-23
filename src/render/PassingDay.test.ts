import { describe, expect, it } from 'vitest';
import { GOLDEN_HOUR, SUMMER_DAY, type Palette } from '../palette';
import { DayClock, type DayLine } from '../sim/DayClock';
import { PassingDay } from './PassingDay';

const LINE: DayLine = { hiddenAhead: () => 0, tunnelAhead: () => Infinity, stopAhead: () => Infinity };

describe('the passing day', () => {
  it('asks for nothing at rest, for the way between two hours as it passes, and for the hour itself as it arrives', () => {
    const clock = new DayClock(
      [
        { hour: 'day', rest: 10, exit: 'open', passage: 60 },
        { hour: 'golden', rest: 10, exit: 'open', passage: 60 },
      ],
      LINE,
    );
    const told: string[] = [];
    const name = (hour: Palette): string => (hour === SUMMER_DAY ? 'day' : hour === GOLDEN_HOUR ? 'golden' : '?');
    const live = {
      put: (hour: Palette) => void told.push(name(hour)),
      pass: (from: Palette, to: Palette, share: number, sun: number) => {
        expect([share, sun]).toEqual([clock.share, clock.sun]);
        const way = `${name(from)}>${name(to)}`;
        if (told.at(-1) !== way) told.push(way);
      },
    };
    const day = new PassingDay(clock, [SUMMER_DAY, GOLDEN_HOUR], live);
    const run = (seconds: number): void => {
      for (let i = 0; i < seconds * 20; i++) day.update(0.05, i, 25);
    };
    run(9.9);
    expect(told).toEqual([]);
    run(180);
    expect(told).toEqual(['day>golden', 'golden', 'golden>day', 'day', 'day>golden']);
    // Paused, the day stands.
    const { share } = clock;
    for (let i = 0; i < 100; i++) day.update(0, 0, 0);
    expect(clock.share).toBe(share);
  });
});
