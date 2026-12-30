import type { Vector3 } from 'three';
import { AERIAL_START_M, CAMERA_HEIGHT, LAND_MIST, RAIN_MIST, RIDGE_CLEAR, RIDGE_FOG_STEPS, RIDGE_FOOT_HAZE_M, RIDGE_FOOT_HEIGHT, RIDGE_LAYERS } from '../../config';
import type { Look } from '../toon';
import { AERIAL_SKY_TERMS, SUN_FLAT_GLSL } from './luts';
import { RAIN_AIR_GLSL } from './rainAir';
import type { Rgb } from './skyRadiance';

// Aerial perspective and height fog (PLAN §6, "Sky and atmosphere"; #53), from the same
// atmosphere as the sky. Between the eye and a surface the air attenuates the surface's light
// and scatters the sky's in:
//
//   color · T + sky · (1 − T),   T = exp(−τ),   1 − T at most the palette's fogMax
//
// - τ, the optical depth along the view ray past AERIAL_START_M, is the air's (the palette's
//   atmosphere: its extinction at the eye, which over a few kilometres of nearly level air hardly
//   changes; the same air that dims the sun's disc), plus an analytic
//   exponential height fog: a haze of the palette's density at the ground, thinning by its
//   falloff with height, averaged over the ray's climb. It is what steps the middle band back:
//   a house at 120 m stands visibly behind one at 70 m, and that behind one at 30 m.
// - sky, the light scattered in: thin, the hour's chosen haze in the ray's azimuth (palette.ts,
//   hazeAway and hazeSunward), warm towards the sun and blue away from it; as it thickens it
//   becomes the painted sky's at the horizon, so the far land ends in the horizon it meets. Both
//   are smooth functions of the azimuth, so it is four colours (luts.ts, AerialSkyFit), not a read of the sky-view table on
//   every fragment, which would cost Low 3 to 5% of its frame.
// - The in-scattering is that of the whole path to the sky, too bright for a shorter one: the
//   palette's fogMax caps 1 − T, so no surface ever reaches the sky's own brightness.
// - Nothing within AERIAL_START_M of the eye is touched: the carriage, the fence, the poles.
//
// Every material of the world reads it through this one chunk (the surface family and its
// outlines, the ground, the grass, the waterside, the tunnel hill and the far ridges). The far
// ridges take one optical depth per layer (config.ts, RIDGE_FOG_STEPS) instead of their
// distance's, so they keep their flat, stepped layers, tinted by the sky they stand against; the
// ground haze still gathers at each foot, where the plain ends. The CPU mirror below is the
// shader's, for tests.

const f = (x: number): string => x.toFixed(4);
const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
/** Whole waves along the line in the round the mist's place comes in. */
const wave = (waves: number): string => ((2 * Math.PI * waves) / LAND_MIST.wrapM).toFixed(6);
/** 1/12, the climb's second-order term. */
const CLIMB_K2 = '0.0833';

/**
 * The shared chunk. Needs the look's uniforms (LOOK_UNIFORMS_GLSL) and the atmosphere's
 * (spread skyColorUniforms(look) into the material). Guarded, so it may be included twice.
 * - `atmosphereThrough(rise, dist)`: the share of its light that gets through from a point `dist`
 *   metres off and `rise` metres above the eye (mirror {@link atmosphereThrough}).
 * - `aerialSky(sunward, lift)`: the light scattered in, for the cosine `sunward` between the ray's
 *   azimuth and the sun's: the horizon's sky at `lift` 0, the hour's haze at 1
 *   (mirror {@link aerialSky}).
 * - `atmosphereBlend(color, sky, through)`: the two together (mirror {@link atmosphereBlend}).
 * - `applyAtmosphere(color, ray)`: all of it, for the world-space ray from the eye to the surface
 *   (mirror {@link applyAtmosphere}, with the hour's low mist: {@link mistBank}); `applyAtmosphereAt(color, world)` from a world position,
 *   `applyAtmosphereView(color, viewPos)` from a view-space one.
 */
