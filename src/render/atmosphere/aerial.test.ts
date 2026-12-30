import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Color, Mesh, Vector3, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import {
  AERIAL_START_M,
  ATMOSPHERE_SKY_VIEW_LUT,
  ATMOSPHERE_VIEW_ALTITUDE_KM,
  CAMERA_HEIGHT,
  LAND_MIST, RAIN_MIST,
  RIDGE_CLEAR,
  RIDGE_FOG_STEPS,
  RIDGE_FOOT_HAZE_M,
  RIDGE_FOOT_HEIGHT,
  RIDGE_LAYERS,
  RIDGE_SKY_LIFT,
} from '../../config';
import { ALBEDO, DUSK, GOLDEN_HOUR, NIGHT, RAINY_DAY, RAINY_DUSK, RAINY_GOLDEN, RAINY_NIGHT, SUMMER_DAY, VILLAGE, type Palette } from '../../palette';
import { getBakedTextures } from '../bake';
import { createOutlineMaterial, createSurfaceMaterial, shadeSurface } from '../surface';
import { applyPalette, createLook, sunDirection, type Look } from '../toon';
import { setTreeQuality } from '../forests';
import { setGrassQuality } from '../vegetation/grass';
import { createWatersideMaterial } from '../watersideMaterial';
import { World } from '../World';
import { createGroundMaterial, createRidgeMaterial } from '../worldMaterials';
import {
  AERIAL_GLSL,
  aerialSky,
  applyAtmosphere,
  atmosphereBlend,
  atmosphereThrough,
  fogClimb,
  heightFogDensity,
  mistBank,
  ridgeDepth,
  ridgeFogDepth,
  ridgeFootHeight,
  ridgeHead,
  ridgeMistTop,
} from './aerial';
import { AERIAL_SKY_TERMS, AerialSkyFit, Atmosphere, atmosphereUniforms } from './luts';
import {
  airExtinction,
  airOf,
  createLut,
  fillSkyViewLut,
  lookupSky,
  luminance,
  skyViewInputs,
  skyViewRadiance,
  type Lut,
  type Rgb,
} from './skyRadiance';

// Aerial perspective and height fog (#53): the CPU mirror of the shared chunk (aerial.ts), the
// issue's criteria on it, the chunk pinned to the mirror, and every material of the world drawn
// through it.

/** The golden-hour sky view, filled on the CPU as the fallback fills it. */
function goldenHourSky(): Lut {
  const inputs = skyViewInputs(GOLDEN_HOUR, Math.sin((GOLDEN_HOUR.sunElevationDeg * Math.PI) / 180));
  const lut = createLut(ATMOSPHERE_SKY_VIEW_LUT.width, ATMOSPHERE_SKY_VIEW_LUT.height);
  return fillSkyViewLut(inputs, lut);
}

/** The sky at the horizon (or a sine `up` above it), `azimuthDeg` from the camera's starting view (-z), towards +x. */
function horizonSky(lut: Lut, azimuthDeg: number, up = 0): Rgb {
  const a = (azimuthDeg * Math.PI) / 180;
  const flat = Math.sqrt(1 - up * up);
  const sun = sunDirection(GOLDEN_HOUR, new Vector3());
  return lookupSky(lut, [Math.sin(a) * flat, up, -Math.cos(a) * flat], [sun.x, sun.y, sun.z], [0, 0, 0]);
}

/** The cosine between an azimuth (degrees from the starting view, towards +x) and the golden-hour sun's. */
const sunwardAt = (azimuthDeg: number): number => Math.cos(((azimuthDeg - GOLDEN_HOUR.sunAzimuthDeg) * Math.PI) / 180);

