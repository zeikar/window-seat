import { WEATHER_CHOICES, type WeatherChoice } from '../sim/Weather';

// The weather setting (#189): `auto`, the line's own weather, or one held.

const WEATHER_PARAM = 'weather';

export function isWeatherChoice(value: unknown): value is WeatherChoice {
  return (WEATHER_CHOICES as readonly unknown[]).includes(value);
}

/** The choice `?weather=` makes, or null where it makes none. */
export function weatherParam(search: string): WeatherChoice | null {
  const value = new URLSearchParams(search).get(WEATHER_PARAM)?.trim().toLowerCase();
  return isWeatherChoice(value) ? value : null;
}
