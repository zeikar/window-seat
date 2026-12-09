import { Color, Vector3, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import {
  AERIAL_START_M,
  ATMOSPHERE_MULTI_SCATTERING_LUT,
  ATMOSPHERE_SKY_VIEW_LUT,
  ATMOSPHERE_TRANSMITTANCE_LUT,
  ATMOSPHERE_VIEW_ALTITUDE_KM,
  CAMERA_HEIGHT,
  RIDGE_FOG_STEPS,
  RIDGE_FOOT_HAZE_M,
  RIDGE_FOOT_HEIGHT,
  RIDGE_LAYERS,
} from '../../config';
import { ALBEDO, GOLDEN_HOUR, VILLAGE, WATERSIDE, type Palette } from '../../palette';
import { getBakedTextures } from '../bake';
import { createOutlineMaterial, createSurfaceMaterial, shadeSurface } from '../surface';
import { applyPalette, createLook, sunDirection, type Look } from '../toon';
import { createWatersideMaterial } from '../watersideMaterial';
import { createGroundMaterial, createRidgeMaterial } from '../worldMaterials';
import {
  AERIAL_GLSL,
  applyAtmosphere,
  atmosphereBlend,
  atmosphereDepth,
  heightFogDensity,
  ridgeDepth,
  ridgeFogDepth,
  ridgeFootHeight,
} from './aerial';
import {
  airExtinction,
  atmosphereModel,
  createLut,
  fillMultiScatteringLut,
  fillSkyViewLut,
  fillTransmittanceLut,
  lookupSky,
  luminance,
  skyViewInputs,
  type Lut,
  type Rgb,
} from './skyRadiance';

// Aerial perspective and height fog (#53): the CPU mirror of the shared chunk (aerial.ts), the
// issue's criteria on it, the chunk pinned to the mirror, and every material of the world drawn
// through it.

/** The golden-hour sky view, filled on the CPU as the fallback fills it. */
function goldenHourSky(): Lut {
  const inputs = skyViewInputs(GOLDEN_HOUR, Math.sin((GOLDEN_HOUR.sunElevationDeg * Math.PI) / 180));
  const trans = createLut(ATMOSPHERE_TRANSMITTANCE_LUT.width, ATMOSPHERE_TRANSMITTANCE_LUT.height);
  const ms = createLut(ATMOSPHERE_MULTI_SCATTERING_LUT.width, ATMOSPHERE_MULTI_SCATTERING_LUT.height);
  const lut = createLut(ATMOSPHERE_SKY_VIEW_LUT.width, ATMOSPHERE_SKY_VIEW_LUT.height);
  fillTransmittanceLut(inputs.model, trans);
  fillMultiScatteringLut(inputs.model, trans, ms);
  return fillSkyViewLut(inputs, trans, ms, lut);
}

/** The sky at the horizon, `azimuthDeg` from the camera's starting view (-z), towards +x. */
function horizonSky(lut: Lut, azimuthDeg: number): Rgb {
  const a = (azimuthDeg * Math.PI) / 180;
  const sun = sunDirection(GOLDEN_HOUR, new Vector3());
  return lookupSky(lut, [Math.sin(a), 0, -Math.cos(a)], [sun.x, sun.y, sun.z], [0, 0, 0]);
}

const rgb = (c: Color): Rgb => [c.r, c.g, c.b];
const distance = (a: Readonly<Rgb>, b: Readonly<Rgb>): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Surfaces of the scene as the golden-hour sun shades them, lit and in shadow (linear). */
function shadedSurfaces(look: Look): Rgb[] {
  const sun = look.uniforms.uSunDir.value;
  const view = new Vector3(0, 0, 1);
  const lit = new Vector3(sun.x, 0, sun.z).normalize().add(new Vector3(0, 0, 1)).normalize();
  const away = new Vector3(-sun.x, 0, 1).normalize();
  const out: Rgb[] = [];
  for (const [surface, albedo] of [
    ['grass', ALBEDO.grass[1]],
    ['concrete', ALBEDO.concrete[1]],
    ['plaster', VILLAGE.plaster[1]],
    ['kawara', VILLAGE.kawara[1]],
  ] as const) {
    for (const normal of [lit, away, new Vector3(0, 1, 0)]) {
      out.push(rgb(shadeSurface(look, surface, new Color(albedo), { normal, view }).color));
    }
  }
  return out;
}

describe('aerial perspective and height fog', () => {
  const look = createLook(GOLDEN_HOUR);
  const sky = goldenHourSky();

  it('leaves a surface at 0 m (and anywhere within AERIAL_START_M) unchanged', () => {
    const color: Rgb = [0.12, 0.34, 0.05];
    const s = horizonSky(sky, 0);
    for (const dist of [0, 1, 10, AERIAL_START_M]) {
      expect(applyAtmosphere(look, color, s, 0, dist, [0, 0, 0])).toEqual(color);
      expect(atmosphereDepth(look, 0, dist, [1, 1, 1])).toEqual([0, 0, 0]);
    }
  });

  it('at 3 km takes a surface to within 10% of the horizon sky radiance, everywhere across the window and towards the sun', () => {
    // A point on the ground 3 km out: just below the eye's level.
    const dist = 3000;
    const dirY = -CAMERA_HEIGHT / dist;
    const out: Rgb = [0, 0, 0];
    for (const azimuth of [-40, -20, 0, 20, 40, 60, 120, 180]) {
      const s = horizonSky(sky, azimuth);
      for (const color of shadedSurfaces(look)) {
        applyAtmosphere(look, color, s, dirY, dist, out);
        const where = `azimuth ${azimuth}: ${color.map((c) => c.toFixed(3))} → ${out.map((c) => c.toFixed(3))}, sky ${s.map((c) => c.toFixed(3))}`;
        expect(distance(out, s) / Math.hypot(...s), where).toBeLessThanOrEqual(0.1);
        // And no nearer than that at a tenth of the way.
        const near = applyAtmosphere(look, color, s, dirY, dist / 10, [0, 0, 0]);
        expect(distance(near, s), where).toBeGreaterThan(distance(out, s));
      }
    }
  });

  it('fades more with distance, never past the palette’s fogMax, and reddens what it lets through', () => {
    const depth: Rgb = [0, 0, 0];
    let last = 0;
    for (const dist of [AERIAL_START_M + 10, 300, 1000, 3000, 10_000]) {
      atmosphereDepth(look, 0, dist, depth);
      expect(depth[0]).toBeGreaterThan(last);
      last = depth[0];
      // The air takes more blue than red (Rayleigh), so what is left of the surface reddens.
      expect(depth[2]).toBeGreaterThan(depth[0]);
    }
    // Far beyond any scenery the fade stops at fogMax: a silhouette never melts into the sky.
    const black: Rgb = [0, 0, 0];
    const s = horizonSky(sky, 60);
    const far = applyAtmosphere(look, black, s, 0, 50_000, [0, 0, 0]);
    for (let c = 0; c < 3; c++) expect(far[c]).toBeCloseTo(s[c]! * GOLDEN_HOUR.fogMax, 9);
    expect(GOLDEN_HOUR.fogMax).toBeLessThan(1);
  });

  it('has fog that thins with height: a raised eye and a climbing view see less of it', () => {
    let last = Infinity;
    for (const height of [0, 10, 50, 100, 200, 400]) {
      const density = heightFogDensity(look, height);
      expect(density).toBeLessThan(last);
      last = density;
    }
    expect(heightFogDensity(look, 0)).toBeCloseTo(GOLDEN_HOUR.fogDensity / 1000, 12);
    expect(heightFogDensity(look, 1 / GOLDEN_HOUR.fogFalloff)).toBeCloseTo(GOLDEN_HOUR.fogDensity / 1000 / Math.E, 12);
    const level = atmosphereDepth(look, 0, 2000, [0, 0, 0])[1];
    // Over the same 2 km, to points ever higher up a mountainside: less and less haze.
    let previous = level;
    for (const rise of [20, 100, 300]) {
      const up = atmosphereDepth(look, rise / 2000, 2000, [0, 0, 0])[1];
      expect(up).toBeLessThan(previous);
      previous = up;
    }
    // From an eye 100 m up, looking level, less than from the carriage.
    expect(atmosphereDepth(look, 0, 2000, [0, 0, 0], 100)[1]).toBeLessThan(level);
    // The closed form is the integral: a midpoint sum along the ray agrees.
    const dirY = 0.12;
    const dist = 2500;
    const steps = 20_000;
    const d = dist - AERIAL_START_M;
    let sum = 0;
    for (let i = 0; i < steps; i++) {
      const t = ((i + 0.5) / steps) * d;
      sum += heightFogDensity(look, CAMERA_HEIGHT + dirY * (AERIAL_START_M + t)) * (d / steps);
    }
    const air = look.uniforms.uAerialExtinction.value.y * d;
    expect(atmosphereDepth(look, dirY, dist, [0, 0, 0])[1] - air).toBeCloseTo(sum, 6);
  });

  it('takes the air from the palette’s atmosphere and the haze from the palette, in place', () => {
    const own = createLook(GOLDEN_HOUR);
    const extinction = own.uniforms.uAerialExtinction.value;
    const physical = airExtinction(atmosphereModel(GOLDEN_HOUR), ATMOSPHERE_VIEW_ALTITUDE_KM, [0, 0, 0]);
    expect(extinction.toArray()).toEqual(physical.map((e) => e / 1000));
    const hazier: Palette = { ...GOLDEN_HOUR, mieScale: 4, fogDensity: 1.5, fogFalloff: 0.02, fogMax: 0.8 };
    applyPalette(own, hazier);
    expect(own.uniforms.uAerialExtinction.value).toBe(extinction);
    expect(extinction.x).toBeGreaterThan(physical[0] / 1000);
    expect(own.uniforms.uFogDensity.value).toBe(1.5 / 1000);
    expect(own.uniforms.uFogFalloff.value).toBe(0.02);
    expect(own.uniforms.uFogMax.value).toBe(0.8);
  });

  it('steps the far ridges: one optical depth per layer, from RIDGE_FOG_STEPS, with the haze gathering at each foot', () => {
    expect(RIDGE_FOG_STEPS).toHaveLength(RIDGE_LAYERS.length);
    for (let i = 0; i < RIDGE_LAYERS.length; i++) {
      // Its step is the fade its own depth gives.
      expect(1 - Math.exp(-ridgeFogDepth(i))).toBeCloseTo(RIDGE_FOG_STEPS[i]!, 12);
      if (i > 0) expect(ridgeFogDepth(i)).toBeGreaterThan(ridgeFogDepth(i - 1));
      // Hazier at the foot than at the crest; and a farther layer is hazier than a nearer one at
      // the same height.
      const { minHeight, maxHeight } = RIDGE_LAYERS[i]!;
      expect(ridgeDepth(look, i, 0)).toBeGreaterThan(ridgeDepth(look, i, maxHeight));
      expect(ridgeDepth(look, i, 0) - ridgeFogDepth(i)).toBeCloseTo(heightFogDensity(look, 0) * RIDGE_FOOT_HAZE_M, 12);
      // Thinned by e³ at RIDGE_FOOT_HEIGHT of its range.
      const foot = minHeight + (maxHeight - minHeight) * RIDGE_FOOT_HEIGHT;
      expect(ridgeDepth(look, i, foot) - ridgeFogDepth(i)).toBeCloseTo(heightFogDensity(look, 0) * RIDGE_FOOT_HAZE_M * Math.exp(-3), 12);
      if (i > 0) expect(ridgeDepth(look, i, minHeight)).toBeGreaterThan(ridgeDepth(look, i - 1, minHeight));
    }
    // Through the atmosphere, each layer's body (the shadow-tinted ridge colour) brightens from
    // near to far at a crest against the same sky, never past fogMax of the way to it.
    const s = horizonSky(sky, 0);
    const body = (layer: number): Rgb => {
      const c = new Color(ALBEDO.ridge[layer]);
      const u = look.uniforms;
      return [0, 1, 2].map((k) => {
        const ch = (['r', 'g', 'b'] as const)[k]!;
        return c[ch] * (u.uShadowTint.value[ch] + u.uAmbient.value[ch]) * 1.3;
      }) as Rgb;
    };
    let last = -1;
    for (let i = 0; i < RIDGE_LAYERS.length; i++) {
      const tau = ridgeDepth(look, i, RIDGE_LAYERS[i]!.maxHeight);
      const seen = atmosphereBlend(look, body(i), s, [tau, tau, tau], [0, 0, 0]);
      expect(luminance(seen)).toBeGreaterThan(last);
      expect(luminance(seen)).toBeLessThan(luminance(s));
      last = luminance(seen);
    }
  });
});

/** Comments and layout out, so a shader's source compares by its tokens. */
const normaliseGlsl = (glsl: string): string =>
  glsl
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([(){};,=*+\-/<>?:])\s*/g, '$1')
    .trim();

