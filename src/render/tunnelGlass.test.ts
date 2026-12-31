import { Color, Group, Mesh, PerspectiveCamera, Vector3, type InstancedMesh, type Object3D, type ShaderMaterial, type WebGLRenderTarget } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_FOV_DEG, CAMERA_NEAR_M, CARRIAGE_WALL_LATERAL, TUNNEL_HIDDEN_VIEW_HALF_M } from '../config';
import { DUSK, GLASS_REFLECTION_MAX_OPACITY, GLASS_REFLECTION_NIGHT_OPACITY, GLASS_REFLECTION_SHINING, GOLDEN_HOUR, NIGHT } from '../palette';
import { nextFeature } from '../world/line';
import { tunnelDarkness } from '../world/tunnel';
import { getBakedTextures } from './bake';
import { Carriage, GLASS_TINT, WINDOW } from './Carriage';
import { createLook } from './toon';
import {
  DEFAULT_REFLECTION_MODE,
  GlassReflection,
  reflectionMode,
  reflectionOpacity,
  TunnelView,
  type ReflectionMode,
  type ReflectionRenderer,
} from './tunnelGlass';

const look = createLook(GOLDEN_HOUR);
const textures = getBakedTextures();

/** A renderer stand-in that records what the reflection asks of it. */
function fakeRenderer() {
  const log = {
    renders: [] as { scene: Object3D; camera: unknown; target: WebGLRenderTarget | null; straps: number[]; outside: number }[],
    compiles: [] as { scene: Object3D; camera: unknown; lights: unknown; target: WebGLRenderTarget | null }[],
    targets: new Set<WebGLRenderTarget | null>(),
  };
  let target: WebGLRenderTarget | null = null;
  const clear = new Color(0.25, 0.5, 0.75); // palette-guard: not a colour
  let alpha = 1;
  const renderer = {
    render: (scene: Object3D, camera: unknown) => {
      const straps = scene.getObjectByName('carriage-straps') as InstancedMesh;
      const stainless = scene.getObjectByName('carriage-stainless') as Mesh;
      const sky = (stainless.material as ShaderMaterial).uniforms.uCabinSky!.value as Color;
      log.renders.push({ scene, camera, target, straps: [...straps.instanceMatrix.array], outside: Math.max(...sky.toArray()) });
    },
    compile: (scene: Object3D, camera: unknown, lights: unknown) => void log.compiles.push({ scene, camera, lights, target }),
    shadowMap: { autoUpdate: true },
    setRenderTarget: (t: WebGLRenderTarget | null) => {
      target = t;
      log.targets.add(t);
    },
    getRenderTarget: () => target,
    getClearColor: (c: Color) => c.copy(clear),
    setClearColor: (c: Color, a = 1) => {
      clear.copy(c);
      alpha = a;
    },
    getClearAlpha: () => alpha,
  };
  return { renderer: renderer as unknown as ReflectionRenderer, log, state: () => ({ target, clear: clear.getHex(), alpha }) };
}

function setup(mode: ReflectionMode) {
  const camera = new PerspectiveCamera(CAMERA_FOV_DEG, 16 / 9, CAMERA_NEAR_M, 8000);
  const carriage = new Carriage(look, textures, camera);
  const fake = fakeRenderer();
  const before = fake.state();
  const reflection = new GlassReflection(fake.renderer, carriage, mode);
  return { carriage, reflection, ...fake, before };
}

