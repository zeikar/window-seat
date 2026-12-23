import { LinearFilter, UnsignedByteType, Mesh, Vector3, type ShaderMaterial, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import { describe, expect, it } from 'vitest';
import {
  ATMOSPHERE_SKY_VIEW_LUT,
  SUN_DISC_RADIUS_DEG,
} from '../../config';
import { GOLDEN_HOUR, SUMMER_SKY, type Palette } from '../../palette';
import { getBakedTextures } from '../bake';
import { Sky } from '../Sky';
import { createSurfaceMaterial } from '../surface';
import { createLook, sunDirection } from '../toon';
import { createGroundMaterial } from '../worldMaterials';
import { createWatersideMaterial } from '../watersideMaterial';
import { Atmosphere, atmosphereUniforms, drawsHalfFloat, type SunState } from './luts';
import { airOf, skyViewInputs } from './skyRadiance';

/** A stand-in renderer: records each draw's target and material. */
function fakeRenderer() {
  const draws: { target: WebGLRenderTarget | null; material: ShaderMaterial }[] = [];
  let target: WebGLRenderTarget | null = null;
  const renderer = {
    getRenderTarget: () => target,
    setRenderTarget: (t: WebGLRenderTarget | null) => {
      target = t;
    },
    render: (object: Mesh) => {
      draws.push({ target, material: object.material as ShaderMaterial });
    },
  };
  return { renderer: renderer as unknown as WebGLRenderer, draws, target: () => target };
}

describe('Atmosphere', () => {
  it('puts its uniforms into the look, shared by the dome and every reflection of the sky', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    expect(atmosphereUniforms(look)).toBe(atmosphere.uniforms);
    expect(look.uniforms.uSkyViewLut).toBe(atmosphere.uniforms.uSkyViewLut);
    const textures = getBakedTextures();
    const sky = new Sky(look, textures);
    const dome = sky.dome.material as ShaderMaterial;
    const ground = createGroundMaterial(look, textures.waves, textures.grass);
    for (const material of [dome, ground]) {
      expect(material.uniforms.uSkyViewLut).toBe(atmosphere.uniforms.uSkyViewLut);
      expect(material.fragmentShader).toContain('uniform sampler2D uSkyViewLut;');
      expect(material.fragmentShader).toContain('uniform vec2 uSunFlat;');
      expect(material.fragmentShader).toMatch(/vec3 skyColor\(vec3 d\) \{\s*return skyView\(d\);/);
      expect(material.fragmentShader).toMatch(/textureLod\(uSkyViewLut, [^;]+, 0\.0\)\.rgb;\s*return encoded \* encoded;/);
    }
    expect(dome.uniforms.uSunDiscRadiance).toBe(atmosphere.uniforms.uSunDiscRadiance);
    expect(atmosphere.uniforms.uSunDiscCos.value).toBeCloseTo(Math.cos((SUN_DISC_RADIUS_DEG * Math.PI) / 180), 12);
  });

  it('draws the sky view once at attach, in 8 bits, and samples nothing for it', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    const { renderer, draws, target } = fakeRenderer();
    expect(atmosphere.skyView).toBeNull();
    atmosphere.attach(renderer);
    expect(atmosphere.passes).toBe(1);
    expect(draws.map((d) => d.material.name)).toEqual(['atmosphere-sky-view']);
    const table = draws[0]!.target!;
    expect([table.width, table.height]).toEqual([ATMOSPHERE_SKY_VIEW_LUT.width, ATMOSPHERE_SKY_VIEW_LUT.height]);
    expect(table.texture.type).toBe(UnsignedByteType);
    expect(table.texture.magFilter).toBe(LinearFilter);
    expect(draws[0]!.material.fragmentShader).not.toMatch(/uniform sampler2D \w+Lut;/);
    // The previous target is put back; the dome reads the sky view.
    expect(target()).toBeNull();
    expect(atmosphere.skyView).toBe(table);
    expect(atmosphere.uniforms.uSkyViewLut.value).toBe(table.texture);
  });

  it('redraws only on a change: one pass for a new sun elevation or a palette, nothing for a turn', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    const { renderer } = fakeRenderer();
    atmosphere.attach(renderer);
    const sunDir = look.uniforms.uSunDir.value;
    const texture = atmosphere.uniforms.uSkyViewLut.value;
    const disc = atmosphere.uniforms.uSunDiscRadiance.value;

    // The frame loop never touches it: 300 frames of the sky's update draw nothing.
    const sky = new Sky(look, getBakedTextures());
    const camera = { getWorldPosition: (v: Vector3) => v.set(0, 2, 0) } as never;
    for (let i = 0; i < 300; i++) sky.update(1 / 60, camera, i);
    expect(atmosphere.passes).toBe(1);

    atmosphere.setSun(GOLDEN_HOUR.sunAzimuthDeg, 30);
    expect(atmosphere.passes).toBe(2);
    atmosphere.setSun(120, 30);
    expect(atmosphere.passes).toBe(2);
    atmosphere.setSun(120, 30);
    expect(atmosphere.passes).toBe(2);
    // In place: the same vector, texture and disc, now the moved sun's.
    expect(look.uniforms.uSunDir.value).toBe(sunDir);
    expect(atmosphere.uniforms.uSkyViewLut.value).toBe(texture);
    expect(atmosphere.uniforms.uSunDiscRadiance.value).toBe(disc);
    const expected = sunDirection({ ...GOLDEN_HOUR, sunAzimuthDeg: 120, sunElevationDeg: 30 }, new Vector3());
    expect(sunDir.distanceTo(expected)).toBeLessThan(1e-12);
    expect([atmosphere.sunAzimuthDeg, atmosphere.sunElevationDeg]).toEqual([120, 30]);

    const hazy: Palette = { ...GOLDEN_HOUR, mieScale: 4 };
    atmosphere.setPalette(hazy);
    expect(atmosphere.passes).toBe(3);
    expect([atmosphere.sunAzimuthDeg, atmosphere.sunElevationDeg]).toEqual([GOLDEN_HOUR.sunAzimuthDeg, GOLDEN_HOUR.sunElevationDeg]);
  });

  it('passes the palette’s sky to the pass', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    const { renderer, draws } = fakeRenderer();
    atmosphere.attach(renderer);
    const u = draws[0]!.material.uniforms;
    // The painted sky's colours and the sun come from the look's shared uniforms.
    expect(u.uSkyAway).toBe(look.uniforms.uSkyAway);
    expect(u.uSkySunward).toBe(look.uniforms.uSkySunward);
    expect(u.uSkyGlow).toBe(look.uniforms.uSkyGlow);
    expect(u.uSunDir).toBe(look.uniforms.uSunDir);
  });

  it('draws the sun disc in HDR, at the palette’s colour, dimmed through the air and dark below the horizon', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    atmosphere.attach(fakeRenderer().renderer);
    const disc = atmosphere.uniforms.uSunDiscRadiance.value;
    expect(Math.min(disc.x, disc.y, disc.z)).toBeGreaterThan(1);
    expect(disc.x).toBeGreaterThan(disc.z);
    const low = disc.x;
    atmosphere.setSun(0, 60);
    expect(disc.x).toBeGreaterThan(low);
    atmosphere.setSun(0, -5);
    expect(disc.toArray()).toEqual([0, 0, 0]);
  });

  it('reaches the river and sea’s reflection too', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    const textures = getBakedTextures();
    const water = createWatersideMaterial(look, textures, { water: 'river', surf: false });
    expect(water.uniforms.uSkyViewLut).toBe(atmosphere.uniforms.uSkyViewLut);
  });

  it('shares the sky view with every material that reads the sky, whether made before or after it', () => {
    const look = createLook(GOLDEN_HOUR);
    const textures = getBakedTextures();
    const ground = createGroundMaterial(look, textures.waves, textures.grass);
    const water = createWatersideMaterial(look, textures, { water: 'river', surf: false });
    const surface = createSurfaceMaterial(look, 'plastic');
    const dome = new Sky(look, textures).dome.material as ShaderMaterial;
    const atmosphere = new Atmosphere(look);
    for (const [name, material] of [['ground', ground], ['waterside', water], ['surface', surface], ['dome', dome]] as const) {
      expect(material.fragmentShader, name).toContain('vec3 skyColor(vec3 d)');
      expect(material.uniforms.uSkyViewLut, name).toBe(atmosphere.uniforms.uSkyViewLut);
      expect(material.uniforms.uSunFlat, name).toBe(atmosphere.uniforms.uSunFlat);
    }
    atmosphere.attach(fakeRenderer().renderer);
    expect(ground.uniforms.uSkyViewLut!.value).not.toBeNull();
  });

  it('puts a palette in force without allocating: its air and painted sky are rewritten in place', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    atmosphere.attach(fakeRenderer().renderer);
    const inner = atmosphere as unknown as { inputs: ReturnType<typeof skyViewInputs>; air: ReturnType<typeof airOf> };
    const { inputs, air } = inner;
    const parts = [air, air.rayleigh, air.ozone, inputs.painted, inputs.painted.away[0], inputs.painted.sunward[5]];
    const other: Palette = { ...GOLDEN_HOUR, rayleighScale: 1.5, ozoneScale: 0.5, skyAway: SUMMER_SKY.skyAway, skyGlow: 0.1, sunIntensity: 9 };
    for (const palette of [other, GOLDEN_HOUR, other]) {
      atmosphere.setPalette(palette);
      expect([inner.inputs, inner.air]).toEqual([inputs, air]);
      const now = [inner.air, air.rayleigh, air.ozone, inputs.painted, inputs.painted.away[0], inputs.painted.sunward[5]];
      now.forEach((part, i) => expect(part, `part ${i}`).toBe(parts[i]));
      // The values are the palette's, as a fresh set would have them.
      expect(inputs.sunY).toBeCloseTo(Math.sin((palette.sunElevationDeg * Math.PI) / 180), 12);
      expect(inputs).toEqual(skyViewInputs(palette, inputs.sunY));
      expect(air).toEqual(airOf(palette));
    }
  });

  it('owns the sun: one move tells every listener, with the same state, until it stops listening', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    atmosphere.attach(fakeRenderer().renderer);
    const heard: [number, number, number][] = [];
    let state: SunState | null = null;
    const stop = atmosphere.onSunChange((sun) => {
      state ??= sun;
      expect(sun).toBe(state);
      heard.push([sun.azimuthDeg, sun.elevationDeg, sun.direction.y]);
    });
    // Told at once, with the sun in force and the look's own direction.
    expect(heard).toEqual([[GOLDEN_HOUR.sunAzimuthDeg, GOLDEN_HOUR.sunElevationDeg, look.uniforms.uSunDir.value.y]]);
    expect(state!.direction).toBe(look.uniforms.uSunDir.value);
    atmosphere.setSun(22, 9);
    atmosphere.setSun(40, 9);
    atmosphere.setPalette(GOLDEN_HOUR);
    expect(heard.map(([az, el]) => [az, el])).toEqual([
      [GOLDEN_HOUR.sunAzimuthDeg, GOLDEN_HOUR.sunElevationDeg],
      [22, 9],
      [40, 9],
      [GOLDEN_HOUR.sunAzimuthDeg, GOLDEN_HOUR.sunElevationDeg],
    ]);
    expect(heard[1]![2]).toBeCloseTo(Math.sin((9 * Math.PI) / 180), 12);
    stop();
    atmosphere.setSun(10, 30);
    expect(heard).toHaveLength(4);
    expect(look.uniforms.uSunDir.value.y).toBeCloseTo(0.5, 12);
  });

  it('counts either half-float colour extension as half-float targets, three enabling both', () => {
    const has = (extension: string | null): boolean => drawsHalfFloat({ extensions: { has: (name: string) => name === extension } } as never);
    expect(has('EXT_color_buffer_float')).toBe(true);
    expect(has('EXT_color_buffer_half_float')).toBe(true);
    expect(has(null)).toBe(false);
  });

  it('frees its table on dispose, and stops telling the sun’s listeners', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    const { renderer, draws } = fakeRenderer();
    atmosphere.attach(renderer);
    const freed = new Set<object>();
    const quad = (atmosphere as unknown as { table: { quad: Mesh } }).table.quad;
    const parts = [draws[0]!.target!, draws[0]!.material, quad.geometry];
    for (const part of parts) (part as { addEventListener(type: 'dispose', listener: () => void): void }).addEventListener('dispose', () => freed.add(part));
    let told = 0;
    atmosphere.onSunChange(() => told++);
    atmosphere.dispose();
    for (const part of parts) expect(freed.has(part)).toBe(true);
    expect(atmosphere.skyView).toBeNull();
    expect(atmosphere.uniforms.uSkyViewLut.value).toBeNull();
    atmosphere.setSun(10, 20);
    expect(told).toBe(1);
  });
});
