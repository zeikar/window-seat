import { BackSide, Group, PerspectiveCamera, Vector3, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import {
  BAKE_SEED,
  CAMERA_FAR_M,
  RIDGE_LAYERS,
  SKY_CLOUD_COUNT,
  SKY_CLOUD_DISTANCE_MAX_M,
  SKY_CLOUD_DISTANCE_MIN_M,
  SKY_CLOUD_DRIFT_AMPLITUDE_DEG,
  SKY_CLOUD_DRIFT_PERIOD_S,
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
    // Beyond the farthest ridge layer, so no cloud stands in front of a ridge.
    const farthestRidge = Math.max(...RIDGE_LAYERS.map((r) => r.depth));
    expect(SKY_CLOUD_DISTANCE_MIN_M).toBeGreaterThan(farthestRidge + 500);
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

  it('is a dome inside the far plane, drawn after the opaque scene and behind everything', () => {
    const sky = new Sky(look, textures);
    // With margin: the dome's facets stay inside, wherever the camera points.
    expect(SKY_RADIUS_M * 1.2).toBeLessThan(CAMERA_FAR_M);
    const material = sky.dome.material as ShaderMaterial;
    expect(material.side).toBe(BackSide);
    expect(material.depthWrite).toBe(false);
    // After the opaque scene, so the depth test rejects it under the interior; its depth is
    // pinned to the far plane, so it never covers anything drawn before it.
    expect(sky.dome.renderOrder).toBeGreaterThan(0);
    expect(material.vertexShader).toMatch(/gl_Position\.z = gl_Position\.w \* 0\.999999;/);
    // Its dither is computed, not fetched: the dome samples one texture, the sky view.
    expect(material.uniforms).not.toHaveProperty('uDither');
    expect([...material.fragmentShader.matchAll(/\b(?:texture\w*|texelFetch)\((\w+)/g)].map((m) => m[1])).toEqual(['uSkyViewLut']);
  });

  it('dithers its own output only when drawn straight to the canvas (the HDR path dithers in the final pass)', () => {
    const sky = new Sky(look, textures);
    const material = sky.dome.material as ShaderMaterial;
    expect(sky.outputDither).toBe(true);
    expect(material.fragmentShader).toMatch(/#ifdef OUTPUT_DITHER[\s\S]*gl_FragCoord[\s\S]*#endif/);
    const version = material.version;
    sky.setOutputDither(false);
    expect(sky.outputDither).toBe(false);
    expect(material.defines).not.toHaveProperty('OUTPUT_DITHER');
    expect(material.version).toBeGreaterThan(version);
    // Setting it again changes nothing (no recompile).
    const settled = material.version;
    sky.setOutputDither(false);
    expect(material.version).toBe(settled);
    sky.setOutputDither(true);
    expect(sky.outputDither).toBe(true);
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

  it('pins the clouds behind every ridge in depth, at any heading', () => {
    const sky = new Sky(look, textures);
    for (const cloud of sky.clouds) {
      expect((cloud.material as ShaderMaterial).vertexShader).toMatch(/gl_Position\.z = gl_Position\.w \* 0\.9{5,};/);
    }
  });

  it('follows the camera to its world position when it rides inside a moving rig', () => {
    const sky = new Sky(look, textures);
    const rig = new Group();
    rig.position.set(0, 2.3, 0);
    rig.rotation.x = 0.01;
    const camera = new PerspectiveCamera();
    camera.position.set(0, 1.3, 0);
    rig.add(camera);
    sky.update(1 / 60, camera);
    rig.updateMatrixWorld(true);
    const world = camera.getWorldPosition(new Vector3());
    expect(sky.object.position.distanceTo(world)).toBeLessThan(1e-12);
    expect(sky.object.position.y).toBeGreaterThan(3.5);
  });

  it('follows the camera and sways the clouds very slowly', () => {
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
    // Ten seconds of sway: a small, nonzero turn about the camera.
    const turned = Math.abs(Math.atan2(after.x, -after.z) - Math.atan2(before.x, -before.z));
    const expected = SKY_CLOUD_DRIFT_AMPLITUDE_DEG * DEG * Math.sin((10 / SKY_CLOUD_DRIFT_PERIOD_S) * Math.PI * 2);
    expect(turned).toBeCloseTo(expected, 6);
    expect(turned).toBeGreaterThan(0);
    expect(turned).toBeLessThan(0.1 * DEG * 10);
  });

  /**
   * Step the sky for `seconds` in `dt` steps, and at every step check that no cloud covers the
   * sun: every cloud whose angular extent reaches within the clearance of the sun's azimuth
   * keeps its flat base at least the clearance above the sun. Returns the widest sway seen.
   */
  function expectSunNeverCovered(seconds: number, dt: number): number {
    const sky = new Sky(look, textures);
    const camera = new PerspectiveCamera();
    camera.position.set(-300, 4, 25);
    const world = new Vector3();
    const start = sky.clouds.map((cloud) => {
      sky.object.updateMatrixWorld(true);
      cloud.getWorldPosition(world).sub(sky.object.position);
      return Math.atan2(world.x, -world.z);
    });
    let widest = 0;
    const steps = Math.round(seconds / dt);
    for (let step = 1; step <= steps; step++) {
      sky.update(dt, camera);
      sky.object.updateMatrixWorld(true);
      sky.clouds.forEach((cloud, i) => {
        cloud.getWorldPosition(world).sub(camera.position);
        const distance = Math.hypot(world.x, world.z);
        const azimuth = Math.atan2(world.x, -world.z);
        const sway = Math.abs(((azimuth - (start[i] ?? 0) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
        widest = Math.max(widest, sway);
        const span = (2 * Math.atan(cloud.scale.x / 2 / distance)) / DEG;
        const offSun = Math.abs((((azimuth / DEG - GOLDEN_HOUR.sunAzimuthDeg) % 360) + 540) % 360 - 180);
        if (offSun < span / 2 + SKY_CLOUD_SUN_CLEARANCE_DEG) {
          const baseElevation = Math.atan2(world.y - cloud.scale.y * 0.3, distance) / DEG;
          expect(baseElevation, `cloud ${i} at ${step * dt} s`).toBeGreaterThanOrEqual(
            GOLDEN_HOUR.sunElevationDeg + SKY_CLOUD_SUN_CLEARANCE_DEG - 1e-6,
          );
        }
      });
    }
    return widest;
  }

  it('never lets a cloud cover the sun in half an hour of frames', () => {
    const widest = expectSunNeverCovered(30 * 60, 1 / 60);
    // The sway reached its full, bounded amplitude.
    expect(widest).toBeCloseTo(SKY_CLOUD_DRIFT_AMPLITUDE_DEG * DEG, 3);
    expect(widest).toBeLessThanOrEqual(SKY_CLOUD_DRIFT_AMPLITUDE_DEG * DEG + 1e-9);
  });

  it('never lets a cloud cover the sun in a three-hour ride', () => {
    const widest = expectSunNeverCovered(3 * 60 * 60, 0.25);
    expect(widest).toBeLessThanOrEqual(SKY_CLOUD_DRIFT_AMPLITUDE_DEG * DEG + 1e-9);
  });
});