describe('reflection opacity', () => {
  it('is 0 in daylight and never above its maximum, rising with the darkness', () => {
    expect(reflectionOpacity(0)).toBe(0);
    for (const d of [-1, Number.NaN, -0]) expect(reflectionOpacity(d)).toBe(0);
    expect(reflectionOpacity(1)).toBe(GLASS_REFLECTION_MAX_OPACITY);
    expect(reflectionOpacity(7)).toBe(GLASS_REFLECTION_MAX_OPACITY);
    let previous = 0;
    for (let d = 0; d <= 1.0001; d += 0.01) {
      const o = reflectionOpacity(d);
      expect(o).toBeGreaterThanOrEqual(previous);
      expect(o).toBeLessThanOrEqual(GLASS_REFLECTION_MAX_OPACITY);
      previous = o;
    }
    // Low: a faint ghost over the wall.
    expect(GLASS_REFLECTION_MAX_OPACITY).toBeLessThanOrEqual(0.15);
  });

  it('follows the line: 0 outside tunnels, the maximum deep inside', () => {
    const t = nextFeature(7, 'tunnel', 0)!;
    expect(reflectionOpacity(tunnelDarkness(7, t.start - 100))).toBe(0);
    expect(reflectionOpacity(tunnelDarkness(7, (t.start + t.end) / 2))).toBe(GLASS_REFLECTION_MAX_OPACITY);
  });
});

describe('reflection modes', () => {
  it('reads ?reflection= and falls back to the measured default', () => {
    expect(reflectionMode('?reflection=live')).toBe('live');
    expect(reflectionMode('?seed=7&reflection=off')).toBe('off');
    expect(reflectionMode('?reflection=baked')).toBe('baked');
    expect(reflectionMode('?reflection=mirror')).toBe(DEFAULT_REFLECTION_MODE);
    expect(reflectionMode('')).toBe(DEFAULT_REFLECTION_MODE);
  });
});

