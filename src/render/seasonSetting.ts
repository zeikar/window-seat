// With the ending, as scripts/first-paint.ts, which the build's own config loads, reads this too.
import { choicesOf, SEASONS, SEASONS_READY, type Season, type SeasonChoice } from '../sim/season.ts';
import type { QualityStorage } from './quality';

// The season setting (#360): `?season=` wins, then the rider's stored choice, then summer. Only what is offered counts as a choice,
// so a season that is not ready yet, or no longer, falls back without a word. Once all four are offered the year can go by
// (`passing`, #370), and does for a rider who has chosen nothing. How one comes over is render/LiveSeason.ts.

export const SEASON_PARAM = 'season';
/** The season there is as the year goes by, in a link. */
export const SEASON_NOW_PARAM = 'now';
/** E2e and dev builds alone: what the page offers (`?seasons=summer,autumn`), in place of what is ready. */
const SEASONS_PARAM = 'seasons';
export const SEASON_STORAGE_KEY = 'window-seat.season';

/** Whether a value is one of the choices there are where these seasons are offered. */
export function isSeasonChoice(value: unknown, offered: readonly Season[] = SEASONS_READY): value is SeasonChoice {
  return (choicesOf(offered) as readonly unknown[]).includes(value);
}

/** The seasons `?seasons=` names, in the ride's own order, or null where it names none. */
export function seasonsParam(search: string): readonly Season[] | null {
  const named = new URLSearchParams(search).get(SEASONS_PARAM)?.split(',');
  const offered = SEASONS.filter((season) => named?.includes(season));
  return offered.length > 0 ? offered : null;
}

/** The choice `?season=` makes, or null where it makes none. */
export function seasonParam(search: string, offered?: readonly Season[]): SeasonChoice | null {
  const value = new URLSearchParams(search).get(SEASON_PARAM)?.trim().toLowerCase();
  return isSeasonChoice(value, offered) ? value : null;
}

/** The choice at load: the URL's, then the stored one, then that of a rider who has made none, summer unless another is given ({@link unchosen}). */
export function resolveSeason(search: string, stored: SeasonChoice | null, offered?: readonly Season[], none: SeasonChoice = 'summer'): SeasonChoice {
  return seasonParam(search, offered) ?? stored ?? none;
}

/** What a rider who has chosen nothing rides in: the year going by, once it has all its seasons, else summer. */
export const unchosen = (offered: readonly Season[]): SeasonChoice => (isSeasonChoice('passing', offered) ? 'passing' : 'summer');

/** The season a ride begins in with a choice: the one chosen, or as the year goes by the one a link names (`?now=`), else summer. */
export function firstSeason(search: string, choice: SeasonChoice, offered: readonly Season[] = SEASONS_READY): Season {
  if (choice !== 'passing') return choice;
  const now = new URLSearchParams(search).get(SEASON_NOW_PARAM)?.trim().toLowerCase();
  return offered.find((season) => season === now) ?? 'summer';
}

/** The stored choice, or null when there is none, it is not offered, or storage fails. */
export function readStoredSeason(storage: Pick<QualityStorage, 'getItem'> | null, offered?: readonly Season[]): SeasonChoice | null {
  try {
    const value = storage?.getItem(SEASON_STORAGE_KEY) ?? null;
    return isSeasonChoice(value, offered) ? value : null;
  } catch {
    return null;
  }
}

export interface SeasonSettingOptions {
  /** The choice at load ({@link resolveSeason}); it is not stored. */
  readonly choice: SeasonChoice;
  /** What the rider can choose from; those that are ready unless given. */
  readonly offered?: readonly SeasonChoice[];
  readonly storage?: Pick<QualityStorage, 'setItem'> | null;
  /** Put a choice in force: called when the rider makes another. */
  readonly apply: (choice: SeasonChoice) => void;
}

/** The rider's choice: what the settings menu sets. */
export class SeasonSetting {
  private current: SeasonChoice;
  private readonly options: SeasonSettingOptions;

  constructor(options: SeasonSettingOptions) {
    this.options = options;
    this.current = options.choice;
  }

  get choice(): SeasonChoice {
    return this.current;
  }

  get offered(): readonly SeasonChoice[] {
    return this.options.offered ?? SEASONS_READY;
  }

  /** Choose, keep the choice for the next visit, and put it in force if it is another. */
  set(choice: SeasonChoice): void {
    const other = choice !== this.current;
    this.current = choice;
    try {
      this.options.storage?.setItem(SEASON_STORAGE_KEY, choice);
    } catch {
      // Not kept: the choice still holds for this visit.
    }
    if (other) this.options.apply(choice);
  }
}
