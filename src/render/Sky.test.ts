import { BackSide, Group, InstancedBufferGeometry, PerspectiveCamera, Vector3, type ShaderMaterial, type Texture } from 'three';
import { describe, expect, it } from 'vitest';
import {
  BAKE_SEED,
  CAMERA_FAR_M,
  CLOUD_LAYER_KINDS,
  RIDGE_LAYERS,
  SKY_CLOUD_COUNT,
  SKY_CLOUD_DISTANCE_MAX_M,
  SKY_CLOUD_DISTANCE_MIN_M,
  SKY_CLOUD_DRIFT_AMPLITUDE_DEG,
  SKY_CLOUD_DRIFT_PERIOD_S,
  SKY_CLOUD_LAYERS,
  SKY_CLOUD_SUN_CLEARANCE_DEG,
  SUN_DISC_RADIUS_DEG,
  SKY_RADIUS_M,
} from '../config';
import { GOLDEN_HOUR } from '../palette';
import { createTextures, getBakedTextures, paintImages } from './bake';
import { cloudLayerPainted, cloudLayerPaints } from './cloudBake';
import { PRESETS, QUALITY_PRESET_NAMES } from './quality';
import { cloudLayout, Sky } from './Sky';
import { createLook } from './toon';

const DEG = Math.PI / 180;

/**
 * The elevation (°) of a camera-facing billboard's lowest edge (`lowest` m above the eye, at
 * `distance` m across the ground) where it is nearest the sun, `offSun`° of azimuth from its
 * centre: at the sun's azimuth when that crosses the billboard (`span`° wide), else at its nearer
 * corner. The flat edge dips towards its ends: `φ` across, it is `distance / cos φ` away.
 */
function edgeElevationNearSun(lowest: number, distance: number, offSun: number, span: number): number {
  const phi = Math.min(offSun, span / 2) * DEG;
  return Math.atan((lowest * Math.cos(phi)) / distance) / DEG;
}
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
        const atSun = edgeElevationNearSun(baseY, c.distance, offSun, span);
        expect(atSun).toBeGreaterThanOrEqual(GOLDEN_HOUR.sunElevationDeg + SKY_CLOUD_SUN_CLEARANCE_DEG - 1e-9);
      }
    }
  });

  it('uses every shape', () => {
    expect(new Set(layout.map((c) => c.shape))).toEqual(new Set([0, 1, 2, 3]));
  });

  it('is the cumulus layer’s, as it was before the layers (#60)', () => {
    expect(cloudLayout(BAKE_SEED, shapes, GOLDEN_HOUR, SKY_CLOUD_LAYERS.cumulus)).toEqual(layout);
    for (const c of layout) expect(c.height).toBeCloseTo(c.width / 2, 9);
  });
});