export const AERIAL_GLSL = /* glsl */ `
#ifndef AERIAL_PERSPECTIVE
#define AERIAL_PERSPECTIVE
${SUN_FLAT_GLSL}
uniform vec3 uAerialSky[${AERIAL_SKY_TERMS}];
uniform vec2 uMist;
uniform vec3 uMistSky[2];
${RAIN_AIR_GLSL}
// The evening's low mist: how much of it lies here (0–1), up in heights of its bank and x along the
// line. Its top wavers with the land it lies on, and a thinner sheet hangs over it in places.
float mistBank(float x, float up) {
  float at = uMist.y - x;
  float slow = sin(${wave(3)} * at) + sin(${wave(7)} * at + 1.3);
  float quick = sin(${wave(17)} * at + slow);
  up += 0.17 * slow + 0.1 * quick;
  float sheet = smoothstep(0.03, 0.09, 0.15 + 0.04 * slow - abs(up - 1.3)) * smoothstep(-0.2, 0.9, quick - 0.4 * slow);
  return max(1.0 - smoothstep(0.35, 1.0, up), ${f(LAND_MIST.sheet)} * sheet);
}
vec3 mistLight(float sunward) {
  float s = max(sunward, 0.0);
  return mix(uMistSky[0], uMistSky[1], s * s * s);
}
vec3 atmosphereThrough(float rise, float dist) {
  float d = max(dist - ${f(AERIAL_START_M)}, 0.0);
  // The haze's mean density along the ray over the eye's, (1 − exp(−k)) / k, as 1 / (1 + k/2 + k²/12).
  float k = uFogFalloff * rise;
  float climb = 1.0 / (1.0 + k * (0.5 + k * ${CLIMB_K2}));
  // The green's transmittance; the red's and the blue's from it to the first order.
  return exp(-(uAerialExtinction.g + uFogDensity * climb) * d) * (1.0 + (uAerialExtinction.g - uAerialExtinction) * d);
}
vec3 aerialSky(float sunward, float lift) {
  float s = max(sunward, 0.0);
  s *= s;
  return uAerialSky[0] + uAerialSky[1] * s + (uAerialSky[2] + uAerialSky[3] * s) * lift;
}
vec3 atmosphereBlend(vec3 color, vec3 sky, vec3 through) {
  return color + (sky - color) * min(1.0 - through, vec3(uFogMax));
}
vec3 applyAtmosphere(vec3 color, vec3 ray) {
  float dist = length(ray);
  if (uGap.x > 0.0) color = gapOnLand(color, ray, dist);
  if (dist <= ${f(AERIAL_START_M)}) return color;
  vec3 through = atmosphereThrough(ray.y, dist);
  float sunward = dot(ray.xz, uSunFlat) / dist;
  color = atmosphereBlend(color, aerialSky(sunward, through.g), through);
  // Over the far fields, thin where it begins, its front wandering with the land. Its waves are worked out only where it lies.
  float up = (ray.y + ${f(CAMERA_HEIGHT)}) * ${f(1 / LAND_MIST.fieldTopM)};
  if (uOvercast > 0.0) {
    // In a shower it hangs over them in shreds, before the woods beyond.
    if (uMist.x > 0.0 && dist > ${f(RAIN_MIST.fieldFromM[0])}) {
      float shreds = mistShreds(ray.x + cameraPosition.x, 0.2 + max(ray.y + ${f(CAMERA_HEIGHT)}, 0.0) * ${f(1 / RAIN_MIST.fieldTopM)}, ${f(RAIN_MIST.cellM[0])});
      color = mix(color, mistLight(sunward), uMist.x * ${f(RAIN_MIST.fieldShare)} * uOvercast * smoothstep(${RAIN_MIST.fieldFromM.map(f).join(', ')}, dist) * shreds);
    }
    if (uGap.x > 0.0) color = gapInAir(color, ray, dist);
  }
  if (uMist.x > 0.0 && uOvercast < 1.0 && dist > ${f(LAND_MIST.fieldFromM[0])} && up < 2.0) {
    float lies = (1.0 - uOvercast) * uMist.x * ${f(LAND_MIST.fieldShare)} * smoothstep(${LAND_MIST.fieldFromM.map(f).join(', ')}, dist + ${f(LAND_MIST.waverM)} * sin(${wave(19)} * (uMist.y - ray.x - cameraPosition.x) + 0.03 * dist));
    color = mix(color, mistLight(sunward), lies * mistBank(ray.x + cameraPosition.x, up));
  }
  return color;
}
vec3 applyAtmosphereAt(vec3 color, vec3 world) {
  return applyAtmosphere(color, world - cameraPosition);
}
vec3 applyAtmosphereView(vec3 color, vec3 viewPos) {
  // The view's rotation inverted (it is orthonormal): the world direction of a view-space one.
  return applyAtmosphere(color, (vec4(viewPos, 0.0) * viewMatrix).xyz);
}
#endif
`;