/** The golden hour's in-scattered light, as the Atmosphere fits it. */
function goldenHourFit(): Vector3[] {
  const inputs = skyViewInputs(GOLDEN_HOUR, Math.sin((GOLDEN_HOUR.sunElevationDeg * Math.PI) / 180));
  const fit = new AerialSkyFit();
  const out = Array.from({ length: AERIAL_SKY_TERMS }, () => new Vector3());
  fit.fit(inputs, out);
  return out;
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
  const fit = goldenHourFit();
  /** The share (0–1) of the way to the sky's light a point fades (green). */
  const fade = (rise: number, dist: number): number => 1 - atmosphereThrough(look, rise, dist, [0, 0, 0])[1];

  it('leaves a surface at 0 m (and anywhere within AERIAL_START_M: the carriage, the fence and the poles) unchanged', () => {
    const color: Rgb = [0.12, 0.34, 0.05];
    for (const dist of [0, 1, 10, AERIAL_START_M]) {
      expect(applyAtmosphere(look, fit, color, 1, 0, dist, [0, 0, 0])).toEqual(color);
      expect(atmosphereThrough(look, 0, dist, [0, 0, 0])).toEqual([1, 1, 1]);
    }
    // And no jump where it starts: a metre on, under half a percent.
    expect(fade(0, AERIAL_START_M + 1)).toBeLessThan(0.005);
  });

  it('at 3 km takes a surface to within 10% of the horizon sky radiance, everywhere across the window and towards the sun', () => {
    // A point on the ground 3 km out: just below the eye's level.
    const dist = 3000;
    const out: Rgb = [0, 0, 0];
    for (const azimuth of [-40, -20, 0, 20, 40, 60, 120, 180]) {
      const s = horizonSky(sky, azimuth);
      for (const color of shadedSurfaces(look)) {
        applyAtmosphere(look, fit, color, sunwardAt(azimuth), -CAMERA_HEIGHT, dist, out);
        const where = `azimuth ${azimuth}: ${color.map((c) => c.toFixed(3))} → ${out.map((c) => c.toFixed(3))}, sky ${s.map((c) => c.toFixed(3))}`;
        expect(distance(out, s) / Math.hypot(...s), where).toBeLessThanOrEqual(0.1);
        // And no nearer than that at a tenth of the way.
        const near = applyAtmosphere(look, fit, color, sunwardAt(azimuth), -CAMERA_HEIGHT, dist / 10, [0, 0, 0]);
        expect(distance(near, s), where).toBeGreaterThan(distance(out, s));
      }
    }
  });

  it('steps the middle band back: houses at 30, 70 and 120 m each clearly hazier than the one before, the nearest still crisp', () => {
    // The ground floor (just below the eye) and the eaves of a two-storey house.
    for (const [rise, name] of [[-1.5, 'ground floor'], [4, 'eaves']] as const) {
      const [first, middle, last] = [30, 70, 120].map((dist) => fade(rise, dist)) as [number, number, number];
      const where = `${name}: ${[first, middle, last].map((x) => `${(100 * x).toFixed(1)}%`).join(', ')}`;
      // Crisp, not clear.
      expect(first, where).toBeGreaterThan(0.01);
      expect(first, where).toBeLessThan(0.06);
      // Each step some four percent of the way to the sky, seen as a step of depth, and no milky veil over the near land (#303):
      // what is far steps back by its ridges and the mist between them.
      expect(middle - first, where).toBeGreaterThan(0.035);
      expect(last - middle, where).toBeGreaterThan(0.035);
      // A house at 120 m keeps five sixths of its own light.
      expect(last, where).toBeLessThan(0.17);
    }
    // On screen: the contrast between a lit wall and a shaded roof, as displayed (sRGB), falls
    // at each step, by at least a tenth of what it was in all.
    const surfaces = shadedSurfaces(look);
    const wall = surfaces[6]!;
    const roof = surfaces[10]!;
    const seen = (color: Rgb, dist: number): number => {
      const [r, g, b] = applyAtmosphere(look, fit, color, sunwardAt(0), 0, dist, [0, 0, 0]);
      return Math.max(luminance([r, g, b]), 0) ** (1 / 2.2);
    };
    const contrast = [10, 30, 70, 120].map((dist) => seen(wall, dist) - seen(roof, dist));
    expect(contrast[0]).toBeGreaterThan(0.2);
    for (let i = 1; i < contrast.length; i++) expect(contrast[i], contrast.join(', ')).toBeLessThan(contrast[i - 1]!);
    expect(contrast[3]! / contrast[0]!, contrast.join(', ')).toBeLessThan(0.9);
  });

  it('scatters in the horizon’s own light where it is thick, and in the hour’s chosen haze where thin: warm towards the sun, blue away from it, never grey', () => {
    for (const azimuth of [-40, -20, 0, 20, 40, 60, 120, 180]) {
      const s = horizonSky(sky, azimuth, 0);
      const fitted = aerialSky(fit, sunwardAt(azimuth), 0, [0, 0, 0]);
      const where = `azimuth ${azimuth}: ${fitted.map((c) => c.toFixed(3))}, sky ${s.map((c) => c.toFixed(3))}`;
      expect(distance(fitted, s) / Math.hypot(...s), where).toBeLessThan(0.14);
      // The palette's two hazes, by the squared cosine from the sun, exactly.
      const toSun = Math.max(sunwardAt(azimuth), 0) ** 2;
      const away = new Color(GOLDEN_HOUR.hazeAway).toArray();
      const near = new Color(GOLDEN_HOUR.hazeSunward).toArray();
      const thin = aerialSky(fit, sunwardAt(azimuth), 1, [0, 0, 0]);
      for (let c = 0; c < 3; c++) expect(thin[c], `azimuth ${azimuth}, channel ${c}`).toBeCloseTo(away[c]! + (near[c]! - away[c]!) * toSun, 9);
      // What a middle-band surface takes in (lift 0.8) has a hue: its channels are far apart.
      const haze = aerialSky(fit, sunwardAt(azimuth), 0.8, [0, 0, 0]);
      expect(Math.max(...haze) / Math.min(...haze), `azimuth ${azimuth}`).toBeGreaterThan(1.4);
    }
    // The window spans about ±40°; the sun lies beyond its right edge.
    const right = aerialSky(fit, sunwardAt(40), 0.8, [0, 0, 0]);
    const left = aerialSky(fit, sunwardAt(-40), 0.8, [0, 0, 0]);
    expect(right[0]).toBeGreaterThan(right[2] * 1.5);
    expect(right[0] / right[2]).toBeGreaterThan((left[0] / left[2]) * 1.2);
    // Away from the sun the blue is over the green.
    expect(left[2]).toBeGreaterThan(left[1]);
  });

  it('fades more with distance, never past the palette’s fogMax, and reddens what it lets through', () => {
    const through: Rgb = [0, 0, 0];
    let last = 1;
    for (const dist of [AERIAL_START_M + 10, 300, 1000, 3000, 10_000]) {
      atmosphereThrough(look, 0, dist, through);
      expect(through[0]).toBeLessThan(last);
      last = through[0];
      // The air takes more blue than red (Rayleigh), so what is left of the surface reddens.
      expect(through[2]).toBeLessThan(through[0]);
      expect(through[2]).toBeGreaterThan(0);
    }
    // Far beyond any scenery the fade stops at fogMax: a silhouette never melts into the sky.
    const s = aerialSky(fit, 1, 0, [0, 0, 0]);
    const far = applyAtmosphere(look, fit, [0, 0, 0], 1, 0, 50_000, [0, 0, 0]);
    for (let c = 0; c < 3; c++) expect(far[c]).toBeCloseTo(s[c]! * GOLDEN_HOUR.fogMax, 9);
    expect(GOLDEN_HOUR.fogMax).toBeLessThan(1);
  });

  it('has fog that thins with height: a climbing view sees less of it', () => {
    let last = Infinity;
    for (const height of [0, 10, 50, 100, 200, 400]) {
      const density = heightFogDensity(look, height);
      expect(density).toBeLessThan(last);
      last = density;
    }
    expect(heightFogDensity(look, 0)).toBeCloseTo(GOLDEN_HOUR.fogDensity / 1000, 12);
    expect(heightFogDensity(look, 1 / GOLDEN_HOUR.fogFalloff)).toBeCloseTo(GOLDEN_HOUR.fogDensity / 1000 / Math.E, 12);
    // Over the same distance, to points ever higher (a tree's top, up a mountainside): less and less haze.
    let previous = fade(0, 300);
    for (const rise of [5, 20, 100, 300]) {
      const up = fade(rise, 300);
      expect(up).toBeLessThan(previous);
      previous = up;
    }
    // Down to the ground, below the eye, more than level.
    expect(fade(-CAMERA_HEIGHT, 300)).toBeGreaterThan(fade(0, 300));
    // The climb is the density's mean along the ray, over the eye's: a midpoint sum agrees,
    // within 1% over the middle band's heights and 10% up a hill of 80 m.
    for (const [rise, tolerance] of [[-CAMERA_HEIGHT, 0.01], [0, 1e-9], [6, 0.01], [30, 0.01], [80, 0.1]] as const) {
      const steps = 20_000;
      let sum = 0;
      for (let i = 0; i < steps; i++) sum += heightFogDensity(look, CAMERA_HEIGHT + ((i + 0.5) / steps) * rise) / steps;
      const mean = sum / heightFogDensity(look, CAMERA_HEIGHT);
      expect(Math.abs(fogClimb(look, rise) / mean - 1), `rise ${rise}`).toBeLessThanOrEqual(tolerance);
    }
  });

  it('takes the air from the palette’s atmosphere and the haze from the palette, in place', () => {
    const own = createLook(GOLDEN_HOUR);
    const extinction = own.uniforms.uAerialExtinction.value;
    const physical = airExtinction(airOf(GOLDEN_HOUR), ATMOSPHERE_VIEW_ALTITUDE_KM, [0, 0, 0]);
    expect(extinction.toArray()).toEqual(physical.map((e) => e / 1000));
    const hazier: Palette = { ...GOLDEN_HOUR, mieScale: 4, fogDensity: 1.5, fogFalloff: 0.02, fogMax: 0.8 };
    applyPalette(own, hazier);
    expect(own.uniforms.uAerialExtinction.value).toBe(extinction);
    expect(extinction.x).toBeGreaterThan(physical[0] / 1000);
    // At the eye's height.
    expect(own.uniforms.uFogDensity.value).toBeCloseTo((1.5 / 1000) * Math.exp(-0.02 * CAMERA_HEIGHT), 12);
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
      expect(ridgeDepth(look, i, 0) - ridgeFogDepth(i)).toBeCloseTo(heightFogDensity(look, CAMERA_HEIGHT) * RIDGE_FOOT_HAZE_M, 12);
      // Thinned by e³ at RIDGE_FOOT_HEIGHT of its range.
      const foot = minHeight + (maxHeight - minHeight) * RIDGE_FOOT_HEIGHT;
      expect(ridgeDepth(look, i, foot) - ridgeFogDepth(i)).toBeCloseTo(heightFogDensity(look, CAMERA_HEIGHT) * RIDGE_FOOT_HAZE_M * Math.exp(-3), 12);
      if (i > 0) expect(ridgeDepth(look, i, minHeight)).toBeGreaterThan(ridgeDepth(look, i - 1, minHeight));
    }
    // Through the atmosphere, each layer's body (the ridge as painted, away from the sun) brightens from
    // near to far at a crest against the same sky, never past fogMax of the way to it.
    const s = aerialSky(fit, sunwardAt(0), RIDGE_SKY_LIFT, [0, 0, 0]);
    const body = (layer: number): Rgb => new Color(GOLDEN_HOUR.ridge[layer]).toArray() as Rgb;
    let last = -1;
    for (let i = 0; i < RIDGE_LAYERS.length; i++) {
      const tau = ridgeDepth(look, i, RIDGE_LAYERS[i]!.maxHeight);
      const through = Math.exp(-tau);
      const seen = atmosphereBlend(look, body(i), s, [through, through, through], [0, 0, 0]);
      expect(luminance(seen)).toBeGreaterThan(last);
      expect(luminance(seen)).toBeLessThan(luminance(s));
      last = luminance(seen);
    }
  });

  it('clears before a mountain’s head, so that it is deeper than its foot, and before nothing on the plain’s ridges or the wooded ones (#272)', () => {
    for (const layer of [0, 1]) for (const height of [0, 20, 60]) expect(ridgeDepth(look, layer, height, 1)).toBe(ridgeDepth(look, layer, height, 0));
    for (const layer of [2, 3]) {
      const [from, to, share] = RIDGE_CLEAR[layer]!;
      const own = (height: number, raised: number): number =>
        ridgeDepth(look, layer, height, raised) - heightFogDensity(look, CAMERA_HEIGHT) * RIDGE_FOOT_HAZE_M * Math.exp((-3 * height) / ridgeFootHeight(layer));
      expect(own(from, 1)).toBeCloseTo(ridgeFogDepth(layer), 12);
      expect(own(to, 1)).toBeCloseTo(ridgeFogDepth(layer) * (1 - share), 12);
      expect(own(to, 0)).toBeCloseTo(ridgeFogDepth(layer), 12);
      expect(ridgeHead(layer, to + 50, 1)).toBe(1);
      expect(ridgeHead(layer, to + 50, 0.5)).toBe(0.5);
    }
    // The farther mountain's head is still behind more air than the foothills'.
    expect(ridgeFogDepth(3) * (1 - RIDGE_CLEAR[3]![2])).toBeGreaterThan(ridgeFogDepth(2) * (1 - RIDGE_CLEAR[2]![2]));
    // The ridge's shader does the same.
    const glsl = normaliseGlsl(createRidgeMaterial(look, getBakedTextures().waves).fragmentShader);
    expect(glsl).toContain(normaliseGlsl('float head = vRaised * smoothstep(vClear.x, vClear.y, vHeight);'));
    expect(glsl).toContain(normaliseGlsl('vec2(vFog.x * (1.0 - vClear.z * head), vFog.y)'));
    expect(glsl).toContain(normaliseGlsl('mix(mix(vShaded, vSunward, sunward), mix(uMountain[0], uMountain[1], sunward), head)'));
  });

  it('has a mountain darker than the sky behind it, all that shows of it, at every hour and in either weather (#272)', () => {
    const HOURS: Record<string, Palette> = { GOLDEN_HOUR, SUMMER_DAY, DUSK, NIGHT, RAINY_GOLDEN, RAINY_DAY, RAINY_DUSK, RAINY_NIGHT };
    const away: Rgb = [0, 0, 0];
    for (const [name, hour] of Object.entries(HOURS)) {
      const own = createLook(hour);
      const inputs = skyViewInputs(hour, Math.sin((hour.sunElevationDeg * Math.PI) / 180));
      const light = Array.from({ length: AERIAL_SKY_TERMS }, () => new Vector3());
      new AerialSkyFit().fit(inputs, light);
      const paints = [hour.mountain, hour.mountainSunward, hour.mountainLit].map((c) => new Color(c).toArray() as Rgb);
      // Across the window, towards the sun too, for a peak and a foothill, from the woods before them up to the tip.
      for (let azimuth = -40; azimuth <= 40; azimuth += 10) {
        const cos = Math.cos(((azimuth - hour.sunAzimuthDeg) * Math.PI) / 180);
        for (const [layer, heights] of [[3, [120, 150, 200, 270]], [2, [60, 80, 110]]] as const) {
          for (const height of heights) {
            const up = Math.sin(Math.atan((height - CAMERA_HEIGHT) / RIDGE_LAYERS[layer]!.depth));
            const behind = luminance(skyViewRadiance(inputs, up, cos, [0, 0, 0]));
            const through = Math.exp(-ridgeDepth(own, layer, height, 1));
            const haze = aerialSky(light, cos, RIDGE_SKY_LIFT, [0, 0, 0]);
            const sunward = Math.max(cos, 0) ** 3;
            const shaded = paints[0]!.map((c, i) => c + (paints[1]![i]! - c) * sunward) as Rgb;
            for (const [side, paint] of [['shaded', shaded], ['lit', paints[2]!]] as const) {
              const seen = luminance(atmosphereBlend(own, paint, haze, [through, through, through], away));
              expect(seen / behind, `${name}, ${side}, layer ${layer} at ${height} m, azimuth ${azimuth}`).toBeLessThan(0.8);
            }
          }
        }
      }
    }
  });

  it('meets the tree line without a jump: the haze at its foot is the plain’s before it', () => {
    const plain = fade(-CAMERA_HEIGHT, RIDGE_LAYERS[0]!.depth);
    const foot = 1 - Math.exp(-ridgeDepth(look, 0, 0));
    expect(Math.abs(foot - plain), `plain ${plain.toFixed(3)}, foot ${foot.toFixed(3)}`).toBeLessThan(0.1);
  });

  it('follows the sun and the palette: the Atmosphere refits the light in place, at once', () => {
    const own = createLook(GOLDEN_HOUR);
    const atmosphere = new Atmosphere(own);
    const light = atmosphereUniforms(own).uAerialSky.value;
    const terms = [...light];
    const at = (): number[] => light.flatMap((v) => v.toArray());
    const golden = at();
    fit.flatMap((v) => v.toArray()).forEach((c, i) => expect(golden[i]).toBeCloseTo(c, 12));
    // A turn of the sun's azimuth changes nothing: the fit is relative to it.
    atmosphere.setSun(-30, GOLDEN_HOUR.sunElevationDeg);
    expect(at()).toEqual(golden);
    atmosphere.setSun(-30, 40);
    expect(at()).not.toEqual(golden);
    atmosphere.setPalette(SUMMER_DAY);
    expect(light[0]!.x).toBeLessThan(golden[0]!);
    atmosphere.setPalette(GOLDEN_HOUR);
    expect(at()).toEqual(golden);
    expect(atmosphereUniforms(own).uAerialSky.value).toBe(light);
    light.forEach((v, i) => expect(v).toBe(terms[i]));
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
vec3 atmosphereThrough(float rise, float dist) {              // atmosphereThrough
  float d = max(dist - ${AERIAL_START_M.toFixed(4)}, 0.0);
  float k = uFogFalloff * rise;
  float climb = 1.0 / (1.0 + k * (0.5 + k * 0.0833));         // fogClimb
  return exp(-(uAerialExtinction.g + uFogDensity * climb) * d) * (1.0 + (uAerialExtinction.g - uAerialExtinction) * d);
}
vec3 aerialSky(float sunward, float lift) {                   // aerialSky
  float s = max(sunward, 0.0);
  s *= s;
  return uAerialSky[0] + uAerialSky[1] * s + (uAerialSky[2] + uAerialSky[3] * s) * lift;
}
vec3 atmosphereBlend(vec3 color, vec3 sky, vec3 through) {    // atmosphereBlend
  return color + (sky - color) * min(1.0 - through, vec3(uFogMax));
}
vec3 applyAtmosphere(vec3 color, vec3 ray) {                  // applyAtmosphere
  float dist = length(ray);
  if (uGap.x > 0.0) color = gapOnLand(color, ray, dist);      // a shower's own light and air (rainAir.ts), none in clear weather
  if (dist <= ${AERIAL_START_M.toFixed(4)}) return color;
  vec3 through = atmosphereThrough(ray.y, dist);
  float sunward = dot(ray.xz, uSunFlat) / dist;
  color = atmosphereBlend(color, aerialSky(sunward, through.g), through);
  float up = (ray.y + ${CAMERA_HEIGHT.toFixed(4)}) * ${(1 / LAND_MIST.fieldTopM).toFixed(4)};   // the low mist: mistBank
  if (uOvercast > 0.0) {
    if (uMist.x > 0.0 && dist > ${RAIN_MIST.fieldFromM[0].toFixed(4)}) {
      float shreds = mistShreds(ray.x + cameraPosition.x, 0.2 + max(ray.y + ${CAMERA_HEIGHT.toFixed(4)}, 0.0) * ${(1 / RAIN_MIST.fieldTopM).toFixed(4)});
      color = mix(color, mistLight(sunward), uMist.x * ${RAIN_MIST.fieldShare.toFixed(4)} * uOvercast * smoothstep(${RAIN_MIST.fieldFromM.map((m) => m.toFixed(4)).join(', ')}, dist) * shreds);
    }
    if (uGap.x > 0.0) color = gapInAir(color, ray, dist);
  }
  if (uMist.x > 0.0 && uOvercast < 1.0 && dist > ${LAND_MIST.fieldFromM[0].toFixed(4)} && up < 2.0) {
    float lies = (1.0 - uOvercast) * uMist.x * ${LAND_MIST.fieldShare.toFixed(4)} * smoothstep(${LAND_MIST.fieldFromM.map((m) => m.toFixed(4)).join(', ')}, dist + ${LAND_MIST.waverM.toFixed(4)} * sin(${((2 * Math.PI * 19) / LAND_MIST.wrapM).toFixed(6)} * (uMist.y - ray.x - cameraPosition.x) + 0.03 * dist));
    color = mix(color, mistLight(sunward), lies * mistBank(ray.x + cameraPosition.x, up));
  }
  return color;
}
`;

describe('the evening’s low mist (#303)', () => {
  it('is the shader’s own function: whole at its foot, gone over its top, a thin sheet over it here and there, and it comes round with the land', () => {
    const glsl = AERIAL_GLSL.slice(AERIAL_GLSL.indexOf('float mistBank'), AERIAL_GLSL.indexOf('vec3 mistLight'));
    const smooth = (a: number, b: number, x: number): number => {
      const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
      return t * t * (3 - 2 * t);
    };
    const run = new Function('x', 'up', 'uMist', 'sin', 'abs', 'max', 'smoothstep', glsl.slice(glsl.indexOf('{') + 1, glsl.lastIndexOf('}')).replaceAll('float ', 'let ')) as (...args: unknown[]) => number;
    let sheets = 0;
    for (let at = 0; at < LAND_MIST.wrapM; at += 30) {
      for (let up = 0; up < 2.2; up += 0.1) {
        const lies = mistBank(at, up);
        expect(run(-at, up, { y: 0 }, Math.sin, Math.abs, Math.max, smooth)).toBeCloseTo(lies, 2);
        expect(mistBank(at + LAND_MIST.wrapM, up)).toBeCloseTo(lies, 6);
        expect(lies).toBeGreaterThanOrEqual(0);
        expect(lies).toBeLessThanOrEqual(1);
        if (up > 1.6 && lies > 0.1) sheets++;
      }
      expect(mistBank(at, -0.3)).toBeGreaterThan(0.75);
      expect(mistBank(at, 2.2)).toBe(0);
    }
    expect(sheets).toBeGreaterThan(0);
  });

  it('lies before each ridge about as high in the view, higher before the farther one', () => {
    const tops = RIDGE_LAYERS.map(({ depth }) => ridgeMistTop(depth));
    for (let i = 1; i < tops.length; i++) expect(tops[i]).toBeGreaterThan(tops[i - 1]!);
    RIDGE_LAYERS.forEach(({ depth }, i) => expect(tops[i]! / depth).toBeLessThanOrEqual(LAND_MIST.ridge.rise));
  });

  it('is there in the golden hour and by night alone while it is clear, and only far off', () => {
    for (const hour of [SUMMER_DAY, DUSK]) expect(createLook(hour).uniforms.uMist.value.x).toBe(0);
    // The rainy hours have the shreds of a shower in its place (rainAir.ts, #304).
    for (const hour of [RAINY_DAY, RAINY_GOLDEN, RAINY_DUSK, RAINY_NIGHT]) expect(createLook(hour).uniforms.uMist.value.x).toBeGreaterThan(0.3);
    for (const hour of [GOLDEN_HOUR, NIGHT]) expect(createLook(hour).uniforms.uMist.value.x).toBeGreaterThan(0.3);
    // It begins past the verge and the first rows, and so thinly that no front shows: under a tenth of it 100 m off.
    const [from, to] = LAND_MIST.fieldFromM;
    expect(from - LAND_MIST.waverM).toBeGreaterThan(30);
    const t = (100 + LAND_MIST.waverM - from) / (to - from);
    expect(LAND_MIST.fieldShare * t * t * (3 - 2 * t)).toBeLessThan(0.1);
  });
});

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
      ['ground', createGroundMaterial(look, textures.waves, textures.grass), 'applyAtmosphereAt(color, vWorld)'],
      [
        'waterside',
        createWatersideMaterial(look, textures, { water: 'river', surf: false }),
        'applyAtmosphereAt(color, vWorld)',
      ],
      ['ridge', createRidgeMaterial(look, textures.waves), 'atmosphereBlend(color, aerialSky(sunward, lift), vec3(through))'],
    ];
    for (const [name, material, call] of materials) {
      const glsl = normaliseGlsl(material.fragmentShader);
      expect(glsl, name).toContain(normaliseGlsl(PINNED_AERIAL));
      expect(glsl, name).toContain(normaliseGlsl(call));
      expect(material.fragmentShader, name).not.toMatch(/uFogColor|uFogNear|uFogFar|\baerial\(/);
      // The look's shared uniforms, the sky's light among them: no texture read for it.
      for (const uniform of ['uAerialExtinction', 'uFogDensity', 'uFogFalloff', 'uFogMax', 'uAerialSky', 'uSunFlat']) {
        expect(material.uniforms[uniform], `${name} ${uniform}`).toBe(look.uniforms[uniform]);
      }
    }
    // The ridges' depths are their steps', their foot haze the palette's height fog.
    const ridge = materials[4]![1];
    expect(ridge.uniforms.uFogDepth!.value).toEqual(RIDGE_LAYERS.map((_, i) => ridgeFogDepth(i)));
    expect(ridge.uniforms.uFootHeight!.value).toEqual(RIDGE_LAYERS.map((_, i) => ridgeFootHeight(i)));
    expect(normaliseGlsl(ridge.fragmentShader)).toContain(
      normaliseGlsl(`float foot = uFogDensity * ${RIDGE_FOOT_HAZE_M.toFixed(1)} * exp(-3.0 * max(height, 0.0) / fog.y);`),
    );
  });

  it('reaches everything a world draws outside the carriage, new kinds of layer too', () => {
    const look = createLook(GOLDEN_HOUR);
    const world = new World(look, getBakedTextures(), { seed: 7 });
    // Medium and up draw the grass as well.
    setGrassQuality(look, 'high');
    setTreeQuality(look, 'high');
    // Lit by lamps inside the tunnel, a few metres from the eye.
    const inside = new Set(['tunnel-wall', 'tunnel-lamp', 'tunnel-lamp-glow']);
    // The light on another train's panes (#177), drawn with our own glass's program: 2.5 m from our window, with no
    // air to speak of between. The train itself takes the shared chunk like everything else.
    const panes = 'other-train-glare';
    const names = new Set<string>();
    const seen = new Set<string>();
    world.object.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      names.add(object.name);
      if (object.name === panes) return;
      for (const material of [object.material].flat() as ShaderMaterial[]) {
        seen.add(material.name);
        if (inside.has(material.name)) continue;
        if (material.name === 'painted-trees') {
          // A card's haze is one for nearly all of it: the shared chunk's, worked out at its corners
          // as what it keeps of a colour and what it adds, and the last thing done to the leaves.
          for (const [name, of] of [['black', '0.0'], ['white', '1.0']]) expect(material.vertexShader, object.name).toMatch(new RegExp(`vec3 ${name} = .*ridgeHaze\\(vec3\\(${of}\\), .* : applyAtmosphereAt\\(vec3\\(${of}\\), world\\.xyz\\);`));
          expect(material.vertexShader, object.name).toMatch(/vKeep = white - black;\s+vAir = black;/);
          expect(material.fragmentShader, object.name).toMatch(/color = color \* vKeep \+ vAir;\s+gl_FragColor = vec4\(color, coverage\);/);
        } else expect(material.fragmentShader ?? '', `${object.name}: ${material.name}`).toMatch(/gl_FragColor = vec4\((applyAtmosphere\w*|surfaceAerial)\(color, |atmosphereBlend\(color, aerialSky\(/);
        expect(material.uniforms.uAerialSky, `${object.name}: ${material.name}`).toBe(look.uniforms.uAerialSky);
      }
    });
    expect([...seen]).toEqual(expect.arrayContaining(['surface', 'surface-outline', 'ground', 'waterside', 'ridge', 'tunnel-hill', 'grass', 'painted-trees']));
    expect([...names]).toEqual(expect.arrayContaining([panes, 'other-train', 'other-train-inside']));
    world.dispose();
  });

  it('has replaced the fixed fog: nothing in src/ names its colour, distances or function', () => {
    const src = fileURLToPath(new URL('../../', import.meta.url));
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f));
    expect(files.length).toBeGreaterThan(50);
    for (const file of files) {
      expect(readFileSync(join(src, file), 'utf8'), file).not.toMatch(/\buFog(Color|Near|Far)\b|\bFOG_(NEAR_M|FAR_M|MAX)\b|\baerial\(/);
    }
  });
});
