import { describe, expect, it } from 'vitest';
import { GOLDEN_HOUR, SUMMER_SKY } from '../palette';
import { mixColour, skyHourParam, withSky } from './skyHour';

describe('the sky between two hours', () => {
  it('is the one’s at 0 and the other’s at 1, and leaves the land alone', () => {
    expect(withSky(GOLDEN_HOUR, SUMMER_SKY, 0)).toEqual(GOLDEN_HOUR);
    expect(withSky(GOLDEN_HOUR, SUMMER_SKY, 1)).toEqual({ ...GOLDEN_HOUR, ...SUMMER_SKY });
  });

  it('mixes colours channel by channel', () => {
    const half = withSky(GOLDEN_HOUR, SUMMER_SKY, 0.5);
    expect(half.cloudSun).toBe(0.5);
    expect(half.cloudTop).toBe(mixColour(GOLDEN_HOUR.cloudTop, SUMMER_SKY.cloudTop, 0.5));
    const channel = (c: number, shift: number): number => (c >> shift) & 255;
    for (const shift of [0, 8, 16]) {
      expect(channel(half.cloudTop, shift)).toBe(Math.round((channel(GOLDEN_HOUR.cloudTop, shift) + channel(SUMMER_SKY.cloudTop, shift)) / 2));
    }
  });

  it('is asked for by `?sky=`, from 0 to 1', () => {
    expect(skyHourParam('?sky=0.5')).toBe(0.5);
    for (const search of ['', '?sky=2', '?sky=-1', '?sky=noon']) expect(skyHourParam(search)).toBe(0);
  });
});
