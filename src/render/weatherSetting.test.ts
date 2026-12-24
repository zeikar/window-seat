import { describe, expect, it } from 'vitest';
import { WEATHER_CHOICES, type WeatherChoice } from '../sim/Weather';
import { readStoredWeather, resolveWeather, WEATHER_STORAGE_KEY, weatherParam, WeatherSetting } from './weatherSetting';

describe('weatherParam', () => {
  it('takes a choice by its name, and nothing else', () => {
    expect(weatherParam('?weather=rain&seed=7')).toBe('rain');
    expect(weatherParam('?weather=%20Clear')).toBe('clear');
    expect(weatherParam('?weather=snow')).toBeNull();
    expect(weatherParam('')).toBeNull();
  });
});

describe('the weather chosen', () => {
  const blocked = {
    getItem: (): string | null => {
      throw new Error('blocked');
    },
    setItem: (): void => {
      throw new Error('blocked');
    },
  };

  it('is auto by default, the stored choice before that, and the URL’s before both', () => {
    expect([resolveWeather('', null), resolveWeather('', 'rain'), resolveWeather('?weather=clear', 'rain'), resolveWeather('?weather=auto', 'rain')]).toEqual(['auto', 'rain', 'clear', 'auto']);
  });

  it('reads back only a choice, and none from a blocked storage', () => {
    for (const choice of WEATHER_CHOICES) expect(readStoredWeather({ getItem: (key) => (key === WEATHER_STORAGE_KEY ? choice : null) })).toBe(choice);
    expect([readStoredWeather({ getItem: () => 'snow' }), readStoredWeather(null), readStoredWeather(blocked)]).toEqual([null, null, null]);
  });

  it('is kept and put in force once, going round by cycle', () => {
    const kept: string[] = [];
    const applied: WeatherChoice[] = [];
    const weather = new WeatherSetting({ choice: 'auto', storage: { setItem: (key, value) => void kept.push(`${key}=${value}`) }, apply: (choice) => applied.push(choice) });
    expect([kept, applied]).toEqual([[], []]);
    weather.set('auto');
    for (let i = 0; i < 3; i++) weather.cycle();
    expect(kept).toEqual(['auto', 'clear', 'rain', 'auto'].map((c) => `${WEATHER_STORAGE_KEY}=${c}`));
    expect(applied).toEqual(['clear', 'rain', 'auto']);
    const forgetful = new WeatherSetting({ choice: 'auto', storage: blocked, apply: (choice) => applied.push(choice) });
    forgetful.set('rain');
    expect([forgetful.choice, applied.at(-1)]).toEqual(['rain', 'rain']);
  });
});
