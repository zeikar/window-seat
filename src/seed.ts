import { isSeed, seedFromString } from './sim/random';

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
 * The seed of this ride. With `?seed=` in the URL, the seed for its value (`seedFromString`:
 * a canonical uint32 is itself, anything else is hashed). Without one, or with an empty
 * value, a new random seed, written into the URL with `history.replaceState` (keeping every
 * other parameter and the hash), so the link replays the same line.
 */
export function resolveSeed(location: SeedLocation, history: SeedHistory, random?: () => number): number {
  const url = new URL(location.href);
  const value = url.searchParams.get(SEED_PARAM);
  if (value !== null && value !== '') return seedFromString(value);
  const seed = randomSeed(random);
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
