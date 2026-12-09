import { DataTexture, HalfFloatType, LinearFilter, UnsignedByteType, Mesh, Vector3, type ShaderMaterial, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import { describe, expect, it } from 'vitest';
import {
  ATMOSPHERE_MULTI_SCATTERING_LUT,
  ATMOSPHERE_SKY_VIEW_LUT,
  ATMOSPHERE_TRANSMITTANCE_LUT,
  SUN_DISC_RADIUS_DEG,
} from '../../config';
import { GOLDEN_HOUR, type Palette } from '../../palette';
import { getBakedTextures } from '../bake';
import { Sky } from '../Sky';
import { createSurfaceMaterial } from '../surface';
import { createLook, sunDirection } from '../toon';
import { createGroundMaterial } from '../worldMaterials';
import { createWatersideMaterial } from '../watersideMaterial';
import { Atmosphere, atmosphereParam, atmosphereUniforms, type SunState } from './luts';
import { atmosphereModel, createLut, fillMultiScatteringLut, fillSkyViewLut, fillTransmittanceLut, skyViewInputs } from './skyRadiance';

/**
 * A stand-in renderer: records each draw's target and material. `halfFloatTargets`: whether it can
 * draw into half-float targets, or the one extension it has for it.
 */
function fakeRenderer(halfFloatTargets: boolean | 'EXT_color_buffer_float' | 'EXT_color_buffer_half_float' = true) {
  const draws: { target: WebGLRenderTarget | null; material: ShaderMaterial }[] = [];
  let target: WebGLRenderTarget | null = null;
  const extension = halfFloatTargets === true ? 'EXT_color_buffer_float' : halfFloatTargets;
  const renderer = {
    extensions: { has: (name: string) => name === extension },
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
    const ground = createGroundMaterial(look, textures.paddyWater, textures.grass);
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

  it('draws its three tables once at attach (half-float, the sky view 8-bit), and samples none it draws into', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    const { renderer, draws, target } = fakeRenderer();
    expect(atmosphere.backend).toBeNull();
    atmosphere.attach(renderer);
    expect(atmosphere.backend).toBe('gpu');
    expect(atmosphere.passes).toBe(3);
    expect(atmosphere.cpuFills).toBe(0);
    expect(draws.map((d) => d.material.name)).toEqual(['atmosphere-transmittance', 'atmosphere-multi-scattering', 'atmosphere-sky-view']);
    const sizes = [ATMOSPHERE_TRANSMITTANCE_LUT, ATMOSPHERE_MULTI_SCATTERING_LUT, ATMOSPHERE_SKY_VIEW_LUT];
    draws.forEach((d, i) => {
      expect(d.target?.width).toBe(sizes[i]!.width);
      expect(d.target?.height).toBe(sizes[i]!.height);
      expect(d.target?.texture.type).toBe(i < 2 ? HalfFloatType : UnsignedByteType);
      expect(d.target?.texture.magFilter).toBe(LinearFilter);
      // No pass reads the table it draws (a feedback loop): each declares only the tables before it.
      const declared = [...d.material.fragmentShader.matchAll(/uniform sampler2D (\w+Lut);/g)].map((m) => m[1]);
      expect(declared, d.material.name).toEqual([[], ['uTransmittanceLut'], ['uTransmittanceLut', 'uMultiScatteringLut']][i]);
    });
    // The previous target is put back; the dome reads the sky view.
    expect(target()).toBeNull();
    expect(atmosphere.uniforms.uSkyViewLut.value).toBe(draws[2]!.target!.texture);
  });

  it('redraws only on a change: the sky view alone for a new sun elevation, nothing for a turn, all three for a palette', () => {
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
    for (let i = 0; i < 300; i++) sky.update(1 / 60, camera);
    expect(atmosphere.passes).toBe(3);

    atmosphere.setSun(GOLDEN_HOUR.sunAzimuthDeg, 30);
    expect(atmosphere.passes).toBe(4);
    atmosphere.setSun(120, 30);
    expect(atmosphere.passes).toBe(4);
    atmosphere.setSun(120, 30);
    expect(atmosphere.passes).toBe(4);
    // In place: the same vector, texture and disc, now the moved sun's.
    expect(look.uniforms.uSunDir.value).toBe(sunDir);
    expect(atmosphere.uniforms.uSkyViewLut.value).toBe(texture);
    expect(atmosphere.uniforms.uSunDiscRadiance.value).toBe(disc);
    const expected = sunDirection({ ...GOLDEN_HOUR, sunAzimuthDeg: 120, sunElevationDeg: 30 }, new Vector3());
    expect(sunDir.distanceTo(expected)).toBeLessThan(1e-12);
    expect([atmosphere.sunAzimuthDeg, atmosphere.sunElevationDeg]).toEqual([120, 30]);

    const hazy: Palette = { ...GOLDEN_HOUR, mieScale: 4 };
    atmosphere.setPalette(hazy);
    expect(atmosphere.passes).toBe(7);
    expect([atmosphere.sunAzimuthDeg, atmosphere.sunElevationDeg]).toEqual([GOLDEN_HOUR.sunAzimuthDeg, GOLDEN_HOUR.sunElevationDeg]);
  });

  it('passes the palette’s atmosphere and grade to the passes', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    const { renderer, draws } = fakeRenderer();
    atmosphere.attach(renderer);
    const u = draws[2]!.material.uniforms;
    const model = atmosphereModel(GOLDEN_HOUR);
    expect(u.uMieScattering!.value).toBeCloseTo(model.mieScattering, 12);
    expect((u.uRayleighScattering!.value as Vector3).toArray()).toEqual(model.rayleighScattering);
    expect(u.uMieG!.value).toBe(GOLDEN_HOUR.mieG);
    expect(u.uBackscatter!.value).toBe(GOLDEN_HOUR.skyBackscatter);
    expect(u.uSunIntensity!.value).toBe(GOLDEN_HOUR.sunIntensity);
    expect(u.uHorizonPull!.value).toBe(GOLDEN_HOUR.skyHorizonPull);
    expect(u.uTopPull!.value).toBe(GOLDEN_HOUR.skyTopPull);
    expect(u.uSaturation!.value).toBe(GOLDEN_HOUR.skySaturation);
    expect(u.uContrast!.value).toBe(GOLDEN_HOUR.skyContrast);
    // The painted targets and the sun come from the look's shared uniforms.
    expect(u.uHorizon).toBe(look.uniforms.uHorizon);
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

  it('fills the sky view on the CPU where the GPU cannot draw half floats, the same table the CPU mirror computes', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    const { renderer, draws } = fakeRenderer(false);
    atmosphere.attach(renderer);
    expect(atmosphere.backend).toBe('cpu');
    expect(draws).toHaveLength(0);
    expect(atmosphere.passes).toBe(0);
    expect(atmosphere.cpuFills).toBe(1);
    const texture = atmosphere.uniforms.uSkyViewLut.value as DataTexture;
    expect(texture).toBeInstanceOf(DataTexture);
    expect(texture.type).toBe(UnsignedByteType);
    expect(texture.magFilter).toBe(LinearFilter);
    expect([texture.image.width, texture.image.height]).toEqual([ATMOSPHERE_SKY_VIEW_LUT.width, ATMOSPHERE_SKY_VIEW_LUT.height]);

    const model = atmosphereModel(GOLDEN_HOUR);
    const trans = fillTransmittanceLut(model, createLut(ATMOSPHERE_TRANSMITTANCE_LUT.width, ATMOSPHERE_TRANSMITTANCE_LUT.height));
    const ms = fillMultiScatteringLut(model, trans, createLut(ATMOSPHERE_MULTI_SCATTERING_LUT.width, ATMOSPHERE_MULTI_SCATTERING_LUT.height));
    const inputs = skyViewInputs(GOLDEN_HOUR, Math.sin((GOLDEN_HOUR.sunElevationDeg * Math.PI) / 180));
    const sv = fillSkyViewLut(inputs, trans, ms, createLut(ATMOSPHERE_SKY_VIEW_LUT.width, ATMOSPHERE_SKY_VIEW_LUT.height));
    // Stored square-root encoded, as the sky-view pass writes it: within half a step of 8 bits.
    const bytes = texture.image.data as Uint8Array;
    for (let i = 0; i < sv.data.length; i += 97) {
      if (i % 4 === 3) continue;
      expect(Math.abs(bytes[i]! / 255 - Math.sqrt(sv.data[i]!)), `texel ${i}`).toBeLessThanOrEqual(0.5 / 255 + 1e-6);
    }

    // A sun move refills it in place: the same texture, uploaded again.
    const version = texture.version;
    atmosphere.setSun(GOLDEN_HOUR.sunAzimuthDeg, 20);
    expect(atmosphere.cpuFills).toBe(2);
    expect(atmosphere.uniforms.uSkyViewLut.value).toBe(texture);
    expect(texture.version).toBeGreaterThan(version);
    atmosphere.setSun(80, 20);
    expect(atmosphere.cpuFills).toBe(2);
  });

  it('can be forced onto the CPU (?atmosphere=cpu), and switched between backends', () => {
    expect(atmosphereParam('?atmosphere=cpu')).toBe('cpu');
    expect(atmosphereParam('?atmosphere=gpu')).toBe('gpu');
    expect(atmosphereParam('?atmosphere=fast')).toBeNull();
    expect(atmosphereParam('')).toBeNull();

    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look, { backend: 'cpu' });
    const { renderer } = fakeRenderer();
    atmosphere.attach(renderer);
    expect(atmosphere.backend).toBe('cpu');
    atmosphere.useBackend('gpu');
    expect(atmosphere.backend).toBe('gpu');
    expect(atmosphere.passes).toBe(3);
    expect(atmosphere.uniforms.uSkyViewLut.value).not.toBeInstanceOf(DataTexture);
  });

  it('reaches the river and sea’s reflection too', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    const textures = getBakedTextures();
    const water = createWatersideMaterial(look, textures, { water: 0, waterTile: 10, mirror: [0.5, 0.9], glint: 1, surf: false });
    expect(water.uniforms.uSkyViewLut).toBe(atmosphere.uniforms.uSkyViewLut);
  });

  it('shares the sky view with every material that reads the sky, whether made before or after it', () => {
    const look = createLook(GOLDEN_HOUR);
    const textures = getBakedTextures();
    const ground = createGroundMaterial(look, textures.paddyWater, textures.grass);
    const water = createWatersideMaterial(look, textures, { water: 0, waterTile: 10, mirror: [0.5, 0.9], glint: 1, surf: false });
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

  it('puts a palette in force without allocating: its model, grade and painted targets are rewritten in place', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    atmosphere.attach(fakeRenderer().renderer);
    const inner = atmosphere as unknown as { inputs: ReturnType<typeof skyViewInputs> };
    const inputs = inner.inputs;
    const parts = [inputs.model, inputs.model.rayleighScattering, inputs.model.ozoneAbsorption, inputs.grade, inputs.painted, inputs.painted.horizon, inputs.painted.skyTop];
    const other: Palette = { ...GOLDEN_HOUR, rayleighScale: 1.5, ozoneScale: 0.5, skyHorizonPull: 0.5, skyTop: 0x203080, sunIntensity: 9 };
    for (const palette of [other, GOLDEN_HOUR, other]) {
      atmosphere.setPalette(palette);
      expect(inner.inputs).toBe(inputs);
      const now = [inputs.model, inputs.model.rayleighScattering, inputs.model.ozoneAbsorption, inputs.grade, inputs.painted, inputs.painted.horizon, inputs.painted.skyTop];
      now.forEach((part, i) => expect(part, `part ${i}`).toBe(parts[i]));
      // The values are the palette's, as a fresh set would have them.
      expect(inputs.sunY).toBeCloseTo(Math.sin((palette.sunElevationDeg * Math.PI) / 180), 12);
      expect(inputs).toEqual(skyViewInputs(palette, inputs.sunY));
      expect(inputs.model).toEqual(atmosphereModel(palette));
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

  it('draws on the GPU with either half-float colour extension, three enabling both', () => {
    for (const extension of ['EXT_color_buffer_float', 'EXT_color_buffer_half_float'] as const) {
      const atmosphere = new Atmosphere(createLook(GOLDEN_HOUR));
      atmosphere.attach(fakeRenderer(extension).renderer);
      expect(atmosphere.backend, extension).toBe('gpu');
    }
  });

  it('frees its tables on dispose, and a backend’s when it switches away from it', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    atmosphere.attach(fakeRenderer().renderer);
    const freed = new Set<object>();
    const watch = (resource: { addEventListener(type: 'dispose', listener: () => void): void }) => resource.addEventListener('dispose', () => freed.add(resource));
    const inner = atmosphere as unknown as {
      gpu: { transmittance: WebGLRenderTarget; multiScattering: WebGLRenderTarget; skyView: WebGLRenderTarget; quad: Mesh } | null;
      cpu: { texture: DataTexture } | null;
    };
    const gpu = inner.gpu!;
    const gpuParts = [gpu.transmittance, gpu.multiScattering, gpu.skyView, gpu.quad.geometry];
    gpuParts.forEach(watch);
    // The passes' materials: every one the GPU drew with.
    const materials = new Set<ShaderMaterial>();
    const { renderer, draws } = fakeRenderer();
    atmosphere.attach(renderer);
    draws.forEach((d) => materials.add(d.material));
    expect(materials.size).toBe(3);
    materials.forEach(watch);

    // To the CPU: the GPU's targets, materials and triangle are freed; back: the CPU's texture.
    atmosphere.useBackend('cpu');
    expect(inner.gpu).toBeNull();
    for (const part of [...gpuParts, ...materials]) expect(freed.has(part), (part as { name?: string }).name).toBe(true);
    const cpuTexture = inner.cpu!.texture;
    watch(cpuTexture);
    expect(atmosphere.uniforms.uSkyViewLut.value).toBe(cpuTexture);
    atmosphere.useBackend('gpu');
    expect(inner.cpu).toBeNull();
    expect(freed.has(cpuTexture)).toBe(true);

    // Dispose: the tables in use, and nothing left to sample or to tell.
    const live = inner.gpu!;
    const liveParts = [live.transmittance, live.multiScattering, live.skyView, live.quad.geometry];
    liveParts.forEach(watch);
    let told = 0;
    atmosphere.onSunChange(() => told++);
    atmosphere.dispose();
    for (const part of liveParts) expect(freed.has(part)).toBe(true);
    expect(inner.gpu).toBeNull();
    expect(inner.cpu).toBeNull();
    expect(atmosphere.backend).toBeNull();
    expect(atmosphere.uniforms.uSkyViewLut.value).toBeNull();
    atmosphere.setSun(10, 20);
    expect(told).toBe(1);
  });
});
