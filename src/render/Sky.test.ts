import { BackSide, PerspectiveCamera, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import {
  BAKE_SEED,
  CAMERA_FAR_M,
  SKY_CLOUD_COUNT,
  SKY_CLOUD_DISTANCE_MAX_M,
  SKY_CLOUD_DISTANCE_MIN_M,
  SKY_CLOUD_DRIFT_RAD_S,
  SKY_CLOUD_SUN_CLEARANCE_DEG,
  SKY_RADIUS_M,
} from '../config';
import { GOLDEN_HOUR } from '../palette';
import { getBakedTextures } from './bake';
import { cloudLayout, Sky } from './Sky';
import { createLook } from './toon';

const DEG = Math.PI / 180;
const shapes = 4;

describe('cloud layout', () => {
  const layout = cloudLayout(BAKE_SEED, shapes, GOLDEN_HOUR);

  it('is seeded', () => {
    expect(cloudLayout(BAKE_SEED, shapes, GOLDEN_HOUR)).toEqual(layout);
    expect(cloudLayout(BAKE_SEED + 1, shapes, GOLDEN_HOUR)).not.toEqual(layout);
  });

  it('rings the camera far away, so any heading sees clouds', () => {
    expect(layout).toHaveLength(SKY_CLOUD_COUNT);
    for (const c of layout) {
      expect(c.distance).toBeGreaterThanOrEqual(SKY_CLOUD_DISTANCE_MIN_M);
      expect(c.distance).toBeLessThanOrEqual(SKY_CLOUD_DISTANCE_MAX_M);
      // Inside the dome.
      expect(Math.hypot(c.distance, c.y + c.width / 4)).toBeLessThan(SKY_RADIUS_M);
    }
    // No gap around the ring wider than a 60-degree view.
    const azimuths = layout.map((c) => ((c.azimuth % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).sort((a, b) => a - b);
    const gaps = azimuths.map((a, i) => (azimuths[(i + 1) % azimuths.length] ?? 0) - a + (i === azimuths.length - 1 ? 2 * Math.PI : 0));
    expect(Math.max(...gaps)).toBeLessThan(60 * DEG);
  });

  it('keeps every flat base above the horizon, and clear of the sun', () => {
    for (const c of layout) {
      const baseY = c.y - (c.width / 2) * 0.3;
      const baseElevation = Math.atan2(baseY, c.distance) / DEG;
      expect(baseElevation).toBeGreaterThan(1);
      const span = (2 * Math.atan(c.width / 2 / c.distance)) / DEG;
      const offSun = Math.abs((((c.azimuth / DEG - GOLDEN_HOUR.sunAzimuthDeg) % 360) + 540) % 360 - 180);
      if (offSun < span / 2 + SKY_CLOUD_SUN_CLEARANCE_DEG) {
        expect(baseElevation).toBeGreaterThanOrEqual(GOLDEN_HOUR.sunElevationDeg + SKY_CLOUD_SUN_CLEARANCE_DEG - 1e-9);
      }
    }
  });

  it('uses every shape', () => {
    expect(new Set(layout.map((c) => c.shape))).toEqual(new Set([0, 1, 2, 3]));
  });
});

describe('Sky', () => {
  const look = createLook(GOLDEN_HOUR);
  const textures = getBakedTextures();

  it('is a dome inside the far plane, drawn first and behind everything', () => {
    const sky = new Sky(look, textures);
    expect(SKY_RADIUS_M).toBeLessThan(CAMERA_FAR_M);
    const material = sky.dome.material as ShaderMaterial;
    expect(material.side).toBe(BackSide);
    expect(material.depthWrite).toBe(false);
    expect(sky.dome.renderOrder).toBeLessThan(0);
    expect(material.uniforms.uDither!.value).toBe(textures.dither);
  });

  it('has the cloud billboards, sharing the look uniforms and baked shapes', () => {
    const sky = new Sky(look, textures);
    expect(sky.clouds).toHaveLength(SKY_CLOUD_COUNT);
    const materials = new Set(sky.clouds.map((c) => c.material as ShaderMaterial));
    // At most a material per shape and mirroring: clouds share them.
    expect(materials.size).toBeLessThanOrEqual(textures.clouds.length * 2);
    for (const m of materials) {
      expect(m.transparent).toBe(true);
      expect(m.depthWrite).toBe(false);
      expect(m.uniforms.uSunDir).toBe(look.uniforms.uSunDir);
      expect(m.uniforms.uCloudShadow).toBe(look.uniforms.uCloudShadow);
      expect(textures.clouds).toContain(m.uniforms.uMap!.value);
    }
    // One quad for all of them.
    expect(new Set(sky.clouds.map((c) => c.geometry)).size).toBe(1);
  });

  it('follows the camera and drifts the clouds very slowly', () => {
    const sky = new Sky(look, textures);
    const camera = new PerspectiveCamera();
    camera.position.set(12, 3, -40);
    const cloud = sky.clouds[0]!;
    sky.object.updateMatrixWorld(true);
    const before = cloud.getWorldPosition(cloud.position.clone());
    for (let i = 0; i < 600; i++) sky.update(1 / 60, camera);
    expect(sky.object.position.toArray()).toEqual([12, 3, -40]);
    sky.object.updateMatrixWorld(true);
    const after = cloud.getWorldPosition(cloud.position.clone()).sub(camera.position);
    // Ten seconds of drift: a small, nonzero turn about the camera.
    const turned = Math.abs(Math.atan2(after.x, -after.z) - Math.atan2(before.x, -before.z));
    expect(turned).toBeCloseTo(SKY_CLOUD_DRIFT_RAD_S * 10, 6);
    expect(turned).toBeLessThan(0.1 * DEG * 10);
  });
});
