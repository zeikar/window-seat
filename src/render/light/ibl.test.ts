import { Color, PMREMGenerator, Vector3, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import {
  ATMOSPHERE_SKY_VIEW_LUT,
  IBL_CPU_SH_GRID,
  IBL_REFRESH_DRIFT_DEG, IBL_REFRESH_MIN_DEG,
  IBL_SH_GRID,
} from '../../config';
import { GOLDEN_HOUR, NEUTRAL_ALBEDO, SUMMER_DAY } from '../../palette';
import { labOf, linearToSrgb, mapRgb } from '../../testing/color';
import { Atmosphere } from '../atmosphere/luts';
import {
  createLut,
  fillSkyViewLut,
  lookupSky,
  luminance,
  skyViewInputs,
  type Rgb,
} from '../atmosphere/skyRadiance';
import type { Sky } from '../Sky';
import { applyPalette, createLook, createSurfaceMaterial, setSurfaceQuality, shadeSurface, surfaceEnv } from '../surface';
import {
  CpuSkySh,
  createSh,
  evalSh,
  evalSkyLight,
  flatSkyLightSh,
  projectIrradianceSh,
  SH_COEFFICIENTS,
  shBasis,
  ENV_MAP_GLSL,
  SKY_LIGHT_GLSL,
  SKY_LIGHT_SH_PASS_GLSL,
  SizedPmremGenerator,
  SkyLight,
  skyLightSh,
  skyLightUniforms,
  type Sh,
} from './ibl';

const DEG = Math.PI / 180;

/** Unit directions spread over the sphere (a Fibonacci lattice). */
const DIRECTIONS: [number, number, number][] = Array.from({ length: 40 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 40;
  const r = Math.sqrt(1 - y * y);
  const phi = i * Math.PI * (3 - Math.sqrt(5));
  return [Math.cos(phi) * r, y, Math.sin(phi) * r];
});

const at = (sh: Readonly<Sh>, d: readonly number[]): Rgb => evalSh(sh, d[0]!, d[1]!, d[2]!, [0, 0, 0]);

/** The sun's horizontal direction for an azimuth (degrees; see Palette), and its opposite. */
const flat = (azimuthDeg: number, sign = 1): [number, number, number] => [
  sign * Math.sin(azimuthDeg * DEG),
  0,
  -sign * Math.cos(azimuthDeg * DEG),
];

describe('the SH projection', () => {
  it('projects a sky of one colour to that colour in every direction, within 1%', () => {
    const colour: Rgb = [0.9, 0.55, 0.3];
    for (const grid of [IBL_SH_GRID, IBL_CPU_SH_GRID]) {
      const sh = projectIrradianceSh((_x, _y, _z, out) => ((out[0] = colour[0]), (out[1] = colour[1]), (out[2] = colour[2]), out), grid, createSh());
      for (const d of DIRECTIONS) {
        const e = at(sh, d);
        for (let c = 0; c < 3; c++) expect(Math.abs(e[c]! / colour[c]! - 1), `grid ${grid} at ${d}`).toBeLessThan(0.01);
      }
      // Only the constant band: every other coefficient is (numerically) zero.
      for (let i = 3; i < sh.length; i++) expect(Math.abs(sh[i]!)).toBeLessThan(1e-4);
    }
  });

  it('gives the cosine-weighted mean radiance: a sky lit only above is 1 straight up, ½ on a wall, 0 straight down', () => {
    const sh = projectIrradianceSh((_x, y, _z, out) => out.fill(y > 0 ? 1 : 0), IBL_SH_GRID, createSh());
    // The exact irradiances over π are 1, ½ and 0; bands 0–2 hold them to a few percent.
    expect(at(sh, [0, 1, 0])[0]).toBeCloseTo(1, 1);
    expect(at(sh, [1, 0, 0])[0]).toBeCloseTo(0.5, 2);
    expect(Math.abs(at(sh, [0, -1, 0])[0])).toBeLessThan(0.05);
  });

  it('evaluates the basis in three’s order (SphericalHarmonics3), as the GLSL does', () => {
    const b = shBasis(0.36, 0.48, 0.8, new Float64Array(SH_COEFFICIENTS));
    expect([...b].map((v) => +v.toFixed(5))).toEqual(
      [0.282095, 0.488603 * 0.48, 0.488603 * 0.8, 0.488603 * 0.36, 1.092548 * 0.36 * 0.48, 1.092548 * 0.48 * 0.8, 0.315392 * (3 * 0.64 - 1), 1.092548 * 0.36 * 0.8, 0.546274 * (0.36 * 0.36 - 0.48 * 0.48)].map(
        (v) => +v.toFixed(5),
      ),
    );
    const glsl = (SKY_LIGHT_GLSL + ENV_MAP_GLSL).replace(/\s+/g, ' ');
    for (const term of [
      'SKY_SH(0) * 0.282095',
      'odd = SKY_SH(1) * (0.488603 * n.y)',
      'SKY_SH(2) * (0.488603 * n.z)',
      'SKY_SH(3) * (0.488603 * n.x)',
      'SKY_SH(4) * (1.092548 * n.x * n.y)',
      'SKY_SH(5) * (1.092548 * n.y * n.z)',
      'SKY_SH(6) * (0.315392 * (3.0 * n.z * n.z - 1.0))',
      'SKY_SH(7) * (1.092548 * n.x * n.z)',
      'SKY_SH(8) * (0.546274 * (n.x * n.x - n.y * n.y))',
      'return max(even + odd, 0.0);',
      // three's roughnessToMip.
      'uEnvMaxLod * r * (2.0 - r)',
    ]) {
      expect(glsl, term).toContain(term);
    }
  });

  it('runs the same sum on the GPU: the same grid, solid angles, basis, bands and sky light', () => {
    const glsl = SKY_LIGHT_SH_PASS_GLSL.replace(/\s+/g, ' ');
    for (const term of [
      // faceDirection's six faces, in projectIrradianceSh's order.
      'if (face == 0) return vec3(1.0, uv);',
      'if (face == 1) return vec3(-1.0, uv);',
      'if (face == 2) return vec3(uv.x, 1.0, uv.y);',
      'if (face == 3) return vec3(uv.x, -1.0, uv.y);',
      'if (face == 4) return vec3(uv, 1.0);',
      'return vec3(uv, -1.0);',
      'vec2 uv = (vec2(float(i), float(j)) + 0.5) * texel - 1.0;',
      'float w = texel * texel * inv / r2;',
      'sh[4] += L * (1.092548 * d.x * d.y);',
      'sh[6] += L * (0.315392 * (3.0 * d.z * d.z - 1.0));',
      'sh[8] += L * (0.546274 * (d.x * d.x - d.y * d.y));',
      'float scale = 4.0 * SH_PI / total;',
      'float mean = max(dot(sh[0] * scale, luma) * 0.282095, 1e-4);',
      `e *= scale * (index == 0 ? 1.0 : index < 4 ? ${2 / 3} : 0.25);`,
      'gl_FragColor = vec4((vec3(lum) + (e - lum) * uChroma) / mean, 1.0);',
      'vec3(0.2126, 0.7152, 0.0722)',
    ]) {
      expect(glsl, term).toContain(term);
    }
  });
});

describe('the sky light', () => {
  it('is 1 everywhere for a grey sky, or a flat one, whatever its brightness', () => {
    for (const grey of [0.2, 3]) {
      const sh = skyLightSh(projectIrradianceSh((_x, _y, _z, out) => out.fill(grey), IBL_CPU_SH_GRID, createSh()), 1, createSh());
      for (const d of DIRECTIONS) for (const v of at(sh, d)) expect(v).toBeCloseTo(1, 4);
    }
    for (const d of DIRECTIONS) for (const v of at(flatSkyLightSh(), d)) expect(v).toBeCloseTo(1, 5);
  });

  it('keeps the sky’s colour at chroma 1, over its luminance, and only its luminance at chroma 0', () => {
    const colour: Rgb = [0.2, 0.3, 0.8];
    const sky = projectIrradianceSh((_x, _y, _z, out) => ((out[0] = colour[0]), (out[1] = colour[1]), (out[2] = colour[2]), out), IBL_CPU_SH_GRID, createSh());
    const full = at(skyLightSh(sky, 1, createSh()), [0, 1, 0]);
    const lum = luminance(colour);
    for (let c = 0; c < 3; c++) expect(full[c]).toBeCloseTo(colour[c]! / lum, 3);
    for (const v of at(skyLightSh(sky, 0, createSh()), [0, 1, 0])) expect(v).toBeCloseTo(1, 3);
  });
});

describe('the golden-hour sky’s SH, on the CPU', () => {
  const cpu = new CpuSkySh();
  const sh = cpu.fill(GOLDEN_HOUR, GOLDEN_HOUR.sunAzimuthDeg, GOLDEN_HOUR.sunElevationDeg, createSh());

  it('is brighter on the sun’s side than away from it, and bluer overhead and away than towards the sun', () => {
    const sun = at(sh, flat(GOLDEN_HOUR.sunAzimuthDeg));
    const away = at(sh, flat(GOLDEN_HOUR.sunAzimuthDeg, -1));
    const up = at(sh, [0, 1, 0]);
    expect(luminance(sun)).toBeGreaterThan(luminance(away) * 1.2);
    expect(up[2] / up[0]).toBeGreaterThan(away[2] / away[0]);
    expect(away[2] / away[0]).toBeGreaterThan(sun[2] / sun[0]);
    // The sky light keeps that, and is about 1 on average.
    const light = skyLightSh(sh, GOLDEN_HOUR.skyLightChroma, createSh());
    expect(luminance(at(light, flat(GOLDEN_HOUR.sunAzimuthDeg)))).toBeGreaterThan(luminance(at(light, flat(GOLDEN_HOUR.sunAzimuthDeg, -1))));
    const mean = DIRECTIONS.reduce((sum, d) => sum + luminance(at(light, d)), 0) / DIRECTIONS.length;
    expect(mean).toBeCloseTo(1, 1);
    for (const d of DIRECTIONS) for (const v of at(light, d)) expect(v).toBeGreaterThan(0.3);
  });

  it('follows the sun round: turned 180°, the bright side turns with it', () => {
    const turned = new CpuSkySh().fill(GOLDEN_HOUR, GOLDEN_HOUR.sunAzimuthDeg + 180, GOLDEN_HOUR.sunElevationDeg, createSh());
    expect(luminance(at(turned, flat(GOLDEN_HOUR.sunAzimuthDeg, -1)))).toBeGreaterThan(luminance(at(turned, flat(GOLDEN_HOUR.sunAzimuthDeg))) * 1.2);
  });

  it('is within 2% of the mean sky, per channel, of the SH from the full-size tables', () => {
    const inputs = skyViewInputs(GOLDEN_HOUR, Math.sin(GOLDEN_HOUR.sunElevationDeg * DEG));
    const view = createLut(ATMOSPHERE_SKY_VIEW_LUT.width, ATMOSPHERE_SKY_VIEW_LUT.height);
    fillSkyViewLut(inputs, view);
    const el = GOLDEN_HOUR.sunElevationDeg * DEG;
    const sun = flat(GOLDEN_HOUR.sunAzimuthDeg).map((v) => v * Math.cos(el)) as [number, number, number];
    sun[1] = Math.sin(el);
    const full = projectIrradianceSh((x, y, z, out) => lookupSky(view, [x, y, z], sun, out), IBL_SH_GRID, createSh());
    // Each channel's coefficients against that channel's mean (its band-0 term).
    for (let i = 0; i < sh.length; i++) expect(Math.abs(sh[i]! - full[i]!) / full[i % 3]!, `coefficient ${i}`).toBeLessThan(0.02);
  }, 20_000);
});

describe('SkyLight on the CPU (Low)', () => {
  // A renderer that cannot draw half-float targets: no capture, the CPU's SH.
  const renderer = { extensions: { has: () => false } } as unknown as WebGLRenderer;
  const sky = {} as Sky;

  it('projects the SH once at startup, then only when the sun moves, into the look’s shared uniform', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    const light = new SkyLight(look, sky, atmosphere);
    expect(light.envMap('high')).toBe(false);
    light.attach(renderer, 'low');
    expect(light.stats).toMatchObject({ mode: 'cpu', cpuFills: 1, faces: 0, pmrems: 0, pending: false, renderTargets: 0 });
    const material = createSurfaceMaterial(look, 'concrete');
    expect(material.uniforms.uSkySh).toBe(skyLightUniforms(look).uSkySh);
    const before = material.uniforms.uSkySh!.value.map((v: Vector3) => v.clone());
    for (let i = 0; i < 10; i++) light.update();
    expect(light.stats.cpuFills).toBe(1);
    // The sun on the other side: the sky light's bright side follows, in the same vectors.
    const vectors = material.uniforms.uSkySh!.value;
    atmosphere.setSun(GOLDEN_HOUR.sunAzimuthDeg + 180, GOLDEN_HOUR.sunElevationDeg);
    expect(light.stats.cpuFills).toBe(2);
    expect(material.uniforms.uSkySh!.value).toBe(vectors);
    const sunSide = (sh: readonly Vector3[]): number => {
      const [x, y, z] = flat(GOLDEN_HOUR.sunAzimuthDeg);
      return luminance(evalSkyLight(sh, x, y, z, [0, 0, 0]));
    };
    expect(sunSide(vectors)).toBeLessThan(sunSide(before));
    light.dispose();
    atmosphere.setSun(GOLDEN_HOUR.sunAzimuthDeg, GOLDEN_HOUR.sunElevationDeg);
    expect(light.stats.cpuFills).toBe(2);
  });

  it('refreshes only for a sun move of IBL_REFRESH_MIN_DEG or more since the light in force, or a new palette', () => {
    const look = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(look);
    const light = new SkyLight(look, sky, atmosphere);
    light.attach(renderer, 'low');
    const az = GOLDEN_HOUR.sunAzimuthDeg;
    const el = GOLDEN_HOUR.sunElevationDeg;
    // Creeping up by a tenth of the threshold a step: no refill until the sum reaches it.
    const step = IBL_REFRESH_MIN_DEG / 10;
    for (let i = 1; i <= 9; i++) atmosphere.setSun(az, el + i * step);
    expect(light.stats.cpuFills).toBe(1);
    atmosphere.setSun(az, el + 10.5 * step);
    expect(light.stats.cpuFills).toBe(2);
    // Measured from that light, not from the startup sun.
    atmosphere.setSun(az + 0.2, el + 10.5 * step);
    expect(light.stats.cpuFills).toBe(2);
    atmosphere.setSun(az + 1, el + 10.5 * step);
    expect(light.stats.cpuFills).toBe(3);
    // Low never has a refresh pending for a move of the sun.
    expect(light.stats.pending).toBe(false);
    // A palette put in force refills whatever its sun, a part of it a frame: the light in force holds till
    // the new one is whole.
    const sh = (): number[] => light.uniforms.uSkySh.value.flatMap((v) => v.toArray());
    const before = sh();
    applyPalette(look, SUMMER_DAY);
    atmosphere.setPalette(SUMMER_DAY);
    let frames = 0;
    for (; light.busy; frames++) {
      expect(light.stats).toMatchObject({ cpuFills: 3, pending: true });
      expect(sh()).toEqual(before);
      light.update();
    }
    expect(frames).toBe(8);
    expect(light.stats).toMatchObject({ cpuFills: 4, pending: false });
    // The same light as one made at that hour, to the last digit.
    const own = createLook(SUMMER_DAY);
    const fresh = new SkyLight(own, sky, new Atmosphere(own));
    fresh.attach(renderer, 'low');
    expect(sh()).toEqual(fresh.uniforms.uSkySh.value.flatMap((v) => v.toArray()));
    fresh.dispose();
    light.dispose();
  });

  it('lights a shadow side with the sky: bluer than the flat tint, cooler than the sunlight, white still white; the interior keeps its own', () => {
    const look = createLook(GOLDEN_HOUR);
    const base = new Color(0.8, 0.6, 0.4); // palette-guard: not a colour
    const sun = look.uniforms.uSunDir.value;
    const side = new Vector3(0, 1, 0).cross(sun).normalize();
    // The probe's shadow texel (debug.ts, probeSurface): N·L about −0.6, turned to the eye.
    const normal = sun.clone().multiplyScalar(-0.6).addScaledVector(side, 0.8).normalize();
    const geometry = { normal, view: side };
    const flatShadow = shadeSurface(look, 'plastic', base, geometry).color.clone();
    const light = new SkyLight(look, sky, new Atmosphere(look));
    light.attach(renderer, 'low');
    const skyShadow = shadeSurface(look, 'plastic', base, geometry).color.clone();
    expect(skyShadow.b / skyShadow.r).toBeGreaterThan((flatShadow.b / flatShadow.r) * 1.1);
    expect(Math.max(skyShadow.r, skyShadow.g, skyShadow.b)).toBeGreaterThan(0.1);
    // Cooler than the same surface in the sun, by much, though a warm surface stays warm.
    const sunny = { normal: sun.clone(), view: side };
    const sunlit = shadeSurface(look, 'plastic', base, sunny).color.clone();
    expect(skyShadow.b / skyShadow.r).toBeGreaterThan((sunlit.b / sunlit.r) * 2);
    // White in the shade is a cool white, not a violet thing (#128): the tint and the sky's own
    // colour are both blue, and what counts is their product. It was 49 when white read as violet;
    // half of that is the most it may be.
    const white = shadeSurface(look, 'plastic', new Color(NEUTRAL_ALBEDO), geometry).color;
    const [, a, b] = labOf(mapRgb(white, linearToSrgb));
    expect(Math.hypot(a, b)).toBeLessThan(24);
    expect(b).toBeLessThan(-5);
    // A light of its own ignores the sky.
    const own = { uSunColor: look.uniforms.uSunColor, uShadowTint: look.uniforms.uShadowTint, uAmbient: look.uniforms.uAmbient };
    light.dispose();
    const ownBefore = shadeSurface(createLook(GOLDEN_HOUR), 'plastic', base, geometry, { lightColors: own }).color;
    expect(shadeSurface(look, 'plastic', base, geometry, { lightColors: own }).color.equals(ownBefore)).toBe(true);
  });
});

