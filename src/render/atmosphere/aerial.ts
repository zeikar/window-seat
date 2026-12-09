import { AERIAL_START_M, CAMERA_HEIGHT, RIDGE_FOG_STEPS, RIDGE_FOOT_HAZE_M, RIDGE_FOOT_HEIGHT, RIDGE_LAYERS } from '../../config';
import type { Look } from '../toon';
import { SKY_VIEW_GLSL } from './luts';
import type { Rgb } from './skyRadiance';

// Aerial perspective and height fog (PLAN §6, "Sky and atmosphere"; #53), from the same
// atmosphere as the sky. Between the eye and a surface the air attenuates the surface's light
// and scatters the sky's in:
//
//   color · T + sky(dir) · (1 − T),   T = exp(−τ),   1 − T at most the palette's fogMax
//
// - τ, the optical depth along the view ray, is the air's (the palette's atmosphere: its
//   extinction at the eye, which over a few kilometres of nearly level air hardly changes; the
//   same model the transmittance table integrates to the top) times the distance, plus an
//   analytic exponential height fog: a haze of the palette's density at the ground, thinning by
//   its falloff with height, integrated in closed form over the ray's climb or descent.
// - sky(dir), the light scattered in, is the graded sky's radiance in the view direction, from
//   the sky-view table every material already shares (no new texture), at the horizon for a
//   surface below it. That is the in-scattering of the whole path to the sky, too bright for
//   a shorter one at grazing angles: the palette's fogMax caps 1 − T, so no surface ever
//   reaches the sky's own brightness and a far silhouette always stands out against it.
// - Nothing within AERIAL_START_M of the eye is touched (the carriage, the near and middle bands),
//   as a painted background keeps its foreground clear: their fragments skip the sky lookup, and
//   the air is integrated from there on.
//
// Every material of the world reads it through this one chunk (the surface family and its
// outlines, the ground, the waterside, the tunnel hill and the far ridges). The far ridges take
// one optical depth per layer (config.ts, RIDGE_FOG_STEPS) instead of their distance's, so they
// keep their flat, stepped layers, now tinted by the sky they stand against; the ground haze
// still gathers at each foot. The CPU mirror below is the shader's, for tests.

const f = (x: number): string => x.toFixed(4);

/**
 * The shared chunk. Needs the look's uniforms (LOOK_UNIFORMS_GLSL) and the atmosphere's
 * (spread skyColorUniforms(look) into the material). Guarded, so it may be included twice.
 * - `atmosphereDepth(dir, dist)`: the optical depth from the eye `dist` metres along the world
 *   direction `dir` (unit; mirror {@link atmosphereDepth}).
 * - `atmosphereBlend(color, dir, depth)`: the surface's colour through that depth, the sky in
 *   `dir` scattered in (mirror {@link atmosphereBlend}).
 * - `applyAtmosphere(color, dir, dist)`: both; `applyAtmosphereAt(color, world)` from a world
 *   position, `applyAtmosphereView(color, viewPos)` from a view-space one.
 */
export const AERIAL_GLSL = /* glsl */ `
${SKY_VIEW_GLSL}
#ifndef AERIAL_PERSPECTIVE
#define AERIAL_PERSPECTIVE
vec3 atmosphereDepth(vec3 dir, float dist) {
  float d = max(dist - ${f(AERIAL_START_M)}, 0.0);
  // The height above the ground where the integration starts, and the height fog over the climb:
  // ∫ density · exp(−falloff · (h + dir.y · t)) dt over d metres, in closed form.
  float h = cameraPosition.y + ${f(CAMERA_HEIGHT)} + dir.y * ${f(AERIAL_START_M)};
  float k = uFogFalloff * dir.y * d;
  float climb = abs(k) < 1e-3 ? 1.0 - 0.5 * k : (1.0 - exp(-k)) / k;
  float fog = uFogDensity * exp(-uFogFalloff * h) * climb * d;
  return uAerialExtinction * d + fog;
}
vec3 atmosphereBlend(vec3 color, vec3 dir, vec3 depth) {
  vec3 fade = min(1.0 - exp(-depth), vec3(uFogMax));
  return color + (skyView(vec3(dir.x, max(dir.y, 0.0), dir.z)) - color) * fade;
}
vec3 applyAtmosphere(vec3 color, vec3 dir, float dist) {
  if (dist <= ${f(AERIAL_START_M)}) return color;
  return atmosphereBlend(color, dir, atmosphereDepth(dir, dist));
}
vec3 applyAtmosphereAt(vec3 color, vec3 world) {
  vec3 ray = world - cameraPosition;
  float dist = length(ray);
  return applyAtmosphere(color, ray / max(dist, 1e-6), dist);
}
vec3 applyAtmosphereView(vec3 color, vec3 viewPos) {
  // The view's rotation inverted (it is orthonormal): the world direction of a view-space one.
  float dist = length(viewPos);
  return applyAtmosphere(color, (vec4(viewPos, 0.0) * viewMatrix).xyz / max(dist, 1e-6), dist);
}
#endif
`;

