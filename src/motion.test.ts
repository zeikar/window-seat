import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, SPEED_MAX, SPEED_MIN } from './config';
import { FULL_MOTION, REDUCED_MOTION, REDUCED_MOTION_QUERY, motionPrefs, prefersReducedMotion } from './motion';

describe('motion preferences', () => {
  it('starts at cruise speed with sway and every near pole by default', () => {
    expect(motionPrefs(false)).toBe(FULL_MOTION);
    expect(FULL_MOTION).toMatchObject({ reduced: false, initialSpeed: CRUISE_SPEED, sway: true, nearDensity: 1 });
  });

  it('under reduced motion starts slower, without sway, with fewer near poles', () => {
    const reduced = motionPrefs(true);
    expect(reduced).toBe(REDUCED_MOTION);
    expect(reduced.reduced).toBe(true);
    expect(reduced.initialSpeed).toBeLessThan(CRUISE_SPEED);
    // Still a speed the controls can step up from.
    expect(reduced.initialSpeed).toBeGreaterThanOrEqual(SPEED_MIN);
    expect(reduced.initialSpeed).toBeLessThan(SPEED_MAX);
    expect(reduced.sway).toBe(false);
    expect(reduced.nearDensity).toBeGreaterThan(0);
    expect(reduced.nearDensity).toBeLessThan(1);
  });

  it('reads the media query, and is false without matchMedia', () => {
    const queries: string[] = [];
    const win = (matches: boolean) => ({
      matchMedia: (q: string) => {
        queries.push(q);
        return { matches };
      },
    });
    expect(prefersReducedMotion(win(true))).toBe(true);
    expect(prefersReducedMotion(win(false))).toBe(false);
    expect(prefersReducedMotion({})).toBe(false);
    expect(queries).toEqual([REDUCED_MOTION_QUERY, REDUCED_MOTION_QUERY]);
  });
});
