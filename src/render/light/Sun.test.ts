import { Matrix4, Mesh, PerspectiveCamera, Points, Vector3, type WebGLRenderTarget } from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  CAMERA_FAR_M,
  CAMERA_FOV_DEG,
  CAMERA_HEIGHT,
  CAMERA_NEAR_M,
  QUALITY_PRESETS,
  SUN_SHADOW_CASTERS_ABOVE_M,
  SUN_SHADOW_NORMAL_BIAS_TEXELS,
  TRACK_RISE_MAX_M,
  SUN_SHADOW_RECEIVERS_ABOVE_M,
  SUN_SHADOW_RECEIVERS_BELOW_M,
  SUN_SHADOW_SPLIT_M,
  SUN_SHADOW_TURN,
  RIVER_VALLEY_DEPTH_MAX_M,
  TREE_SHAPES,
  TUNNEL_HILL_PEAK_MAX,
  TUNNEL_HILL_VARIATION,
  SUN_SHADOW_LEAST_ELEVATION_DEG,
} from '../../config';
import { GOLDEN_HOUR } from '../../palette';
import { Atmosphere } from '../atmosphere/luts';
import { getBakedTextures } from '../bake';
import { Carriage, createTrainShadowBody, lookAtInterior } from '../Carriage';
import { QUALITY_PRESET_NAMES } from '../quality';
import { createLook } from '../toon';
import { createReceiverPoints, fitCascade, lightBasis, receiverPoints, SHADOW_ONLY_LAYER, shadowTexel, Sun, type ShadowRenderer } from './Sun';

const textures = getBakedTextures();
const DEG = Math.PI / 180;

/** A renderer stand-in that records the shadow-map settings and the targets it allocated (and frees them on dispose). */
function mockRenderer() {
  const live = new Set<WebGLRenderTarget>();
  const renderer = {
    shadowMap: { enabled: false, type: -1 },
    initRenderTarget: (target: WebGLRenderTarget) => {
      if (live.has(target)) return;
      live.add(target);
      const free = (): void => {
        target.removeEventListener('dispose', free);
        live.delete(target);
      };
      target.addEventListener('dispose', free);
    },
  };
  return { renderer: renderer as unknown as ShadowRenderer & typeof renderer, live };
}

/** The engine's camera in the carriage at the default 16:9 view (or the interior close-up). */
function viewCamera(interior = false): PerspectiveCamera {
  const camera = new PerspectiveCamera(CAMERA_FOV_DEG, 16 / 9, CAMERA_NEAR_M, CAMERA_FAR_M);
  const carriage = new Carriage(createLook(GOLDEN_HOUR), textures, camera);
  if (interior) lookAtInterior(camera);
  camera.aspect = 16 / 9;
  camera.updateProjectionMatrix();
  carriage.object.updateMatrixWorld(true);
  return camera;
}

/** A sun fitted to the view at a preset. */
function setup(preset: keyof typeof QUALITY_PRESETS = 'high', interior = false) {
  const look = createLook(GOLDEN_HOUR);
  const sun = new Sun(look);
  const { renderer, live } = mockRenderer();
  sun.setQuality(QUALITY_PRESETS[preset].shadows, renderer);
  const camera = viewCamera(interior);
  sun.fit(camera);
  return { look, sun, renderer, live, camera };
}

/** Bring a cascade's shadow matrix up to date, as the renderer does before its shadow pass. */
function shadowMatrix(sun: Sun, i: number): Matrix4 {
  const light = sun.lights[i]!;
  sun.object.updateMatrixWorld(true);
  light.shadow.updateMatrices(light);
  return light.shadow.matrix;
}

/** Whether a world point falls inside a cascade's box (its shadow-map coordinates in [0, 1]³). */
function inBox(matrix: Matrix4, p: Vector3): boolean {
  const c = p.clone().applyMatrix4(matrix);
  const eps = 1e-9;
  return [c.x, c.y, c.z].every((v) => v >= -eps && v <= 1 + eps);
}