/*
 * The chunk's formulas, pinned term by term to the CPU mirror above: a change to either side
 * alone fails here. Change both together, and this pin with them. Each line names its twin.
 */
const PINNED_AERIAL = /* glsl */ `
vec3 atmosphereDepth(vec3 dir, float dist) {                  // atmosphereDepth
  float d = max(dist - ${AERIAL_START_M.toFixed(4)}, 0.0);
  float h = cameraPosition.y + ${CAMERA_HEIGHT.toFixed(4)} + dir.y * ${AERIAL_START_M.toFixed(4)};
  float k = uFogFalloff * dir.y * d;
  float climb = abs(k) < 1e-3 ? 1.0 - 0.5 * k : (1.0 - exp(-k)) / k;
  float fog = uFogDensity * exp(-uFogFalloff * h) * climb * d;
  return uAerialExtinction * d + fog;
}
vec3 atmosphereBlend(vec3 color, vec3 dir, vec3 depth) {      // atmosphereBlend
  vec3 fade = min(1.0 - exp(-depth), vec3(uFogMax));
  return color + (skyView(vec3(dir.x, max(dir.y, 0.0), dir.z)) - color) * fade;
}
vec3 applyAtmosphere(vec3 color, vec3 dir, float dist) {      // applyAtmosphere
  if (dist <= ${AERIAL_START_M.toFixed(4)}) return color;
  return atmosphereBlend(color, dir, atmosphereDepth(dir, dist));
}
`;

