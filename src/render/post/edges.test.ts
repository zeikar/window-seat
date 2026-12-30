import { AdditiveBlending, OneFactor, PerspectiveCamera, Vector3, ZeroFactor } from 'three';
import { describe, expect, it } from 'vitest';
import { EDGE_CREASE_FROM_DEG, EDGE_CREASE_FULL_DEG, EDGE_FADE_FAR_M, EDGE_FADE_NEAR_M, OUTLINE_FADE_FAR_M } from '../../config';
import { EDGES_GLSL, edgesParam, GLASS_BLENDING, INK_LEVELS, inkLens, inkSun, REFLECTION_BLENDING } from './edges';

describe('depth edges (#56)', () => {
  it('are turned off by ?edges=0 only', () => {
    expect([edgesParam('?edges=0'), edgesParam('?edges=off'), edgesParam('?edges=false')]).toEqual([false, false, false]);
    expect([edgesParam(''), edgesParam('?edges=1'), edgesParam('?quality=high')]).toEqual([null, null, null]);
  });

  it('fade out with the distance, and are gone by 150 m, no later than the hulls', () => {
    expect(EDGE_FADE_NEAR_M).toBeLessThan(EDGE_FADE_FAR_M);
    expect(EDGE_FADE_FAR_M).toBeLessThanOrEqual(150);
    expect(EDGE_FADE_FAR_M).toBeLessThanOrEqual(OUTLINE_FADE_FAR_M);
    expect(EDGES_GLSL).toContain(`(1.0 - smoothstep(${EDGE_FADE_NEAR_M}.0, ${EDGE_FADE_FAR_M}.0, 1.0 / nearest))`);
    expect(EDGE_CREASE_FROM_DEG).toBeLessThan(EDGE_CREASE_FULL_DEG);
  });

  it('tell solid shapes from foliage by levels a mixed pixel cannot pass for', () => {
    expect(INK_LEVELS.foliage - INK_LEVELS.solid).toBeGreaterThan(0.1);
    // 1 is no ink: a level has to change the alpha of a far surface too.
    expect(Math.min(...Object.values(INK_LEVELS))).toBeGreaterThanOrEqual(1);
  });

  it('know the lens: where a direction falls on the image, with the view shifted', () => {
    const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 8000);
    camera.setViewOffset(1280, 720, 0, 65, 1280, 720);
    camera.updateMatrixWorld();
    const [focal, x, y] = inkLens(camera, 1920, 1080);
    const point = new Vector3(1.3, -0.4, -9);
    const ndc = point.clone().project(camera);
    expect(x + (point.x / 9) * focal).toBeCloseTo((ndc.x + 1) * 960, 6);
    expect(y + (point.y / 9) * focal).toBeCloseTo((ndc.y + 1) * 540, 6);
  });

  it('keep the ink behind the window’s glass: its tint and its reflection leave the alpha', () => {
    for (const blending of [GLASS_BLENDING, REFLECTION_BLENDING]) {
      expect(blending.blendSrcAlpha).toBe(ZeroFactor);
      expect(blending.blendDstAlpha).toBe(OneFactor);
      expect(blending.blending).not.toBe(AdditiveBlending);
    }
  });
});

describe('the light a low sun draws along the edges (#303)', () => {
  it('lies on the side the sun is on, as the camera is turned, no farther aside than one', () => {
    const camera = new PerspectiveCamera(40, 1.6, 0.1, 100);
    camera.updateMatrixWorld();
    const sun = new Vector3(0.847, 0.208, -0.489);
    const right = inkSun(camera, sun, new Vector3(0, 0, 1));
    expect(right.x).toBe(1);
    expect(right.y).toBeGreaterThan(0.5);
    // Its strength is left as it was.
    expect(right.z).toBe(1);
    expect(inkSun(camera, new Vector3(-0.847, 0.208, -0.489), new Vector3()).x).toBe(-1);
    // Rolled over, the view has it below.
    camera.rotation.z = Math.PI;
    camera.updateMatrixWorld();
    expect(inkSun(camera, sun, new Vector3()).x).toBe(-1);
    expect(inkSun(camera, sun, new Vector3()).y).toBeLessThan(-0.5);
  });
});