describe('GlassReflection', () => {
  it('shows nothing in daylight, and follows the darkness on the glass', () => {
    const { reflection, carriage } = setup('baked');
    expect(reflection.mesh.parent).toBe(carriage.object);
    expect(reflection.mesh.geometry).toBe(carriage.glass.geometry);
    reflection.update(0);
    expect(reflection.mesh.visible).toBe(false);
    expect(reflection.opacity).toBe(0);
    reflection.update(0.5);
    expect(reflection.mesh.visible).toBe(true);
    expect(reflection.opacity).toBe(reflectionOpacity(0.5));
    reflection.update(1);
    expect(reflection.opacity).toBe(GLASS_REFLECTION_MAX_OPACITY);
    reflection.update(0);
    expect(reflection.mesh.visible).toBe(false);
    // By night it shows in the open too (#139), and in a tunnel as much as ever.
    reflection.update(0, NIGHT.glassDark);
    const night = reflection.opacity;
    expect(night).toBeGreaterThan(0);
    expect(night).toBeLessThanOrEqual(1.1 * GLASS_REFLECTION_MAX_OPACITY);
    reflection.update(1, NIGHT.glassDark);
    expect(reflection.opacity).toBe(Math.max(night, GLASS_REFLECTION_MAX_OPACITY));
    reflection.update(0, GOLDEN_HOUR.glassDark);
    expect(reflection.mesh.visible).toBe(false);
  });

  it('comes only as night falls on Low’s canvas, in the open, and in a tunnel as ever (#139)', () => {
    const { reflection } = setup('baked');
    reflection.update(0, DUSK.glassDark);
    expect(reflection.mesh.visible).toBe(true);
    reflection.setDirect(true);
    reflection.update(0, DUSK.glassDark);
    expect(reflection.mesh.visible).toBe(false);
    reflection.update(1, DUSK.glassDark);
    expect(reflection.opacity).toBe(GLASS_REFLECTION_MAX_OPACITY);
    // From nothing at dusk to all of it by night, without a step.
    let before = 0;
    for (let k = 1; k <= 100; k++) {
      reflection.update(0, DUSK.glassDark + ((NIGHT.glassDark - DUSK.glassDark) * k) / 100);
      expect(reflection.opacity).toBeGreaterThan(before);
      expect(reflection.opacity - before).toBeLessThan(0.02 * GLASS_REFLECTION_NIGHT_OPACITY);
      before = reflection.opacity;
    }
    expect(before).toBeGreaterThan(0.6 * GLASS_REFLECTION_NIGHT_OPACITY);
    expect(before).toBeLessThan(GLASS_REFLECTION_NIGHT_OPACITY);
    reflection.setDirect(false);
    reflection.update(0, DUSK.glassDark);
    expect(reflection.mesh.visible).toBe(true);
  });

  it('is of what shines alone, and fainter, where the car is lit by its lamps alone; of all of it at dusk and in a tunnel (#305)', () => {
    const { reflection } = setup('baked');
    const shines = (reflection.mesh.material as ShaderMaterial).uniforms.uShines!;
    reflection.update(0, DUSK.glassDark, DUSK.cabinNight);
    const dusk = reflection.opacity;
    reflection.update(0, DUSK.glassDark);
    expect(reflection.opacity).toBe(dusk);
    expect(shines.value).toBe(0);
    reflection.update(0, NIGHT.glassDark, NIGHT.cabinNight);
    expect(reflection.opacity).toBeCloseTo(NIGHT.glassDark ** 2 * GLASS_REFLECTION_NIGHT_OPACITY * GLASS_REFLECTION_SHINING, 6);
    expect(shines.value).toBe(1);
    reflection.update(1, NIGHT.glassDark, NIGHT.cabinNight);
    expect(reflection.opacity).toBe(GLASS_REFLECTION_MAX_OPACITY);
    expect(shines.value).toBe(0);
    // Into the tunnel it passes from the one to the other without a step.
    let before = [NIGHT.glassDark ** 2 * GLASS_REFLECTION_NIGHT_OPACITY * GLASS_REFLECTION_SHINING, 1];
    for (let d = 0; d <= 1; d += 0.02) {
      reflection.update(d, NIGHT.glassDark, NIGHT.cabinNight);
      expect(Math.abs(reflection.opacity - before[0]!)).toBeLessThan(0.004);
      expect(Math.abs((shines.value as number) - before[1]!)).toBeLessThan(0.05);
      before = [reflection.opacity, shines.value as number];
    }
  });

  it('never draws the glass on Low’s canvas, where the view behind it carries its tint: the ghost only adds its light (#327)', () => {
    const { reflection, carriage } = setup('baked');
    const { uColor, uOpacity } = (carriage.glass.material as ShaderMaterial).uniforms;
    expect(GLASS_TINT.opacity).toBe(uOpacity!.value);
    const { r, g, b } = (uColor!.value as Color).clone().convertLinearToSRGB();
    expect([GLASS_TINT.color.r, GLASS_TINT.color.g, GLASS_TINT.color.b]).toEqual([r, g, b]);
    for (const direct of [false, true]) {
      reflection.setDirect(direct);
      for (const [darkness, hour] of [[0, 0], [1, 0], [0, DUSK.glassDark], [0, NIGHT.glassDark]] as const) {
        reflection.update(darkness, hour);
        expect(carriage.glass.visible, `${[direct, darkness, hour]}`).toBe(!direct);
      }
    }
    expect((reflection.mesh.material as ShaderMaterial).fragmentShader).toMatch(/gl_FragColor = vec4\([^;]*, 0\.0\);/);
    // Come back to Low, it frees what the other presets sent of the pane.
    let freed = 0;
    carriage.glass.geometry.addEventListener('dispose', () => freed++);
    reflection.setDirect(false);
    expect(freed).toBe(0);
    reflection.setDirect(true);
    expect(freed).toBe(1);
  });

  it('shows the ghost by a root on Low’s canvas, within a step of 255 of what sRGB would', () => {
    const { reflection } = setup('baked');
    expect((reflection.mesh.material as ShaderMaterial).fragmentShader).toContain('sqrt(ghost) * uOpacity');
    const srgb = (x: number): number => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
    for (let x = 0; x <= 1; x += 0.001) expect(255 * GLASS_REFLECTION_NIGHT_OPACITY * Math.abs(Math.sqrt(x) - srgb(x)), `${x}`).toBeLessThan(1.3);
  });

  it('makes its target and its programs at startup, and bakes the interior once, when it is first seen, and restores the renderer', () => {
    const { reflection, log, carriage, state, before } = setup('baked');
    expect(log.compiles).toEqual([{ scene: carriage.interior, camera: reflection.camera, lights: null, target: reflection.target }]);
    expect(state()).toEqual(before);
    for (let i = 0; i < 100; i++) reflection.update(0);
    expect(log.renders).toHaveLength(0);
    reflection.update(1);
    expect(log.renders).toHaveLength(1);
    expect(log.renders[0]!.scene).toBe(carriage.interior);
    expect(log.renders[0]!.camera).toBe(reflection.camera);
    expect(log.renders[0]!.target).toBe(reflection.target);
    expect(state()).toEqual(before);
    for (let i = 0; i < 100; i++) reflection.update(i % 3 === 0 ? 0 : 1);
    expect(reflection.renders).toBe(1);
    expect(log.renders).toHaveLength(1);
    expect(log.compiles).toHaveLength(1);
    // A new graphics context has neither: both again.
    reflection.restore();
    expect(log.compiles[1]).toEqual(log.compiles[0]);
    reflection.update(1);
    expect(reflection.renders).toBe(2);
    expect(state()).toEqual(before);
    // Another preset has programs of its own for it, and the image it has.
    reflection.compile();
    expect(log.compiles[2]).toEqual(log.compiles[0]);
    reflection.update(1);
    expect(reflection.renders).toBe(2);
    expect(state()).toEqual(before);
  });

  it('compiles and draws the interior under the scene’s lights, for the scene’s own programs, and draws no shadow map', () => {
    const carriage = new Carriage(look, textures, new PerspectiveCamera());
    const { renderer, log } = fakeRenderer();
    const lights = new Group();
    const parent = new Group().add(lights);
    const drawn: { children: Object3D[]; shadows: boolean }[] = [];
    const { render } = renderer;
    renderer.render = (scene, camera) => {
      drawn.push({ children: [...scene.children], shadows: renderer.shadowMap.autoUpdate });
      render(scene, camera);
    };
    const reflection = new GlassReflection(renderer, carriage, 'baked', lights);
    expect(log.compiles[0]).toMatchObject({ scene: carriage.interior, lights });
    reflection.update(1);
    expect(drawn).toEqual([{ children: [carriage.interior, lights], shadows: false }]);
    expect(renderer.shadowMap.autoUpdate).toBe(true);
    // Neither is taken from its place, and nothing holds on to them.
    expect(carriage.interior.parent).toBe(carriage.object);
    expect(lights.parent).toBe(parent);
    expect(log.renders[0]!.scene.children).toHaveLength(0);
  });

  it('bakes it once more for a new hour, when it is next seen, at rest and in the dark, and leaves the ride as it was', () => {
    const { reflection, log, carriage, state, before } = setup('baked');
    carriage.update(1234.5, 16, 1);
    carriage.cabin.update(0.25);
    const swayed = [...carriage.straps.instanceMatrix.array];
    const light = carriage.cabin.uniforms.uCabinSky.value.toArray();
    reflection.update(1);
    expect(log.renders).toHaveLength(1);
    reflection.renew();
    for (let i = 0; i < 10; i++) reflection.update(0);
    expect(log.renders).toHaveLength(1);
    reflection.update(0.75);
    expect(log.renders).toHaveLength(2);
    // As the first time: level, the straps hanging, no light from outside.
    expect(log.renders[1]!.straps).toEqual(log.renders[0]!.straps);
    expect(log.renders[1]!.straps).not.toEqual(swayed);
    expect(log.renders[1]!.outside).toBe(0);
    expect([...carriage.straps.instanceMatrix.array]).toEqual(swayed);
    expect(carriage.pose.roll).not.toBe(0);
    expect(carriage.cabin.uniforms.uCabinSky.value.toArray()).toEqual(light);
    expect(state()).toEqual(before);
    for (let i = 0; i < 10; i++) reflection.update(1);
    expect(log.renders).toHaveLength(2);
  });

  it('as the live candidate, renders only while the darkness is above 0', () => {
    const { reflection, log, state, before } = setup('live');
    // Its programs at startup.
    expect(log.compiles).toHaveLength(1);
    for (let i = 0; i < 50; i++) reflection.update(0);
    expect(log.renders).toHaveLength(0);
    reflection.update(0.001);
    reflection.update(1);
    reflection.update(1);
    expect(log.renders).toHaveLength(3);
    reflection.update(0);
    expect(log.renders).toHaveLength(3);
    expect(state()).toEqual(before);
    expect(log.renders.every((r) => r.target === reflection.target)).toBe(true);
  });

  it('off, has no target and never renders or shows', () => {
    const { reflection, log } = setup('off');
    expect(reflection.target).toBeNull();
    reflection.update(1);
    expect(log.renders).toHaveLength(0);
    expect(reflection.mesh.visible).toBe(false);
  });

  it('keeps its resources steady: one target, one material, nothing added per frame', () => {
    for (const mode of ['baked', 'live'] as const) {
      const { reflection, carriage, log } = setup(mode);
      const target = reflection.target;
      const material = reflection.mesh.material;
      const children = carriage.object.children.length;
      for (let i = 0; i < 500; i++) reflection.update((i % 10) / 9);
      expect(reflection.target).toBe(target);
      expect(reflection.mesh.material).toBe(material);
      expect(carriage.object.children.length).toBe(children);
      // Only its own target and the screen are ever bound.
      expect([...log.targets]).toEqual([target, null]);
    }
  });

  it("frames the glass's mirror image: the window's corners fill the reflection's view", () => {
    const { reflection, carriage } = setup('baked');
    carriage.object.updateMatrixWorld(true);
    const glassZ = -(CARRIAGE_WALL_LATERAL + WINDOW.wallThickness);
    const corners: [number, number, number, number][] = [
      [-WINDOW.halfWidth, WINDOW.bottom, -1, -1],
      [WINDOW.halfWidth, WINDOW.bottom, 1, -1],
      [-WINDOW.halfWidth, WINDOW.top, -1, 1],
      [WINDOW.halfWidth, WINDOW.top, 1, 1],
    ];
    for (const [x, y, nx, ny] of corners) {
      // The glass's mirror image across the centreline, where the reflection camera looks through.
      const p = carriage.object.localToWorld(new Vector3(x, y, -glassZ)).project(reflection.camera);
      expect(p.x).toBeCloseTo(nx, 6);
      expect(p.y).toBeCloseTo(ny, 6);
    }
  });
});

describe('TunnelView', () => {
  it('sets the reflection from the darkness and hides what lies beyond the wall only while the wall fills the window', () => {
    const { reflection } = setup('baked');
    const sky = new Group();
    const band = new Mesh();
    const view = new TunnelView(7, reflection, [sky, band]);
    const t = nextFeature(7, 'tunnel', 0)!;
    view.update(t.start - 100);
    expect(view.darkness).toBe(0);
    expect(sky.visible && band.visible).toBe(true);
    expect(reflection.mesh.visible).toBe(false);
    view.update(t.start);
    expect(view.darkness).toBeCloseTo(0.5, 9);
    expect(sky.visible).toBe(true);
    view.update(t.start + TUNNEL_HIDDEN_VIEW_HALF_M + 1);
    expect(view.darkness).toBe(1);
    expect(sky.visible || band.visible).toBe(false);
    expect(reflection.opacity).toBe(GLASS_REFLECTION_MAX_OPACITY);
    view.update(t.end + 100);
    expect(sky.visible && band.visible).toBe(true);
  });
});
