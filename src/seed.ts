import { FIRST_COAST_MAX_M, SEED_DRAWS_MAX } from './config';
import { isSeed, seedFromString } from './sim/random';
import { firstCoast } from './world/line';

/** The URL parameter that holds the line's seed. */
export const SEED_PARAM = 'seed';
/** The e2e URL parameter that freezes the ride at a distance (m), with dt = 0. */
export const FREEZE_PARAM = 'freeze';
/** The e2e and dev URL parameter that picks a reference camera view (`?view=interior`). */
export const VIEW_PARAM = 'view';

/**
 * The reference camera views: `window`, out of the window (the ride's own view), and
 * `interior`, the interior close-up (config.ts, INTERIOR_VIEW).
 */
export type ReferenceView = 'window' | 'interior';

/** The parts of `window.location` and `window.history` the seed handling uses. */
export interface SeedLocation {
  readonly href: string;
}
export interface SeedHistory {
  readonly state: unknown;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
}

/** A uniformly random seed from `random` (default: the platform's CSPRNG). */
export function randomSeed(random: () => number = cryptoUint32): number {
  const seed = Math.floor(random()) >>> 0;
  return isSeed(seed) ? seed : 0;
}

function cryptoUint32(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
}

/**
 * A random seed for a new ride, whose line comes to the sea early on (#344): drawn again until its first coast lies within
 * FIRST_COAST_MAX_M, and after SEED_DRAWS_MAX draws the one that came nearest to it.
 */
export function drawSeed(random?: () => number): number {
  let best = randomSeed(random);
  let nearest = firstCoast(best);
  for (let draws = 1; nearest > FIRST_COAST_MAX_M && draws < SEED_DRAWS_MAX; draws++) {
    const seed = randomSeed(random);
    const coast = firstCoast(seed);
    if (coast < nearest) [best, nearest] = [seed, coast];
  }
  return best;
}

/**
 * The seed of this ride. With `?seed=` in the URL, the seed for its value (`seedFromString`:
 * a canonical uint32 is itself, anything else is hashed). Without one, or with an empty
 * value, a new one from `random` ({@link drawSeed}), written into the URL with `history.replaceState` (keeping every
 * other parameter and the hash), so the link replays the same line.
 */
export function resolveSeed(location: SeedLocation, history: SeedHistory, random?: () => number): number {
  const url = new URL(location.href);
  const value = url.searchParams.get(SEED_PARAM);
  if (value !== null && value !== '') return seedFromString(value);
  const seed = drawSeed(random);
  url.searchParams.set(SEED_PARAM, String(seed));
  history.replaceState(history.state, '', url);
  return seed;
}

/**
 * The frozen distance (m) from `?freeze=<distance>`, or null when absent or not a finite
 * number. Used by the e2e build to render a fixed distance with dt = 0.
 */
export function freezeDistance(search: string): number | null {
  const value = new URLSearchParams(search).get(FREEZE_PARAM);
  if (value === null || value.trim() === '') return null;
  const distance = Number(value);
  return Number.isFinite(distance) ? distance : null;
}

/** The camera view `?view=` asks for: `interior`, or the ride's own `window` view otherwise. */
export function referenceView(search: string): ReferenceView {
  return new URLSearchParams(search).get(VIEW_PARAM) === 'interior' ? 'interior' : 'window';
}
