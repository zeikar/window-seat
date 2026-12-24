import { describe, expect, it } from 'vitest';
import { DAY_STATIONS } from '../config';
import { isTimeChoice, nextTime, readStoredTime, resolveTime, TIME_CHOICES, TIME_STORAGE_KEY, TimeOfDay, type TimeChoice } from './timeOfDay';

/** A storage in memory. */
function memory(value: string | null = null) {
  const kept = new Map(value === null ? [] : [[TIME_STORAGE_KEY, value]]);
  return { kept, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, v: string) => void kept.set(key, v) };
}

const blocked = {
  getItem: (): string | null => {
    throw new Error('blocked');
  },
  setItem: (): void => {
    throw new Error('blocked');
  },
};

describe('the time of day', () => {
  it('is auto by default, the stored choice before that, and the URL’s before both', () => {
    expect(resolveTime('', null)).toBe('auto');
    expect(resolveTime('', 'golden')).toBe('golden');
    expect(resolveTime('?time=day', 'golden')).toBe('day');
    expect(resolveTime('?seed=7&time=Auto', 'golden')).toBe('auto');
    for (const search of ['?time=', '?time=noon', '?time=0.5']) expect(resolveTime(search, 'day'), search).toBe('day');
  });

  it('offers auto and every hour of the day', () => {
    expect([...TIME_CHOICES].sort()).toEqual(['auto', ...DAY_STATIONS.map((s) => s.hour)].sort());
  });

  it('reads back only a choice, and none from a blocked storage', () => {
    for (const choice of TIME_CHOICES) expect(readStoredTime(memory(choice))).toBe(choice);
    expect(readStoredTime(memory('noon'))).toBeNull();
    expect(readStoredTime(memory())).toBeNull();
    expect(readStoredTime(null)).toBeNull();
    expect(readStoredTime(blocked)).toBeNull();
    expect(isTimeChoice('toString')).toBe(false);
  });

  it('keeps a choice and puts it in force once, going round by cycle', () => {
    const storage = memory();
    const applied: TimeChoice[] = [];
    const time = new TimeOfDay({ choice: 'auto', storage, apply: (choice) => applied.push(choice) });
    // The choice at load is not the rider's: nothing is kept or applied.
    expect([storage.kept.size, applied.length]).toEqual([0, 0]);
    time.set('auto');
    expect([storage.kept.get(TIME_STORAGE_KEY), applied.length]).toEqual(['auto', 0]);
    for (const choice of ['day', 'golden', 'dusk', 'night', 'auto']) {
      time.cycle();
      expect([time.choice, storage.kept.get(TIME_STORAGE_KEY), applied.at(-1)]).toEqual([choice, choice, choice]);
    }
    expect(nextTime('night')).toBe('auto');
    const forgetful = new TimeOfDay({ choice: 'auto', storage: blocked, apply: (choice) => applied.push(choice) });
    forgetful.set('day');
    expect([forgetful.choice, applied.at(-1)]).toEqual(['day', 'day']);
  });
});
