import { CRUISE_SPEED, DAY_CROSSING, REDUCED_MOTION_NEAR_DENSITY, REDUCED_MOTION_SPEED, REDUCED_MOTION_SUN_CROSSING_M } from './config';

// Motion preferences: one options object, read from `prefers-reduced-motion` and handed to
// the ride (start speed), the engine (sway amount) and the world (near-pole density). It
// lives outside src/ui/ and src/render/ so both sides can use it without importing each other.

export interface MotionPrefs {
  /** The user asked the system for reduced motion. */
  readonly reduced: boolean;
  /** Target speed the ride starts at (m/s). The user can still change it. */
  readonly initialSpeed: number;
  /** Carriage sway amount, with the straps and the rail-joint nod: 1 full, 0 off. */
  readonly sway: number;
  /** Share (0–1) of utility poles that are built; thinned at build time, not in the chunk data. */
  readonly nearDensity: number;
  /** The line the passing day's sun crosses over (m; sim/DayClock.ts): longer, its light goes round more slowly. */
  readonly sunCrossingM: number;
}

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export const FULL_MOTION: MotionPrefs = Object.freeze({
  reduced: false,
  initialSpeed: CRUISE_SPEED,
  sway: 1,
  nearDensity: 1,
  sunCrossingM: DAY_CROSSING.lengthM,
});

export const REDUCED_MOTION: MotionPrefs = Object.freeze({
  reduced: true,
  initialSpeed: REDUCED_MOTION_SPEED,
  sway: 0,
  nearDensity: REDUCED_MOTION_NEAR_DENSITY,
  sunCrossingM: REDUCED_MOTION_SUN_CROSSING_M,
});

export function motionPrefs(reduced: boolean): MotionPrefs {
  return reduced ? REDUCED_MOTION : FULL_MOTION;
}

/** Whether the media query reports reduced motion; false where `matchMedia` is missing. */
export function prefersReducedMotion(win: MediaQueryWindow): boolean {
  return typeof win.matchMedia === 'function' && win.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/** The parts of `window` {@link watchReducedMotion} uses. */
export interface MediaQueryWindow {
  matchMedia?: (query: string) => {
    readonly matches: boolean;
    addEventListener?(type: 'change', listener: () => void): void;
    removeEventListener?(type: 'change', listener: () => void): void;
  };
}

/**
 * Calls `onChange` with the new value whenever the reduced-motion preference changes (the user
 * flips the system setting mid-ride). Returns a function that stops watching. Does nothing
 * where `matchMedia` is missing.
 */
export function watchReducedMotion(win: MediaQueryWindow, onChange: (reduced: boolean) => void): () => void {
  if (typeof win.matchMedia !== 'function') return () => {};
  const query = win.matchMedia(REDUCED_MOTION_QUERY);
  const listener = (): void => onChange(query.matches);
  query.addEventListener?.('change', listener);
  return () => query.removeEventListener?.('change', listener);
}