describe('SkyLight on the GPU, as the clouds drift', () => {
  it('captures them again once they have slid IBL_REFRESH_DRIFT_DEG on, one face a frame, and not before', () => {
    const look = createLook(GOLDEN_HOUR);
    const sky = { drift: 0 };
    const light = new SkyLight(look, sky as Sky, new Atmosphere(look));
    // A GPU that only counts, with a light made at a drift of 0.
    const faces: number[] = [];
    let filtered = 0;
    const gpu = { captureFace: (_: unknown, __: unknown, face: number) => faces.push(face), filter: () => filtered++, pmrem: null };
    Object.assign(light, { renderer: {}, gpu, onGpu: true, madeDrift: 0 });
    const frames = (n: number): void => {
      for (let i = 0; i < n; i++) light.update();
    };
    sky.drift = IBL_REFRESH_DRIFT_DEG * 0.99;
    frames(100);
    expect(faces).toEqual([]);
    sky.drift = IBL_REFRESH_DRIFT_DEG * 1.01;
    frames(1);
    expect(faces).toEqual([0]);
    frames(5);
    expect([faces, filtered]).toEqual([[0, 1, 2, 3, 4, 5], 0]);
    frames(1);
    expect(filtered).toBe(1);
    // Measured from the new light: nothing until as far again.
    sky.drift = IBL_REFRESH_DRIFT_DEG * 1.9;
    frames(100);
    expect([faces.length, filtered]).toEqual([6, 1]);
    sky.drift = IBL_REFRESH_DRIFT_DEG * 2.1;
    frames(100);
    expect([faces.length, filtered]).toEqual([12, 2]);
  });
});