/**
 * The haze's mean density along a ray climbing `rise` metres over its density at the eye:
 * (1 − exp(−k)) / k for k = falloff · rise, by its expansion: within 1% to k = 2 (33 m up in the
 * golden hour's haze) and 10% at k = 5 (83 m), for one exponential less a fragment. Mirrors the
 * shader's `climb`.
 */
export function fogClimb(look: Look, rise: number): number {
  const k = look.uniforms.uFogFalloff.value * rise;
  return 1 / (1 + k * (0.5 + k * Number(CLIMB_K2)));
}

/**
 * The share of its light (per channel) that gets through to the eye from a point `dist` metres
 * off and `rise` metres above it: the air's extinction and the height fog's mean along the ray,
 * over the metres past AERIAL_START_M. Mirrors the shader's. Writes into and returns `out`.
 */
export function atmosphereThrough(look: Look, rise: number, dist: number, out: Rgb): Rgb {
  const u = look.uniforms;
  const d = Math.max(dist - AERIAL_START_M, 0);
  const e = u.uAerialExtinction.value;
  const through = Math.exp(-(e.y + u.uFogDensity.value * fogClimb(look, rise)) * d);
  out[0] = through * (1 + (e.y - e.x) * d);
  out[1] = through;
  out[2] = through * (1 + (e.y - e.z) * d);
  return out;
}

/**
 * The light scattered in along a ray (linear), for the cosine `sunward` between its azimuth and
 * the sun's: the horizon's sky at `lift` 0, the hour's haze at 1. Mirrors the shader's. Writes into and returns `out`.
 */
export function aerialSky(fit: readonly Vector3[], sunward: number, lift: number, out: Rgb): Rgb {
  const s = Math.max(sunward, 0) ** 2;
  const [h0, h1, d0, d1] = fit as readonly [Vector3, Vector3, Vector3, Vector3];
  out[0] = h0.x + h1.x * s + (d0.x + d1.x * s) * lift;
  out[1] = h0.y + h1.y * s + (d0.y + d1.y * s) * lift;
  out[2] = h0.z + h1.z * s + (d0.z + d1.z * s) * lift;
  return out;
}

/**
 * A surface's linear colour with `sky` scattered in, `through` the share of its own light (per
 * channel) that gets through: at most the palette's fogMax of the way to the sky. Mirrors the
 * shader's. Writes into and returns `out` (which may be `color`).
 */
export function atmosphereBlend(look: Look, color: Readonly<Rgb>, sky: Readonly<Rgb>, through: Readonly<Rgb>, out: Rgb): Rgb {
  const max = look.uniforms.uFogMax.value;
  for (let c = 0; c < 3; c++) out[c] = color[c]! + (sky[c]! - color[c]!) * Math.min(1 - through[c]!, max);
  return out;
}

const throughScratch: Rgb = [0, 0, 0];
const skyScratch: Rgb = [0, 0, 0];

/**
 * A surface `dist` metres from the eye and `rise` metres above it, `sunward` the cosine between
 * its azimuth and the sun's, through the atmosphere; unchanged within AERIAL_START_M. Mirrors
 * the shader's. Writes into and returns `out`.
 */
export function applyAtmosphere(look: Look, fit: readonly Vector3[], color: Readonly<Rgb>, sunward: number, rise: number, dist: number, out: Rgb): Rgb {
  if (dist <= AERIAL_START_M) {
    out[0] = color[0];
    out[1] = color[1];
    out[2] = color[2];
    return out;
  }
  const through = atmosphereThrough(look, rise, dist, throughScratch);
  return atmosphereBlend(look, color, aerialSky(fit, sunward, through[1], skyScratch), through, out);
}