/**
 * The optical depth (per channel) from the eye along a view ray of zenith cosine `dirY`, `dist`
 * metres long, the eye `eyeY` above its rest (the world's origin, CAMERA_HEIGHT above the ground):
 * the air's extinction and the height fog's, past AERIAL_START_M. Mirrors `atmosphereDepth`.
 * Writes into and returns `out`.
 */
export function atmosphereDepth(look: Look, dirY: number, dist: number, out: Rgb, eyeY = 0): Rgb {
  const u = look.uniforms;
  const d = Math.max(dist - AERIAL_START_M, 0);
  const h = eyeY + CAMERA_HEIGHT + dirY * AERIAL_START_M;
  const falloff = u.uFogFalloff.value;
  const k = falloff * dirY * d;
  const climb = Math.abs(k) < 1e-3 ? 1 - 0.5 * k : (1 - Math.exp(-k)) / k;
  const fog = u.uFogDensity.value * Math.exp(-falloff * h) * climb * d;
  const e = u.uAerialExtinction.value;
  out[0] = e.x * d + fog;
  out[1] = e.y * d + fog;
  out[2] = e.z * d + fog;
  return out;
}

/**
 * A surface's linear colour seen through an optical depth `depth`, with `sky` (the sky view's
 * radiance in the view direction, at the horizon for a surface below it) scattered in: at most
 * the palette's fogMax of the way to it. Mirrors `atmosphereBlend`. Writes into and returns `out`
 * (which may be `color`).
 */
export function atmosphereBlend(look: Look, color: Readonly<Rgb>, sky: Readonly<Rgb>, depth: Readonly<Rgb>, out: Rgb): Rgb {
  const max = look.uniforms.uFogMax.value;
  for (let c = 0; c < 3; c++) {
    const fade = Math.min(1 - Math.exp(-depth[c]!), max);
    out[c] = color[c]! + (sky[c]! - color[c]!) * fade;
  }
  return out;
}

const depthScratch: Rgb = [0, 0, 0];

/**
 * A surface `dist` metres from the eye along a ray of zenith cosine `dirY`, through the
 * atmosphere (see {@link atmosphereDepth}, {@link atmosphereBlend}); unchanged within
 * AERIAL_START_M. Mirrors `applyAtmosphere`. Writes into and returns `out`.
 */
export function applyAtmosphere(look: Look, color: Readonly<Rgb>, sky: Readonly<Rgb>, dirY: number, dist: number, out: Rgb): Rgb {
  if (dist <= AERIAL_START_M) {
    out[0] = color[0];
    out[1] = color[1];
    out[2] = color[2];
    return out;
  }
  return atmosphereBlend(look, color, sky, atmosphereDepth(look, dirY, dist, depthScratch), out);
}

/** The height fog's density (per m) at a height above the ground (m). */
export function heightFogDensity(look: Look, height: number): number {
  return look.uniforms.uFogDensity.value * Math.exp(-look.uniforms.uFogFalloff.value * height);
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
 * own ({@link ridgeFogDepth}), and the ground haze's at its foot: the palette's density at the
 * ground over RIDGE_FOOT_HAZE_M, thinning up the layer's slopes ({@link ridgeFootHeight}).
 * Mirrors the ridge material's.
 */
export function ridgeDepth(look: Look, layer: number, height: number): number {
  const foot = look.uniforms.uFogDensity.value * RIDGE_FOOT_HAZE_M * Math.exp((-3 * Math.max(height, 0)) / ridgeFootHeight(layer));
  return ridgeFogDepth(layer) + foot;
}
