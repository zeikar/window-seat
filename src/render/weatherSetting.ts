import { WEATHER_CHOICES, type WeatherChoice } from '../sim/Weather';
import type { QualityStorage } from './quality';

// The weather setting (#189): `auto`, the line's own weather, or one held. `?weather=` wins, then the rider's
// stored choice, then auto. How a choice comes over is sim/Weather.ts.

export const WEATHER_PARAM = 'weather';
export const WEATHER_STORAGE_KEY = 'window-seat.weather';

export function isWeatherChoice(value: unknown): value is WeatherChoice {
  return (WEATHER_CHOICES as readonly unknown[]).includes(value);
}

/** The choice `?weather=` makes, or null where it makes none. */
export function weatherParam(search: string): WeatherChoice | null {
  const value = new URLSearchParams(search).get(WEATHER_PARAM)?.trim().toLowerCase();
  return isWeatherChoice(value) ? value : null;
}

/** The choice at load: the URL's, then the stored one, then auto. */
export function resolveWeather(search: string, stored: WeatherChoice | null): WeatherChoice {
  return weatherParam(search) ?? stored ?? 'auto';
}

export function nextWeather(choice: WeatherChoice): WeatherChoice {
  return WEATHER_CHOICES[(WEATHER_CHOICES.indexOf(choice) + 1) % WEATHER_CHOICES.length] ?? 'auto';
}

/** The stored choice, or null when there is none, it is not a choice, or storage fails. */
export function readStoredWeather(storage: Pick<QualityStorage, 'getItem'> | null): WeatherChoice | null {
  try {
    const value = storage?.getItem(WEATHER_STORAGE_KEY) ?? null;
    return isWeatherChoice(value) ? value : null;
  } catch {
    return null;
  }
}

export interface WeatherSettingOptions {
  /** The choice at load ({@link resolveWeather}); it is not stored. */
  readonly choice: WeatherChoice;
  readonly storage?: Pick<QualityStorage, 'setItem'> | null;
  /** Put a choice in force: called when the rider makes another. */
  readonly apply: (choice: WeatherChoice) => void;
}

/** The rider's choice: what the settings menu sets and W cycles. */
export class WeatherSetting {
  private current: WeatherChoice;
  private readonly options: WeatherSettingOptions;

  constructor(options: WeatherSettingOptions) {
    this.options = options;
    this.current = options.choice;
  }

  get choice(): WeatherChoice {
    return this.current;
  }

  /** Choose, keep the choice for the next visit, and put it in force if it is another. */
  set(choice: WeatherChoice): void {
    const other = choice !== this.current;
    this.current = choice;
    try {
      this.options.storage?.setItem(WEATHER_STORAGE_KEY, choice);
    } catch {
      // Not kept: the choice still holds for this visit.
    }
    if (other) this.options.apply(choice);
  }

  /** Move to the next choice: auto, clear, rain, then auto again. */
  cycle(): void {
    this.set(nextWeather(this.current));
  }
}