/**
 * How much of the hour's low mist lies at a place `at` along the line (m; `uMist.y` less the world's x), `up` in heights
 * of its bank (0–1): whole at its foot, its wavering top cut in a drawn edge, a thin sheet over it in places. It keeps to the
 * land, still. Mirrors the shader's.
 */
export function mistBank(at: number, up: number): number {
  const turn = (waves: number): number => ((2 * Math.PI * waves) / LAND_MIST.wrapM) * at;
  const slow = Math.sin(turn(3)) + Math.sin(turn(7) + 1.3);
  const quick = Math.sin(turn(17) + slow);
  const y = up + 0.17 * slow + 0.1 * quick;
  const sheet = smoothstep(0.03, 0.09, 0.15 + 0.04 * slow - Math.abs(y - 1.3)) * smoothstep(-0.2, 0.9, quick - 0.4 * slow);
  return Math.max(1 - smoothstep(0.35, 1, y), LAND_MIST.sheet * sheet);
}

/** How high (m) the mist's bank lies before a ridge `depth` metres off: about as high in the view before each, so that it shows over the ridge before. Mirrors the ridge material's. */
export function ridgeMistTop(depth: number): number {
  return Math.max(Math.min((depth - LAND_MIST.ridge.fromM) * LAND_MIST.ridge.climb, depth * LAND_MIST.ridge.rise), 1);
}

/** The height fog's density (per m) at a height above the ground (m); the uniform's is the eye's. */
export function heightFogDensity(look: Look, height: number): number {
  return look.uniforms.uFogDensity.value * Math.exp(-look.uniforms.uFogFalloff.value * (height - CAMERA_HEIGHT));
}

/** A ridge layer's own optical depth, its step (RIDGE_FOG_STEPS) as one: −ln(1 − step). */
export function ridgeFogDepth(layer: number): number {
  return -Math.log(1 - (RIDGE_FOG_STEPS[layer] ?? 0));
}

/** The height (m) by which the haze at a ridge layer's foot has thinned by e³ (RIDGE_FOOT_HEIGHT of its range). */
export function ridgeFootHeight(layer: number): number {
  const l = RIDGE_LAYERS[layer];
  if (!l) throw new RangeError(`no ridge layer ${layer}`);
  return l.minHeight + (l.maxHeight - l.minHeight) * RIDGE_FOOT_HEIGHT;
}

/**
 * The optical depth of a point of a ridge layer at a height above the ground (m): the layer's
 * own ({@link ridgeFogDepth}), and the ground haze's at its foot: its density at the eye's
 * height over RIDGE_FOOT_HAZE_M, thinning up the layer's slopes ({@link ridgeFootHeight}).
 * The layer's own thins before a mountain's head ({@link ridgeHead}); `raised` is how far the ridge
 * is a mountain there. Mirrors the ridge material's.
 */
export function ridgeDepth(look: Look, layer: number, height: number, raised = 0): number {
  const foot = look.uniforms.uFogDensity.value * RIDGE_FOOT_HAZE_M * Math.exp((-3 * Math.max(height, 0)) / ridgeFootHeight(layer));
  return ridgeFogDepth(layer) * (1 - (RIDGE_CLEAR[layer]?.[2] ?? 0) * ridgeHead(layer, height, raised)) + foot;
}

/**
 * How far (0–1) a point of a ridge layer at a height above the ground (m) is a mountain's head, clear of the haze and in
 * the hour's colours for one (RIDGE_CLEAR), where the ridge is a mountain by `raised` (0–1; world/mountains.ts,
 * mountainShare). Mirrors the ridge material's.
 */
export function ridgeHead(layer: number, height: number, raised: number): number {
  const [from, to] = RIDGE_CLEAR[layer] ?? [0, 1];
  const t = Math.min(Math.max((height - from) / (to - from), 0), 1);
  return raised * t * t * (3 - 2 * t);
}
