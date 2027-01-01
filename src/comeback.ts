import { SPEED_MAX, SPEED_MIN } from './config';
import { placeParam } from './share';

/*
 * The page's own two reloads, "Try again" and the sound's, bring the rider back to where they were (#342). What they
 * leave behind is what a link to the place says (share.ts), with the speed and the pause. index.html keeps it for the one load that
 * follows and hands it out, as its button must work where none of this code came; here it is read. Any other load finds nothing.
 */

/** Where the rider was. */
export interface Left {
  /** What a link says that begins the ride there (`?seed=…&at=…`). The address itself stays as it was. */
  readonly search: string;
  /** The speed the rider has chosen (m/s). */
  readonly speed: number;
  readonly paused: boolean;
}

/** What index.html does of it, as `window.comeback`. */
export interface Comeback {
  /** What the page before this one left for it, unread, and left again by {@link reload} until the ride takes it. */
  taken: unknown;
  /** Where the rider is now, once there is a picture. */
  now: (() => Left) | null;
  /** Reloads the page, leaving where the rider is. */
  reload(): void;
}

declare global {
  interface Window {
    comeback?: Comeback;
  }
}

/** Where a ride goes on from that was left. */
export interface Resumed {
  readonly search: string;
  readonly speed: number | null;
  readonly paused: boolean;
}

/** What `taken` says of where the ride was left, or null where that is nothing, or no place. */
export function readLeft(taken: unknown): Resumed | null {
  try {
    const { search, speed, paused } = taken as Left;
    if (typeof search !== 'string' || placeParam(search) === null) return null;
    return { search, speed: Number.isFinite(speed) && speed >= SPEED_MIN && speed <= SPEED_MAX ? speed : null, paused: paused === true };
  } catch {
    return null;
  }
}
