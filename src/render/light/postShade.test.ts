import { Vector3, Vector4 } from 'three';
import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, POLE_LATERAL, POST_SHADE } from '../../config';
import { GOLDEN_HOUR } from '../../palette';
import { standingPolePosition } from '../../world/generate';
import { createLook } from '../toon';
import { PostShade, postShade } from './postShade';

const SEED = 42;
const sun = createLook(GOLDEN_HOUR).uniforms.uSunDir.value;
const place = standingPolePosition(SEED, 11)!;
/** Where the train is as that pole's shadow comes over the middle of the window. */
const over = place + (sun.x * POLE_LATERAL) / -sun.z;

describe('the shadow of a pole over the seats (#303)', () => {
  it('stands where the pole keeps the sun out, and slides with the train', () => {
    const at = new Vector4(0, 0, 1, -1);
    const shade = new PostShade(SEED, at, sun);
    shade.update(over, 0, 1);
    expect(at.toArray()).toEqual([over - place, POST_SHADE.deep, POST_SHADE.halfM, -POLE_LATERAL]);
    // The way to the sun from the rig's middle meets it.
    expect(at.x - (sun.x * POLE_LATERAL) / -sun.z).toBeCloseTo(0, 6);
    shade.update(over + 1, 0, 1);
    expect(at.x).toBeCloseTo(over + 1 - place, 6);
  });

  it('widens and pales with speed, so that at no speed it flickers', () => {
    let last = postShade(0);
    for (let v = 1; v <= 30; v++) {
      const now = postShade(v);
      expect(now.half).toBeGreaterThan(last.half);
      expect(now.deep).toBeLessThanOrEqual(last.deep);
      expect(postShade(v, true).deep).toBeLessThanOrEqual(now.deep);
      last = now;
    }
    const fast = postShade(CRUISE_SPEED);
    expect(fast.deep).toBe(POST_SHADE.deepFast);
    // It takes about a tenth of a second over any place: six frames.
    expect((2 * fast.half) / CRUISE_SPEED).toBeGreaterThan(0.095);
    expect(postShade(CRUISE_SPEED, true).deep).toBe(0);
  });

  it('is none where no pole stands, and with the sun behind the train or down', () => {
    const at = new Vector4(0, 0, 1, -1);
    // Thinned to half, every other pole is gone.
    const shade = new PostShade(SEED, at, sun);
    const depths = [10, 11].map((k) => {
      shade.update(standingPolePosition(SEED, k)! + over - place, 0, 0.5);
      return at.y;
    });
    expect(depths.filter((d) => d === 0)).toHaveLength(1);
    for (const other of [new Vector3(0.5, 0.6, 0.6), new Vector3(0.8, -0.1, -0.5)]) {
      new PostShade(SEED, at, other).update(over, 0, 1);
      expect(at.y).toBe(0);
    }
  });
});