describe('the PMREM', () => {
  it('is filtered at the capture’s own size, through three’s private size setter, which three would floor at 256', () => {
    const size = (generator: PMREMGenerator, face: number): number => {
      const g = generator as unknown as { _setSize(size: number): void; _cubeSize: number };
      g._setSize(face);
      return g._cubeSize;
    };
    // three's own: what SizedPmremGenerator overrides (a rename in an upgrade fails here).
    expect(typeof (PMREMGenerator.prototype as unknown as { _setSize?: unknown })._setSize).toBe('function');
    const renderer = {} as WebGLRenderer;
    expect(size(new PMREMGenerator(renderer), 64)).toBe(256);
    const sized = new SizedPmremGenerator(renderer);
    expect([64, 128, 256, 100, 4].map((face) => size(sized, face))).toEqual([64, 128, 256, 64, 16]);
    // three's own copy of the cube and its box, which the sky light frees on Low (a rename fails here).
    const three = new PMREMGenerator(renderer);
    expect(three).toHaveProperty('_sourceTarget', null);
    expect((three as unknown as { _boxMesh: { geometry: unknown } })._boxMesh.geometry).toBeDefined();
    expect(sized.sourceTarget).toBeNull();
    sized.freeGpuData();
    expect(sized.sourceTarget).toBeNull();
  });
});

describe('the surfaces’ environment per preset', () => {
  it('reads the PMREM and the GPU’s SH only where the preset has a PMREM and the GPU draws it', () => {
    const look = createLook(GOLDEN_HOUR);
    const material = createSurfaceMaterial(look, 'concrete');
    const defines = (): string[] => Object.keys(material.defines).filter((k) => /ENV|SKY_LIGHT/.test(k)).sort();
    expect(surfaceEnv(look)).toBe('flat');
    expect(defines()).toEqual([]);
    setSurfaceQuality(look, 'high', true);
    expect(surfaceEnv(look)).toBe('map');
    expect(defines()).toEqual(['SKY_LIGHT_MAP', 'SURFACE_ENV_MAP']);
    expect(material.uniforms.uEnvMap).toBe(skyLightUniforms(look).uEnvMap);
    expect(material.uniforms.uSkyShMap).toBe(skyLightUniforms(look).uSkyShMap);
    // No half-float targets: the analytic sky and the CPU's SH.
    setSurfaceQuality(look, 'medium', false);
    expect(defines()).toEqual(['SURFACE_ENV_SPECULAR']);
    setSurfaceQuality(look, 'low', true);
    expect(defines()).toEqual([]);
  });
});