describe('cloud layers', () => {
  const farthestRidge = Math.max(...RIDGE_LAYERS.map((r) => r.depth));
  for (const kind of CLOUD_LAYER_KINDS) {
    const spec = SKY_CLOUD_LAYERS[kind];
    const layout = cloudLayout(BAKE_SEED, 2, GOLDEN_HOUR, spec);

    it(`lays out the ${kind}: seeded, beyond the ridges, inside the dome, its lowest point above the horizon and clear of the sun`, () => {
      expect(cloudLayout(BAKE_SEED, 2, GOLDEN_HOUR, spec)).toEqual(layout);
      expect(layout).toHaveLength(spec.count);
      expect(spec.distanceM[0]).toBeGreaterThan(farthestRidge + 500);
      for (const c of layout) {
        expect(c.distance).toBeGreaterThanOrEqual(spec.distanceM[0]);
        expect(c.distance).toBeLessThanOrEqual(spec.distanceM[1]);
        expect(c.height).toBeCloseTo(c.width * spec.aspect, 9);
        // Inside the dome, to its farthest corner.
        expect(Math.hypot(c.distance, c.width / 2, c.y + c.height / 2)).toBeLessThan(SKY_RADIUS_M);
        const baseElevation = Math.atan2(c.y - c.height * spec.baseBelow, c.distance) / DEG;
        expect(baseElevation).toBeGreaterThanOrEqual(spec.baseDeg[0] - 1e-9);
        const span = (2 * Math.atan(c.width / 2 / c.distance)) / DEG;
        const offSun = Math.abs((((c.azimuth / DEG - GOLDEN_HOUR.sunAzimuthDeg) % 360) + 540) % 360 - 180);
        if (offSun < span / 2 + SKY_CLOUD_SUN_CLEARANCE_DEG + SKY_CLOUD_DRIFT_AMPLITUDE_DEG) {
          // Wherever the sway brings the sun across it, its corners included.
          const lowest = c.y - c.height * spec.baseBelow;
          expect(edgeElevationNearSun(lowest, c.distance, span / 2, span)).toBeGreaterThanOrEqual(
            GOLDEN_HOUR.sunElevationDeg + SKY_CLOUD_SUN_CLEARANCE_DEG - 1e-9,
          );
        }
      }
    });
  }

  it('stacks the layers: each higher one farther and hazier, the thinner ones softer', () => {
    const [cumulus, alto, cirrus] = CLOUD_LAYER_KINDS.map((kind) => SKY_CLOUD_LAYERS[kind]);
    expect(alto!.distanceM[0]).toBeGreaterThanOrEqual(cumulus!.distanceM[1]);
    expect(cirrus!.distanceM[0]).toBeGreaterThanOrEqual(alto!.distanceM[1]);
    expect(alto!.haze).toBeGreaterThan(cumulus!.haze);
    expect(cirrus!.softness).toBeGreaterThan(alto!.softness);
    expect(alto!.softness).toBeGreaterThan(cumulus!.softness);
    expect(cirrus!.thickness).toBeLessThan(alto!.thickness);
    // Only the cumulus has a flat base.
    expect(cumulus!.flatBase).toBeGreaterThan(0);
    expect(alto!.flatBase + cirrus!.flatBase).toBe(0);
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

  it('has three cloud layers, each one instanced draw of the shared quad, all one program', () => {
    const sky = new Sky(look, textures);
    expect(sky.layers.map((l) => l.kind)).toEqual([...CLOUD_LAYER_KINDS]);
    const programs = new Set(sky.layers.map((l) => `${l.mesh.material.vertexShader}\n${l.mesh.material.fragmentShader}`));
    // The same shaders and defines: one program for every layer, as Low's one cumulus program.
    expect(programs.size).toBe(1);
    expect(new Set(sky.layers.map((l) => JSON.stringify(l.mesh.material.defines ?? {}))).size).toBe(1);
    for (const layer of sky.layers) {
      const { mesh, spec } = layer;
      const m = mesh.material;
      expect(mesh.geometry).toBeInstanceOf(InstancedBufferGeometry);
      expect(mesh.geometry.instanceCount).toBe(spec.count);
      expect(layer.placements).toHaveLength(spec.count);
      // Farthest first, so nearer billboards blend over farther ones within the draw.
      for (let i = 1; i < layer.placements.length; i++) {
        expect(layer.placements[i]!.distance).toBeLessThanOrEqual(layer.placements[i - 1]!.distance);
      }
      expect(mesh.frustumCulled).toBe(false);
      expect(m.transparent).toBe(true);
      expect(m.depthWrite).toBe(false);
      // The look's and the atmosphere's uniforms, shared: a sun move or a sky redraw reaches them.
      expect(m.uniforms.uSunDir).toBe(look.uniforms.uSunDir);
      expect(m.uniforms.uSunColor).toBe(look.uniforms.uSunColor);
      expect(m.uniforms.uCloudShadow).toBe(look.uniforms.uCloudShadow);
      expect(m.uniforms.uSkyViewLut).toBe(look.uniforms.uSkyViewLut);
      expect(m.uniforms.uMaps!.value).toBe(textures.clouds[layer.kind]);
      expect(m.vertexShader).toMatch(/gl_Position\.z = gl_Position\.w \* 0\.9{5,};/);
    }
    // A quad of their own each, so a hidden layer frees its buffers alone.
    expect(new Set(sky.layers.map((l) => l.mesh.geometry.getAttribute('position'))).size).toBe(3);
    // The highest layer is drawn first and the cumulus last, all before the scene's other
    // transparent surfaces.
    const orders = sky.layers.map((l) => l.mesh.renderOrder);
    expect(orders[2]).toBeLessThan(orders[1]!);
    expect(orders[1]).toBeLessThan(orders[0]!);
    expect(orders[0]).toBeLessThan(0);
  });

  it('lights the clouds by the atmosphere: the sky view per corner, the sun through the baked normals', () => {
    const m = new Sky(look, textures).layers[0]!.mesh.material;
    // The sky's light above, the ground's bounce below and the sky in front (aerial perspective),
    // read from the sky-view table once per corner, not per pixel.
    expect(m.vertexShader.match(/skyView\(/g)?.length).toBeGreaterThanOrEqual(4);
    expect(m.fragmentShader).not.toMatch(/skyView\(/);
    // Henyey–Greenstein forward scattering per pixel (it peaks too sharply near the sun to
    // interpolate across a big quad), from the view's direction.
    expect(m.vertexShader).not.toMatch(/\bk \* sqrt\(k\)/);
    expect(m.fragmentShader).toMatch(/float cosSun = dot\(normalize\(vView\), uSunDir\)/);
    expect(m.fragmentShader).toMatch(/phase = \(1\.0 - g \* g\) \/ \(k \* sqrt\(k\)\)/);
    // Faded out round the sun wherever it is: from the clearance in to just beyond its disc.
    const fade = m.fragmentShader.match(/alpha \*= 1\.0 - smoothstep\(([\d.]+), ([\d.]+), cosSun\)/);
    expect(fade, 'the sun fade').toBeTruthy();
    expect(Math.acos(Number(fade![1])) / DEG).toBeCloseTo(SKY_CLOUD_SUN_CLEARANCE_DEG, 4);
    expect(Math.acos(Number(fade![2])) / DEG).toBeGreaterThan(SUN_DISC_RADIUS_DEG);
    expect(Math.acos(Number(fade![2])) / DEG).toBeLessThan(SKY_CLOUD_SUN_CLEARANCE_DEG);
    // Each pixel reads one texture, the layer's shapes; the normal fades towards the outline.
    expect([...m.fragmentShader.matchAll(/\b(?:texture\w*|texelFetch)\((\w+)/g)].map((x) => x[1])).toEqual(['uMaps']);
    expect(m.fragmentShader).toMatch(/smoothstep\(0\.0, 0\.5, t\.a\)/);
    // The palette's cloud colours tint the light.
    for (const tint of ['uCloudLit', 'uCloudMid', 'uCloudShadow', 'uCloudRim']) expect(m.fragmentShader).toContain(tint);
  });

  it('draws the preset’s layers, painting the altocumulus and cirrus only when first shown', () => {
    const own = createTextures(paintImages(BAKE_SEED + 1));
    const paints = cloudLayerPaints();
    const sky = new Sky(look, own, { layers: PRESETS.low.clouds.layers });
    expect(sky.cloudLayers).toBe(1);
    expect(sky.layers.map((l) => l.mesh.visible)).toEqual([true, false, false]);
    expect(sky.billboards()).toHaveLength(SKY_CLOUD_COUNT);
    expect(new Set(sky.billboards().map((b) => b.layer))).toEqual(new Set(['cumulus']));
    // Low never paints the layers it does not draw.
    expect(cloudLayerPainted(own.clouds.altocumulus)).toBe(false);
    expect(cloudLayerPainted(own.clouds.cirrus)).toBe(false);
    expect(cloudLayerPaints()).toBe(paints);

    sky.setLayers(PRESETS.medium.clouds.layers);
    expect(sky.layers.map((l) => l.mesh.visible)).toEqual([true, true, true]);
    expect(cloudLayerPainted(own.clouds.altocumulus)).toBe(true);
    expect(cloudLayerPainted(own.clouds.cirrus)).toBe(true);
    expect(cloudLayerPaints()).toBe(paints + 2);
    const total = CLOUD_LAYER_KINDS.reduce((n, kind) => n + SKY_CLOUD_LAYERS[kind].count, 0);
    expect(sky.billboards()).toHaveLength(total);
    // Back to Low and up again: hidden (freeing their GPU texture and buffers), then shown,
    // painted once.
    const freed: string[] = [];
    for (const layer of sky.layers.slice(1)) {
      layer.mesh.geometry.addEventListener('dispose', () => freed.push(`${layer.kind} geometry`));
      (layer.mesh.material.uniforms.uMaps!.value as Texture).addEventListener('dispose', () => freed.push(`${layer.kind} texture`));
    }
    // One hidden for a frame first (as the debug handle does): it is still freed.
    sky.layers[2]!.mesh.visible = false;
    sky.setLayers(PRESETS.low.clouds.layers);
    expect(sky.layers.map((l) => l.mesh.visible)).toEqual([true, false, false]);
    expect(freed.sort()).toEqual(['altocumulus geometry', 'altocumulus texture', 'cirrus geometry', 'cirrus texture']);
    sky.setLayers(PRESETS.low.clouds.layers);
    expect(freed).toHaveLength(4);
    sky.setLayers(PRESETS.ultra.clouds.layers);
    expect(cloudLayerPaints()).toBe(paints + 2);
    for (const preset of QUALITY_PRESET_NAMES) expect(PRESETS[preset].clouds.layers).toBe(preset === 'low' ? 1 : 3);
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
    const before = sky.billboards()[0]!.centre;
    for (let i = 0; i < 600; i++) sky.update(1 / 60, camera);
    expect(sky.object.position.toArray()).toEqual([12, 3, -40]);
    const after = sky.billboards()[0]!.centre.sub(camera.position);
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
    const start = sky.billboards().map((b) => Math.atan2(b.centre.x, -b.centre.z));
    let widest = 0;
    const steps = Math.round(seconds / dt);
    for (let step = 1; step <= steps; step++) {
      sky.update(dt, camera);
      // Every layer's billboards, without allocating per cloud: the ring's turn applies to each.
      sky.object.updateMatrixWorld(true);
      let i = 0;
      for (const layer of sky.layers) {
        const m = layer.mesh.matrixWorld.elements;
        for (const c of layer.placements) {
          const lx = Math.sin(c.azimuth) * c.distance;
          const lz = -Math.cos(c.azimuth) * c.distance;
          const x = m[0]! * lx + m[4]! * c.y + m[8]! * lz + m[12]! - camera.position.x;
          const y = m[1]! * lx + m[5]! * c.y + m[9]! * lz + m[13]! - camera.position.y;
          const z = m[2]! * lx + m[6]! * c.y + m[10]! * lz + m[14]! - camera.position.z;
          const distance = Math.hypot(x, z);
          const azimuth = Math.atan2(x, -z);
          const sway = Math.abs(((azimuth - (start[i] ?? 0) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
          widest = Math.max(widest, sway);
          const span = (2 * Math.atan(c.width / 2 / distance)) / DEG;
          const offSun = Math.abs((((azimuth / DEG - GOLDEN_HOUR.sunAzimuthDeg) % 360) + 540) % 360 - 180);
          if (offSun < span / 2 + SKY_CLOUD_SUN_CLEARANCE_DEG) {
            const atSun = edgeElevationNearSun(y - c.height * layer.spec.baseBelow, distance, offSun, span);
            if (atSun < GOLDEN_HOUR.sunElevationDeg + SKY_CLOUD_SUN_CLEARANCE_DEG - 1e-6) {
              expect.fail(`${layer.kind} cloud at ${step * dt} s: its lowest edge at the sun's azimuth ${atSun}° under the sun's clearance`);
            }
          }
          i++;
        }
      }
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