describe('the shared chunk', () => {
  it('is the CPU mirror’s formulas', () => {
    expect(normaliseGlsl(AERIAL_GLSL)).toContain(normaliseGlsl(PINNED_AERIAL));
  });

  it('is how every material of the world sees the atmosphere: no fog colour, no fade by distance alone', () => {
    const look = createLook(GOLDEN_HOUR);
    const textures = getBakedTextures();
    const materials: [string, ShaderMaterial, string][] = [
      ['surface', createSurfaceMaterial(look, 'concrete'), 'surfaceAerial(color, vWorld)'],
      ['outline', createOutlineMaterial(look, ALBEDO.concrete[0]), 'applyAtmosphereAt(color, vWorld)'],
      ['ground', createGroundMaterial(look, textures.paddyWater, textures.grass), 'applyAtmosphereAt(color, vWorld)'],
      [
        'waterside',
        createWatersideMaterial(look, textures, { water: WATERSIDE.riverWater, waterTile: 4, mirror: [0.2, 0.9], glint: 0, surf: false }),
        'applyAtmosphereAt(color, vWorld)',
      ],
      ['ridge', createRidgeMaterial(look), 'atmosphereBlend(color, dir, vec3(fogDepth + foot))'],
    ];
    for (const [name, material, call] of materials) {
      const glsl = normaliseGlsl(material.fragmentShader);
      expect(glsl, name).toContain(normaliseGlsl(PINNED_AERIAL));
      expect(glsl, name).toContain(normaliseGlsl(call));
      expect(material.fragmentShader, name).not.toMatch(/uFogColor|uFogNear|uFogFar|\baerial\(/);
      // The look's shared uniforms, the sky view among them: no texture of its own.
      for (const uniform of ['uAerialExtinction', 'uFogDensity', 'uFogFalloff', 'uFogMax', 'uSkyViewLut', 'uSunFlat']) {
        expect(material.uniforms[uniform], `${name} ${uniform}`).toBe(look.uniforms[uniform]);
      }
    }
    // The ridges' depths are their steps', their foot haze the palette's height fog.
    const ridge = materials[4]![1];
    expect(ridge.uniforms.uFogDepth!.value).toEqual(RIDGE_LAYERS.map((_, i) => ridgeFogDepth(i)));
    expect(ridge.uniforms.uFootHeight!.value).toEqual(RIDGE_LAYERS.map((_, i) => ridgeFootHeight(i)));
    expect(normaliseGlsl(ridge.fragmentShader)).toContain(
      normaliseGlsl(`float foot = uFogDensity * ${RIDGE_FOOT_HAZE_M.toFixed(1)} * exp(-3.0 * max(vHeight, 0.0) / footHeight);`),
    );
  });
});
