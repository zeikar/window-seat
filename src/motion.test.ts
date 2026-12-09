import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, SPEED_MAX, SPEED_MIN } from './config';
import {
  FULL_MOTION,
  REDUCED_MOTION,
  REDUCED_MOTION_QUERY,
  motionPrefs,
  prefersReducedMotion,
  watchReducedMotion,
} from './motion';

describe('motion preferences', () => {
  it('starts at cruise speed with sway and every near pole by default', () => {
    expect(motionPrefs(false)).toBe(FULL_MOTION);
    expect(FULL_MOTION).toMatchObject({ reduced: false, initialSpeed: CRUISE_SPEED, sway: 1, nearDensity: 1 });
  });

  it('under reduced motion starts slower, without sway, with fewer near poles', () => {
    const reduced = motionPrefs(true);
    expect(reduced).toBe(REDUCED_MOTION);
    expect(reduced.reduced).toBe(true);
    expect(reduced.initialSpeed).toBeLessThan(CRUISE_SPEED);
    // Still a speed the controls can step up from.
    expect(reduced.initialSpeed).toBeGreaterThanOrEqual(SPEED_MIN);
    expect(reduced.initialSpeed).toBeLessThan(SPEED_MAX);
    expect(reduced.sway).toBe(0);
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

describe('watchReducedMotion', () => {
  function fakeWindow() {
    const listeners = new Set<() => void>();
    const query = {
      matches: false,
      addEventListener: (_type: 'change', l: () => void) => listeners.add(l),
      removeEventListener: (_type: 'change', l: () => void) => listeners.delete(l),
    };
    const queries: string[] = [];
    const win = {
      matchMedia: (q: string) => {
        queries.push(q);
        return query;
      },
    };
    const flip = (matches: boolean) => {
      query.matches = matches;
      listeners.forEach((l) => l());
    };
    return { win, listeners, flip, queries };
  }

  it('reports each change of the preference until stopped', () => {
    const { win, listeners, flip, queries } = fakeWindow();
    const seen: boolean[] = [];
    const stop = watchReducedMotion(win, (reduced) => seen.push(reduced));
    expect(queries).toEqual([REDUCED_MOTION_QUERY]);
    expect(seen).toEqual([]);
    flip(true);
    flip(false);
    expect(seen).toEqual([true, false]);
    stop();
    expect(listeners.size).toBe(0);
    flip(true);
    expect(seen).toEqual([true, false]);
  });

  it('does nothing without matchMedia', () => {
    const stop = watchReducedMotion({}, () => {
      throw new Error('called');
    });
    expect(() => stop()).not.toThrow();
  });
});