/** A deterministic sequence in [0, 1). */
function sequence(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** A point of the view at view depth `depth`, at fractions (x, y) of the frustum across, in world space. */
function viewPoint(camera: PerspectiveCamera, x: number, y: number, depth: number): Vector3 {
  const p = new Vector3(x * 2 - 1, y * 2 - 1, -1).applyMatrix4(camera.projectionMatrixInverse);
  return p.multiplyScalar(depth / -p.z).applyMatrix4(camera.matrixWorld);
}

describe('the sun’s light basis', () => {
  it('is orthonormal and right-handed, with the line (x) seen from the sun along u alone', () => {
    for (const [az, el] of [
      [60, 12],
      [22, 9],
      [120, 40],
      [-30, 70],
    ] as const) {
      const sun = new Vector3(Math.sin(az * DEG) * Math.cos(el * DEG), Math.sin(el * DEG), -Math.cos(az * DEG) * Math.cos(el * DEG));
      const b = lightBasis(sun, { u: new Vector3(), v: new Vector3(), s: new Vector3() });
      for (const axis of [b.u, b.v, b.s]) expect(axis.length()).toBeCloseTo(1, 12);
      expect(b.u.dot(b.v)).toBeCloseTo(0, 12);
      expect(b.u.dot(b.s)).toBeCloseTo(0, 12);
      expect(new Vector3().crossVectors(b.u, b.v).distanceTo(b.s)).toBeCloseTo(0, 12);
      // Moving along the line moves a point along u (and towards or away from the sun), never along v.
      expect(b.v.x).toBeCloseTo(0, 12);
      expect(b.u.x).toBeGreaterThan(0);
    }
  });
});

describe('cascade fit', () => {
  const datum = -CAMERA_HEIGHT;
  const yMin = datum - SUN_SHADOW_RECEIVERS_BELOW_M;
  const yMax = datum + SUN_SHADOW_RECEIVERS_ABOVE_M;

  it('covers the view out to each preset’s reach in its cascades: two on High and Ultra split at 25 m, one on Medium, none on Low', () => {
    for (const preset of QUALITY_PRESET_NAMES) {
      const { sun } = setup(preset);
      const settings = QUALITY_PRESETS[preset].shadows;
      expect(sun.cascades.length, preset).toBe(settings.cascades);
      if (settings.cascades === 0) continue;
      expect(sun.cascades[0]!.near).toBe(CAMERA_NEAR_M);
      expect(sun.cascades.at(-1)!.far).toBeGreaterThanOrEqual(settings.distanceM);
      if (settings.cascades === 2) {
        expect(sun.cascades[0]!.far).toBeGreaterThanOrEqual(SUN_SHADOW_SPLIT_M);
        expect(sun.cascades[1]!.near).toBeLessThanOrEqual(SUN_SHADOW_SPLIT_M);
      }
    }
  });

  it('contains the view frustum’s slice and every caster towards the sun that can shadow it', () => {
    for (const [preset, interior] of [
      ['high', false],
      ['medium', false],
      ['high', true],
    ] as const) {
      const { sun, camera } = setup(preset, interior);
      const random = sequence(7);
      sun.cascades.forEach((cascade, i) => {
        const matrix = shadowMatrix(sun, i);
        const s = new Vector3().copy(sun.lights[i]!.position).sub(sun.lights[i]!.target.position).normalize();
        let tested = 0;
        for (let n = 0; n < 12000; n++) {
          const depth = cascade.near + random() * (cascade.far - cascade.near);
          const p = viewPoint(camera, random(), random(), depth);
          if (p.y < yMin || p.y > yMax) continue;
          tested++;
          expect(inBox(matrix, p), `${preset} cascade ${i}: receiver ${p.toArray()}`).toBe(true);
          // The caster extrusion: the sun's ray from the receiver up to the tallest caster.
          const top = p.clone().addScaledVector(s, (datum + SUN_SHADOW_CASTERS_ABOVE_M - p.y) / s.y);
          expect(inBox(matrix, top), `${preset} cascade ${i}: caster over ${p.toArray()}`).toBe(true);
        }
        expect(tested, `${preset} cascade ${i}`).toBeGreaterThan(500);
      });
    }
  });

  it('keeps to the view it was fitted to as the sun moves on: a swaying carriage doesn’t shift the texels', () => {
    const { sun, camera } = setup('high');
    const fitted = sun.cascades;
    camera.parent!.rotation.x = 0.02;
    camera.parent!.updateMatrixWorld(true);
    sun.setDirection(GOLDEN_HOUR.sunAzimuthDeg + 40, 30);
    expect(sun.cascades).not.toEqual(fitted);
    sun.setDirection(GOLDEN_HOUR.sunAzimuthDeg, GOLDEN_HOUR.sunElevationDeg);
    expect(sun.cascades).toEqual(fitted);
    sun.fit(camera);
    expect(sun.cascades).not.toEqual(fitted);
  });

  it('includes an 8 m pole outside the view whose 38 m shadow falls into it, and leaves out what lies beyond the reach', () => {
    const POLE_M = 8;
    const { sun, camera } = setup('medium');
    const matrix = shadowMatrix(sun, 0);
    const s = sun.lights[0]!.position.clone().sub(sun.lights[0]!.target.position).normalize();
    // The ground at the right edge of the view, 10 m out: a pole stands up-sun of it, its top
    // where the sun's ray from that ground point reaches the pole's height.
    const ground = viewPoint(camera, 0.98, 0.5, 10);
    ground.y = datum;
    const top = ground.clone().addScaledVector(s, POLE_M / s.y);
    const horizontal = Math.hypot(top.x - ground.x, top.z - ground.z);
    expect(horizontal).toBeGreaterThan(36);
    expect(horizontal).toBeLessThan(40);
    // The pole stands outside the view (beyond its right edge), yet inside the cascade's box.
    const onScreen = top.clone().project(camera);
    expect(Math.abs(onScreen.x) > 1 || Math.abs(onScreen.y) > 1).toBe(true);
    expect(inBox(matrix, top)).toBe(true);
    expect(inBox(matrix, new Vector3(top.x, datum, top.z))).toBe(true);
    // The ground well beyond Medium's 60 m is not in its one cascade.
    expect(inBox(matrix, viewPoint(camera, 0.5, 0.3, 200))).toBe(false);
  });

  it('builds the receivers’ slice from the frustum cut to the receivers’ heights', () => {
    const camera = viewCamera();
    const receivers = receiverPoints(camera, 25, 150, yMin, yMax, createReceiverPoints());
    const points = receivers.points.slice(0, receivers.count);
    expect(points.length).toBeGreaterThanOrEqual(8);
    for (const p of points) {
      expect(p.y).toBeGreaterThanOrEqual(yMin - 1e-9);
      expect(p.y).toBeLessThanOrEqual(yMax + 1e-9);
      const depth = -p.clone().applyMatrix4(camera.matrixWorldInverse).z;
      expect(depth).toBeGreaterThan(25 - 1e-6);
      expect(depth).toBeLessThan(150 + 1e-6);
    }
    const basis = lightBasis(new Vector3(0, 1, 0), { u: new Vector3(), v: new Vector3(), s: new Vector3() });
    const box = fitCascade({ points: [new Vector3(1, 0, 2)], count: 1 }, basis, 10, 0.5);
    expect(box.maxS - box.minS).toBeCloseTo(10 + 1, 12);
  });

  it('holds every receiver and caster the line has: tall enough for the hills, deep enough for the valleys', () => {
    expect(SUN_SHADOW_CASTERS_ABOVE_M).toBeGreaterThanOrEqual(TUNNEL_HILL_PEAK_MAX * (1 + TUNNEL_HILL_VARIATION));
    expect(SUN_SHADOW_RECEIVERS_ABOVE_M).toBeGreaterThanOrEqual(Math.max(...Object.values(TREE_SHAPES).map((t) => t.maxHeight)));
    expect(SUN_SHADOW_RECEIVERS_BELOW_M).toBeGreaterThanOrEqual(RIVER_VALLEY_DEPTH_MAX_M);
  });

  it('biases each cascade by its own texels: the normal offset is SUN_SHADOW_NORMAL_BIAS_TEXELS of them', () => {
    const { sun } = setup('high');
    const [near, middle] = sun.cascades;
    expect(near!.texel.u).toBeLessThan(middle!.texel.u);
    sun.cascades.forEach((c, i) => {
      const light = sun.lights[i]!;
      expect(light.shadow.normalBias).toBeCloseTo(SUN_SHADOW_NORMAL_BIAS_TEXELS * Math.max(c.texel.u, c.texel.v), 12);
      expect(light.shadow.bias).toBeLessThan(0);
      expect(light.shadow.radius).toBe(0);
    });
    // Ultra's soft PCF: a Vogel disk a few texels wide.
    const ultra = setup('ultra').sun;
    for (const light of ultra.lights) expect(light.shadow.radius).toBeGreaterThan(0);
  });
});

describe('texel locking', () => {
  /** A point's texel coordinate (u, v) in a cascade at a distance, for a world point fixed on the line. */
  function texelAt(sun: Sun, i: number, worldX: number, distance: number, y: number, z: number): Vector3 {
    sun.update(distance);
    shadowMatrix(sun, i);
    return shadowTexel(sun.lights[i]!, new Vector3(worldX - distance, y, z), new Vector3());
  }
  const frac = (x: number): number => x - Math.floor(x);
  /** The difference of two fractions on the circle (0.999 and 0.001 are 0.002 apart). */
  const circular = (a: number, b: number): number => Math.abs(((a - b + 0.5) % 1 + 1) % 1 - 0.5);

  it('keeps a world point’s place in the texel grid within 1e-3 texel as the distance advances, in every cascade', () => {
    const { sun } = setup('high');
    const random = sequence(55);
    sun.cascades.forEach((cascade, i) => {
      for (const [worldX, y, z] of [
        [12_345.678, -CAMERA_HEIGHT, -12],
        [980.25, -CAMERA_HEIGHT + 6, -40],
      ] as const) {
        const start = 10_000 + worldX - 20;
        const first = texelAt(sun, i, worldX + start, start, y, z);
        let distance = start;
        let wraps = 0;
        let previous = first.x;
        for (let step = 0; step < 400; step++) {
          distance += random() * cascade.period * 3;
          const t = texelAt(sun, i, worldX + start, distance, y, z);
          expect(circular(frac(t.x), frac(first.x)), `cascade ${i} at ${distance}`).toBeLessThan(1e-3);
          expect(Math.abs(t.y - first.y), `cascade ${i} at ${distance}`).toBeLessThan(1e-3);
          if (Math.abs(t.x - previous) > 0.5) wraps++;
          previous = t.x;
        }
        // Not vacuous: the camera jumped back a whole texel many times.
        expect(wraps).toBeGreaterThan(100);
      }
    });
  });

  it('goes down with the land as the line rises (#256): a point of it keeps its place in the grid, in every cascade', () => {
    const { sun } = setup('high');
    sun.cascades.forEach((_, i) => {
      const at = (raised: number): Vector3 => {
        sun.raised = raised;
        return texelAt(sun, i, 5_010, 5_000 + raised * 40, -CAMERA_HEIGHT - raised, -20).clone();
      };
      const low = at(0);
      for (let raised = 0.05; raised <= TRACK_RISE_MAX_M; raised += 0.05) {
        const t = at(raised);
        expect(circular(frac(t.x), frac(low.x)), `cascade ${i} at ${raised}`).toBeLessThan(1e-3);
        expect(Math.abs(t.y - low.y), `cascade ${i} at ${raised}`).toBeLessThan(1e-3);
      }
    });
  });

  it('lays the grid by the one before as the sun takes a small step: the ground before the window stays in place, all else moves by less than the sun’s turn', () => {
    for (const preset of ['medium', 'high'] as const) {
      const { sun } = setup(preset);
      const cascades = sun.cascades.length;
      for (const [azimuth, elevation, dAzimuth, dElevation] of [
        [66, 14, 0.02, 0],
        [106, 24.5, 0.03, 0],
        [146, 33, -0.02, 0.0125],
      ] as const) {
        for (const distance of [2399.2, 1_013_413.49]) {
          sun.setDirection(azimuth, elevation);
          sun.update(distance);
          for (let i = 0; i < cascades; i++) {
            const pivot = SUN_SHADOW_TURN.aboutM[cascades === 1 ? 1 : i * 2]!;
            const at = (z: number): Vector3 => texelAt(sun, i, distance, distance, -CAMERA_HEIGHT, -z);
            const before = [at(pivot), at(pivot + 10)];
            sun.setDirection(azimuth + dAzimuth, elevation + dElevation);
            const after = [at(pivot), at(pivot + 10)];
            expect(circular(frac(after[0]!.x), frac(before[0]!.x))).toBeLessThan(1e-6);
            expect(circular(frac(after[0]!.y), frac(before[0]!.y))).toBeLessThan(1e-6);
            // Ten metres on, in texels: what the turn is there, and a little for the box's change of size.
            const { texel } = sun.cascades[i]!;
            const turn = (10 * Math.hypot(dAzimuth, dElevation) * Math.PI) / 180;
            expect(circular(frac(after[1]!.x), frac(before[1]!.x))).toBeLessThan((1.5 * turn) / texel.u + 0.1);
            expect(circular(frac(after[1]!.y), frac(before[1]!.y))).toBeLessThan((1.5 * turn) / texel.v + 0.1);
            sun.setDirection(azimuth + 5, elevation);
            sun.setDirection(azimuth, elevation);
          }
        }
      }
    }
  });

  it('is fitted afresh by a larger move: the same grid whatever way the sun came', () => {
    const { sun } = setup('high');
    sun.setDirection(100, 24);
    sun.update(1234.5);
    const direct = shadowMatrix(sun, 1).clone();
    for (let i = 0; i < 40; i++) sun.setDirection(100 + i * 0.1, 24);
    sun.setDirection(100, 24);
    expect(shadowMatrix(sun, 1).equals(direct)).toBe(true);
  });

  it('stays to the last bit where the sun stands: a sky that closes and opens again moves no shadow', () => {
    for (const preset of ['medium', 'high'] as const) {
      const { sun } = setup(preset);
      sun.setDirection(152, 37);
      sun.update(500);
      const before = sun.cascades.map((_, i) => shadowMatrix(sun, i).clone());
      sun.setDirection(152, 37);
      sun.update(500);
      before.forEach((matrix, i) => expect(shadowMatrix(sun, i).equals(matrix), `${preset} ${i}`).toBe(true));
    }
  });

  it('is what holds the grid: without it, a point crawls across its texel', () => {
    const { sun } = setup('high');
    sun.update(0);
    shadowMatrix(sun, 0);
    const first = shadowTexel(sun.lights[0]!, new Vector3(5, -CAMERA_HEIGHT, -10), new Vector3());
    const moved = shadowTexel(sun.lights[0]!, new Vector3(5 - sun.cascades[0]!.period * 0.37, -CAMERA_HEIGHT, -10), new Vector3());
    expect(circular(frac(moved.x), frac(first.x))).toBeGreaterThan(0.3);
  });

  it('allocates nothing per frame: update writes the same objects and refits nothing', () => {
    const { sun } = setup('high');
    const light = sun.lights[0]!;
    const position = light.position;
    const target = light.target.position;
    const projection = light.shadow.camera.projectionMatrix.clone();
    const cascades = sun.cascades;
    const spies = [
      vi.spyOn(Vector3.prototype, 'clone'),
      vi.spyOn(Matrix4.prototype, 'clone'),
      vi.spyOn(Array.prototype, 'map'),
      vi.spyOn(Array.prototype, 'slice'),
      vi.spyOn(Array.prototype, 'filter'),
    ];
    for (let i = 0; i < 1000; i++) sun.update(i * 0.37);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
    expect(light.position).toBe(position);
    expect(light.target.position).toBe(target);
    expect(light.shadow.camera.projectionMatrix.equals(projection)).toBe(true);
    expect(sun.cascades).toEqual(cascades);
  });
});

describe('the sun', () => {
  it('follows the Atmosphere, the sun’s one owner: a move there turns the shadows with the light, and the Sun never writes uSunDir', () => {
    const { look, sun } = setup('high');
    const atmosphere = new Atmosphere(look);
    sun.follow(atmosphere);
    expect([sun.azimuthDeg, sun.elevationDeg]).toEqual([GOLDEN_HOUR.sunAzimuthDeg, GOLDEN_HOUR.sunElevationDeg]);
    const dir = (): Vector3 => sun.lights[0]!.position.clone().sub(sun.lights[0]!.target.position).normalize();
    expect(dir().distanceTo(look.uniforms.uSunDir.value)).toBeLessThan(1e-12);
    const before = sun.cascades[1]!.box;
    atmosphere.setSun(60, 40);
    expect([sun.azimuthDeg, sun.elevationDeg]).toEqual([60, 40]);
    expect(look.uniforms.uSunDir.value.y).toBeCloseTo(Math.sin(40 * DEG), 12);
    expect(dir().distanceTo(look.uniforms.uSunDir.value)).toBeLessThan(1e-12);
    // A higher sun's casters reach less far towards it: a shallower box.
    expect(sun.cascades[1]!.box.maxS - sun.cascades[1]!.box.minS).toBeLessThan(before.maxS - before.minS);
    // Under the horizon it still casts from over it, or it would light the feet of things from below.
    atmosphere.setSun(42, -2);
    expect([sun.azimuthDeg, sun.elevationDeg]).toEqual([42, SUN_SHADOW_LEAST_ELEVATION_DEG]);
    expect(look.uniforms.uSunDir.value.y).toBeLessThan(0);
    // The Sun fits its cascades to a direction; it never moves the look's.
    const owned = look.uniforms.uSunDir.value.clone();
    sun.setDirection(100, 20);
    expect(look.uniforms.uSunDir.value.equals(owned)).toBe(true);
    // Disposed, it stops following.
    sun.dispose();
    atmosphere.setSun(30, 15);
    expect([sun.azimuthDeg, sun.elevationDeg]).toEqual([100, 20]);
  });

  it('allocates each cascade’s map at the preset’s size at the switch, and frees them on Low', () => {
    const look = createLook(GOLDEN_HOUR);
    const sun = new Sun(look);
    const { renderer, live } = mockRenderer();
    sun.fit(viewCamera());
    for (const preset of [...QUALITY_PRESET_NAMES, 'medium', 'ultra', 'high', 'low'] as const) {
      const settings = QUALITY_PRESETS[preset].shadows;
      sun.setQuality(settings, renderer);
      expect(live.size, preset).toBe(settings.cascades);
      expect(renderer.shadowMap.enabled, preset).toBe(settings.cascades > 0);
      sun.lights.forEach((light, i) => {
        const on = i < settings.cascades;
        expect([light.visible, light.castShadow], `${preset} ${i}`).toEqual([on, on]);
        expect(light.shadow.map?.width ?? 0, `${preset} ${i}`).toBe(on ? settings.mapSize : 0);
        if (on) expect(live.has(light.shadow.map as WebGLRenderTarget)).toBe(true);
      });
      expect(look.uniforms.uSunCascadeSplit.value, preset).toBe(settings.cascades > 1 ? SUN_SHADOW_SPLIT_M : 1e30);
      expect(look.uniforms.uSunShadowFar.value, preset).toBe(settings.cascades > 0 ? settings.distanceM : 0);
      // The fade ends inside the last cascade, which holds the view out to the reach and beyond.
      if (settings.cascades > 0) expect(sun.cascades[settings.cascades - 1]!.far, preset).toBeGreaterThan(settings.distanceM);
    }
    expect(live.size).toBe(0);
  });

  it('lets the shadow cameras, and only them, see the shadow-only layer; the train body casts only when its shadow can be seen', () => {
    const { sun, camera } = setup('high');
    for (const light of sun.lights) {
      expect(light.shadow.camera.layers.isEnabled(SHADOW_ONLY_LAYER)).toBe(true);
      expect(light.shadow.camera.layers.isEnabled(0)).toBe(true);
    }
    expect(camera.layers.isEnabled(SHADOW_ONLY_LAYER)).toBe(false);
    const body = createTrainShadowBody();
    expect(body).toBeInstanceOf(Mesh);
    expect(body.layers.isEnabled(0)).toBe(false);
    expect(body.castShadow).toBe(true);
    sun.addTrainBody(body);
    // The golden-hour sun stands on the window's side: the train's shadow falls behind the eye,
    // so the body is out of the scene graph (WebGLRenderer.compile compiles hidden meshes too).
    expect(body.parent).toBeNull();
    // Its buffers are kept on the GPU all the same, so that it can come in while riding.
    const keeper = sun.object.children.find((o): o is Points => o instanceof Points)!;
    expect(keeper.geometry).toBe(body.geometry);
    expect([keeper.material, keeper.frustumCulled]).toEqual([[], false]);
    sun.setDirection(150, 20);
    expect(body.parent).toBe(sun.object);
    // Low: no cascades, so no body, wherever the sun stands.
    let freed = 0;
    body.geometry.addEventListener('dispose', () => freed++);
    sun.setQuality(QUALITY_PRESETS.low.shadows, mockRenderer().renderer);
    expect([body.parent, keeper.parent, freed]).toEqual([null, null, 1]);
    sun.setQuality(QUALITY_PRESETS.medium.shadows, mockRenderer().renderer);
    expect(body.parent).toBe(sun.object);
    sun.setDirection(60, 12);
    expect(body.parent).toBeNull();
  });
});
