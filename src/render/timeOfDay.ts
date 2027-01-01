import type { QualityStorage } from './quality';

// The time setting (#138): `auto`, the passing day, or one of its hours held. `?time=` wins, then the
// rider's stored choice, then auto. What a choice does to the picture is render/PassingDay.ts.

/** What a rider can choose, in the order of the menu and of T; the hours by their names in DAY_STATIONS (config.ts). */
export const TIME_CHOICES = ['auto', 'day', 'golden', 'dusk', 'night'] as const;
export type TimeChoice = (typeof TIME_CHOICES)[number];

export const TIME_PARAM = 'time';
/** The URL parameter with the hour the passing day begins in, which goes on from there (share.ts). */
export const HOUR_PARAM = 'hour';
export const TIME_STORAGE_KEY = 'window-seat.time';

export function isTimeChoice(value: unknown): value is TimeChoice {
  return (TIME_CHOICES as readonly unknown[]).includes(value);
}

/** The choice `?time=` makes, or null where it makes none. */
export function timeParam(search: string): TimeChoice | null {
  const value = new URLSearchParams(search).get(TIME_PARAM)?.trim().toLowerCase();
  return isTimeChoice(value) ? value : null;
}

/** The choice at load: the URL's, then the stored one, then auto. */
export function resolveTime(search: string, stored: TimeChoice | null): TimeChoice {
  return timeParam(search) ?? stored ?? 'auto';
}

export function nextTime(choice: TimeChoice): TimeChoice {
  return TIME_CHOICES[(TIME_CHOICES.indexOf(choice) + 1) % TIME_CHOICES.length] ?? 'auto';
}

/** The stored choice, or null when there is none, it is not a choice, or storage fails. */
export function readStoredTime(storage: Pick<QualityStorage, 'getItem'> | null): TimeChoice | null {
  try {
    const value = storage?.getItem(TIME_STORAGE_KEY) ?? null;
    return isTimeChoice(value) ? value : null;
  } catch {
    return null;
  }
}

export interface TimeOfDayOptions {
  /** The choice at load ({@link resolveTime}); it is not stored. */
  readonly choice: TimeChoice;
  readonly storage?: Pick<QualityStorage, 'setItem'> | null;
  /** Put a choice in force: called when the rider makes another. */
  readonly apply: (choice: TimeChoice) => void;
}

/** The rider's choice: what the settings menu sets and T cycles. */
export class TimeOfDay {
  private current: TimeChoice;
  private readonly options: TimeOfDayOptions;

  constructor(options: TimeOfDayOptions) {
    this.options = options;
    this.current = options.choice;
  }

  get choice(): TimeChoice {
    return this.current;
  }

  /** Choose, keep the choice for the next visit, and put it in force if it is another. */
  set(choice: TimeChoice): void {
    const other = choice !== this.current;
    this.current = choice;
    try {
      this.options.storage?.setItem(TIME_STORAGE_KEY, choice);
    } catch {
      // Not kept: the choice still holds for this visit.
    }
    if (other) this.options.apply(choice);
  }

  /** Move to the next choice: auto, then the hours of the day in their order, then auto again. */
  cycle(): void {
    this.set(nextTime(this.current));
  }
}
