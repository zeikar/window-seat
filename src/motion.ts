import { CRUISE_SPEED, REDUCED_MOTION_NEAR_DENSITY, REDUCED_MOTION_SPEED } from './config';

// Motion preferences: one options object, read once at startup from
// `prefers-reduced-motion` and handed to the engine and the world builder. It lives outside
// src/ui/ and src/render/ so both sides can use it without importing each other.

export interface MotionPrefs {
  /** The user asked the system for reduced motion. */
  readonly reduced: boolean;
  /** Target speed the ride starts at (m/s). The user can still change it. */
  readonly initialSpeed: number;
  /** Carriage sway on or off. */
  readonly sway: boolean;
  /** Share (0–1) of near poles that are built; thinned at build time, not in the chunk data. */
  readonly nearDensity: number;
}

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export const FULL_MOTION: MotionPrefs = Object.freeze({
  reduced: false,
  initialSpeed: CRUISE_SPEED,
  sway: true,
  nearDensity: 1,
});

export const REDUCED_MOTION: MotionPrefs = Object.freeze({
  reduced: true,
  initialSpeed: REDUCED_MOTION_SPEED,
  sway: false,
  nearDensity: REDUCED_MOTION_NEAR_DENSITY,
});

export function motionPrefs(reduced: boolean): MotionPrefs {
  return reduced ? REDUCED_MOTION : FULL_MOTION;
}

/** Whether the media query reports reduced motion; false where `matchMedia` is missing. */
export function prefersReducedMotion(win: { matchMedia?: (query: string) => { matches: boolean } }): boolean {
  return typeof win.matchMedia === 'function' && win.matchMedia(REDUCED_MOTION_QUERY).matches;
}
