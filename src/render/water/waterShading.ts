import { type IUniform, type ShaderMaterial, type Texture, Vector2, Vector4 } from 'three';
import { RAIN_GAP, WATER_FAR_M, WATER_NEAR_M, WAVE_FINE, WAVES } from '../../config';
import { CLOUD_IN_WATER, STILL_WATER, SURFACES, WATER_GLINT, WATER_PAINT, WATERS, type WaterKey } from '../../materials';
import { WAVE_LAYER } from '../bakeMaps';
import { ENV_MAP_GLSL, skyLightUniforms } from '../light/ibl';
import { SLOPE_TILES_GLSL } from '../relief';
import type { Look } from '../toon';
import { STARS_GLSL } from '../stars';
import { CLOUD_MIRROR_GLSL, cloudMirrorUniforms } from './cloudMirror';
import { LAND_MIRROR_GLSL } from './landMirror';

// Water (#62; PLAN §6, "Water"): the flooded paddies and ditches (render/worldMaterials.ts), the
// rivers and the sea (render/watersideMaterial.ts) share this chunk, one row of materials.ts's
// WATERS each.
//
// - Waves: two baked tiles of slopes (render/bakeMaps.ts, bakeWaves), long swells and finer
//   ripples, in one texture. They lie in world metres along the line, and in octaves of the
//   distance out from it: a point's lateral distance never changes as the train runs, so the
//   pattern stays fixed to the world, while farther waves are longer, as a painter draws them:
//   each keeps its shape on screen instead of flattening into hairlines. The tiles' mipmaps
//   average the slopes away where a pixel spans several waves, so far water is calm, never sparkling.
// - Reflection: the sky in the mirrored direction, by Schlick's Fresnel. From Medium up it is the
//   sky's PMREM (light/ibl.ts), the clouds in it, at a roughness that grows with distance; on
//   Low the haze's light stands in for it. The hour's own paint lies over that, and in a river the
//   painted cloud towers where the hour has them. The still paddies and ditches (CLOUD_WASH) read
//   the sky view's table instead, on every preset, and mirror the towers, the woods and the hills
//   (landMirror.ts, #302). Nothing is drawn a second time for it.
// - Mirrored light takes over from the water's own colour with distance: close by one looks down
//   into the mud, far off along the surface.
// - Glints: the sun's path across the water, broken by the waves, and short dashes on the crests
//   that lean towards it, in HDR, so bloom picks them up.
//
// The waves move by an offset advanced with the ride time (advanceWaves), so a frozen view holds
// them still.

/** The define that reflects the PMREM rather than the sky view's table (ENV_MAP_GLSL's own). */
export const WATER_ENV_DEFINE = 'SURFACE_ENV_MAP';

const f = (x: number): string => x.toFixed(4);
const { calmM, path, dash } = WATER_GLINT;
const PAINT = WATER_PAINT;

/**
 * The shared chunk. Needs the look's uniforms, `skyColor` (SKY_COLOR_GLSL) and
 * {@link waterUniforms}; a water's own numbers are {@link waterParams}.
 * - `waterSlope(p, wave)`: the surface's slope (rise per metre along the line and out from it) at
 *   `p`, metres along the line and out from it. Low reads both tiles at one place, in one
 *   lookup; from Medium up the ripples are read apart, smaller and drifting their own way.
 * - `waterShade(slope, ray, body, finish, mirror, lit)`: the water at the end of `ray` (world
 *   space, from the eye): `body` its own colour, already lit, and `lit` the sun's shadow (0–1),
 *   which hides the glints.
 */
export const WATER_GLSL = /* glsl */ `
${SLOPE_TILES_GLSL}
uniform vec4 uWaveDrift;
uniform vec3 uWaterPaint[4];
uniform vec3 uWaterMirror;
uniform float uDiscOut;
// The sun's path on this water: how steep its waves are, and how many strokes it breaks into.
uniform vec2 uGlintPath;
${ENV_MAP_GLSL}
${CLOUD_MIRROR_GLSL}

vec2 waterSlope(vec2 p, vec4 wave) {
  vec2 uv = vec2(p.x * wave.x, wave.y * log2(1.0 + max(p.y, 0.0) * ${f(1 / WATER_NEAR_M)})) + uWaveDrift.xy;
  vec4 w = texture(uWaves, vec3(uv, ${f(WAVE_LAYER)}));
  #ifdef SURFACE_ENV_MAP
    w.zw = texture(uWaves, vec3(uv * vec2(${f(WAVE_FINE.along)}, ${f(WAVE_FINE.away)}) + uWaveDrift.zw, ${f(WAVE_LAYER)})).zw;
  #endif
  w = w * 2.0 - 1.0;
  return w.xy * wave.z + w.zw * wave.w;
}

vec3 waterSky(vec3 r, float roughness, float clouds) {
  #ifdef SURFACE_ENV_MAP
    vec3 clouded = envMapRadiance(r, roughness);
    return clouds < 1.0 ? mix(skyColor(normalize(r)), clouded, clouds) : clouded;
  #else
    return skyColor(r);
  #endif
}

// What the water mirrors as the hour paints it: by the direction looked in, along the water and down
// at it. Where one colour passes into the next the waves break them up into strokes of either, so
// that blue and gold never mix to a grey; and a wave's slope lightens or darkens it.
vec3 waterPaint(vec3 dir, vec2 slope) {
  float wave = slope.x + slope.y;
  float toSun = dot(dir.xz, uSunFlat) + ${f(PAINT.strokes)} * wave;
  float across = smoothstep(${f(PAINT.across[0])}, ${f(PAINT.across[1])}, toSun);
  float sunward = smoothstep(${f(PAINT.sunward[0])}, ${f(PAINT.sunward[1])}, toSun);
  float down = ${f(PAINT.deep)} * smoothstep(${f(PAINT.down[0])}, ${f(PAINT.down[1])}, -dir.y + ${f(PAINT.breaks)} * wave);
  vec3 low = mix(mix(uWaterPaint[0], uWaterPaint[1], across), uWaterPaint[2], sunward);
  // Towards the sun one looks down into a paler gold, not the deep blue: half blue and half gold would be grey.
  vec3 deep = mix(uWaterPaint[3], mix(uWaterPaint[1], uWaterPaint[2], 0.5), sunward);
  // Close round the sun's own direction the sea is deeper, or its path wouldn't show on the gold.
  float round = 1.0 - ${f(PAINT.round.deeper)} * uDiscOut * smoothstep(${f(PAINT.round.none)}, ${f(PAINT.round.full)}, dot(dir.xz, uSunFlat));
  return mix(low, deep, down) * round * (1.0 + clamp(${f(PAINT.shade)} * wave, ${f(-PAINT.dark)}, ${f(PAINT.light)}));
}

#ifdef CLOUD_WASH
uniform float uStillPaint;
uniform float uStars;
// How far the wind ruffles the water here (0-1): set before waterShade.
float ruffled = 0.0;
${STARS_GLSL}
${LAND_MIRROR_GLSL}

// What still water mirrors: the sky as high over its horizon as the eye looks down under it, the clouds in
// it and the land before it, all of it upside down. The waves only waver the outlines.
vec3 stillMirror(vec3 dir, vec2 slope, float dist, float towers) {
  float wave = slope.x + slope.y;
  float fall = -dir.y / max(-dir.z, 1e-3);
  vec3 up = normalize(vec3(dir.x, max(-dir.y + ${f(STILL_WATER.tilt)} * wave, 0.004), dir.z));
  vec3 sky = skyColor(normalize(vec3(up.x, ${f(STILL_WATER.paler)} * up.y, up.z)));
  if (uStars > 0.0) sky += (${f(STILL_WATER.stars)} * uStars) * stars(up);
  sky = mix(sky, waterPaint(dir, slope), uStillPaint);
  if (towers > 0.0) {
    vec4 cloud = mirroredCloud(up, wave);
    sky = mix(sky, cloud.rgb, cloud.a * towers * ${f(CLOUD_IN_WATER.paddy.most)});
  }
  float clear = 1.0 - smoothstep(${f(STILL_WATER.clearM[0])}, ${f(STILL_WATER.clearM[1])}, dist);
  float sunward = smoothstep(0.6, 0.98, dot(dir.xz, uSunFlat) + 0.5 * wave);
  vec3 color = landInWater(sky, dir.x / max(-dir.z, 1e-3), fall, wave, sunward, clear);
  // Ruffled, it mirrors the sky from higher up and all round, and no picture.
  if (ruffled > 0.0) {
    // Its edge is torn, and where it mirrors woods they lie in it still, broken into level strokes with the sky between.
    float torn = smoothstep(0.15, 0.85, ruffled + 5.0 * wave);
    float stroke = smoothstep(0.35, 0.75, 0.5 + 0.5 * sin(${f(STILL_WATER.strokes)} * log2(max(-dir.z * dist, 1.0)) + 9.0 * wave + 2.0 * sin(3.0 * dir.x * dist * 0.2)));
    torn *= mix(1.0, ${f(STILL_WATER.inWoods)} * stroke, landThere);
    color = mix(color, mix(skyColor(normalize(vec3(dir.x, 0.35 + max(2.0 * wave, 0.0), dir.z))), sky, 0.4) * (1.0 + clamp(3.0 * wave, -0.25, 0.35)), ${f(STILL_WATER.ruffled)} * torn);
  }
  return color * ${f(STILL_WATER.deeper)};
}
#endif

vec3 waterShade(vec2 slope, vec3 ray, vec3 body, vec4 finish, vec4 mirror, float lit) {
  float dist = length(ray);
  vec3 dir = ray / dist;
  // The roughness and the facets' lean to the eye, from near to far.
  vec2 grown = mix(finish.xz, finish.yw, dist / (dist + ${f(WATER_FAR_M)}));
  vec3 n = vec3(slope.x, 1.0, slope.y);
  float ndv = max(-dot(n, dir), 0.0);
  float c = max(1.0 - ndv * mirror.y - grown.y, 0.0);
  float c2 = c * c;
  float fresnel = ${f(SURFACES.water.f0)} + ${f(1 - SURFACES.water.f0)} * c2 * c2 * c;
  // Mirrored in the facet, and never from below the horizon.
  vec3 r = dir + (2.0 * ndv / dot(n, n)) * n;
  vec3 up = r;
  r.y = sqrt(r.y * r.y + mirror.x * mirror.x) + 2.0 * grown.y;
  #ifdef CLOUD_WASH
  vec3 mirrored = stillMirror(dir, slope, dist, mirror.w * (1.0 - uOvercast));
  #else
  vec3 mirrored = waterPaint(dir, slope);
  #ifdef SURFACE_ENV_MAP
    mirrored = mix(waterSky(r, grown.x, mirror.z), mirrored, uWaterMirror.x);
  #else
    // Low has no reflection to read: the haze's light stands in for it, with less of the sun's side,
    // as a wave mirrors the sky some way up.
    mirrored = mix(aerialSky(0.6 * dot(dir.xz, uSunFlat), 0.8), mirrored, uWaterMirror.x);
  #endif
  // The tower above it, laid in the water as the hour has it, whole or in strokes by how far it holds
  // together; not looked for where the hour or the water has none.
  float towers = uWaterMirror.z * mirror.w;
  if (towers > 0.0) {
    float wave = slope.x + slope.y;
    vec4 cloud = mirroredCloud(up, wave);
    float whole = smoothstep(${f(CLOUD_IN_WATER.strokes[0])}, ${f(CLOUD_IN_WATER.strokes[1])}, mirror.w + ${f(CLOUD_IN_WATER.breaks)} * wave);
    mirrored = mix(mirrored, cloud.rgb, cloud.a * towers * whole);
  }
  #endif
  vec3 color = mix(body, mirrored, max(fresnel, uWaterMirror.y));
  // Under a break in the rain's cloud its light lies on the water in a silver path, and little of what lights the land.
  gapTakes = ${f(RAIN_GAP.land.water)};
  if (uGap.x > 0.0) color += uGapLight * (${f(RAIN_GAP.path.level)} * gapPath(ray, slope.x + slope.y));

  // Towards the sun: GGX's denominator (small where a facet mirrors the sun) as a
  // hard-edged path, its waves steeper than the reflection's, so it breaks into streaks, and
  // dashes on the crests that lean to the sun, fading out away from it, unless it stands high: then
  // there is a crest to catch it whichever way one looks. Far off, where a wave
  // is thinner than a pixel, the facets level out, or their glints would sparkle.
  float far = dist * ${f(1 / calmM)};
  vec2 glinting = slope / (1.0 + far * far);
  float sunward = dot(dir.xz, uSunFlat);
  float allRound = ${f(dash.allRound)} * smoothstep(${f(dash.high[0])}, ${f(dash.high[1])}, uSunDir.y);
  #ifdef CLOUD_WASH
    // Behind a grove neither the sun nor the moon lays a path.
    lit *= uLandOpen;
    // The path of a low sun beyond the window's edge reaches into it on still water too, in level strokes of gold, closer set towards it.
    if (uEdgeLight > 0.0) {
      // Two rows out of step, so that none is like the next, broken along by the waves; and how much of one a pixel spans, taken before any other way out, as derivatives must be.
      float row = ${f(dash.still.rows)} * log2(max(-ray.z, 1.0)) + ${f(path.waver)} * (glinting.x - glinting.y);
      float level = 0.5 + 0.28 * sin(row) + 0.22 * sin(1.63 * row + 2.0 - 60.0 * glinting.x) + ${f(dash.still.broken)} * (glinting.x + glinting.y);
      float grain = fwidth(level);
      if (sunward > ${f(dash.still.from)}) {
        float open = ${f(dash.still.open)} * smoothstep(${f(dash.still.from)}, ${f(dash.still.full)}, sunward) * smoothstep(${f(dash.still.nearM[0])}, ${f(dash.still.nearM[1])}, dist);
        // Its edge is soft by a pixel at least, and it is gone where it is thinner than one.
        float stroke = smoothstep(1.0 - open, 1.0 - open + max(${f(dash.still.soft)}, grain), level) * (1.0 - smoothstep(${f(dash.still.grain[0])}, ${f(dash.still.grain[1])}, grain));
        color += uSunGlow * (${f(dash.still.level)} * uEdgeLight * lit * stroke * (1.0 - smoothstep(${f(dash.still.goneM[0])}, ${f(dash.still.goneM[1])}, dist)));
      }
    }
  #endif
  if (sunward > 0.0 || allRound > 0.0) {
    vec3 h = uSunDir - dir;
    vec3 m = vec3(glinting.x * uGlintPath.x, 1.0, glinting.y * uGlintPath.x);
    float mh = dot(m, h);
    float d = 1.0 - ${f(1 - path.roughness ** 4)} * mh * mh / (dot(m, m) * dot(h, h));
    float streak = 1.0 - smoothstep(${f(path.full)}, ${f(path.none)}, d);
    if (uGlintPath.y > 0.0) {
      // On water as still as this it lies in level strokes, wavering with the waves, that thin out towards the eye.
      float stroke = 0.5 + 0.5 * sin(uGlintPath.y * log2(max(-ray.z, 1.0)) + ${f(path.waver)} * (slope.x - slope.y));
      float thin = mix(${f(path.thin[0])}, ${f(path.thin[1])}, smoothstep(${f(path.thinM[0])}, ${f(path.thinM[1])}, -ray.z));
      streak *= smoothstep(thin, thin + 0.25, stroke);
    }
    float crest = smoothstep(${f(dash.none)}, ${f(dash.full)}, dot(glinting, uSunFlat)) * max(sunward * sunward * sunward, allRound);
    color += uSunGlow * ((${f(path.level)} * streak + ${f(dash.level)} * crest) * lit);
  }
  return color;
}
`;

/** A water's own numbers (WAVES, WATERS), as {@link WATER_GLSL}'s functions take them. */
export interface WaterParams {
  /** Tiles per metre along the line, tiles per doubling of the distance, the swell's and the ripples' slope. */
  readonly wave: Vector4;
  /** Roughness near and far, the facets' lean to the eye near and far. */
  readonly finish: Vector4;
  /** The least rise of the mirrored ray, how grazing the view counts, the share of the clouds mirrored, and of the towers laid over it all. */
  readonly mirror: Vector4;
}

export function waterParams(key: WaterKey): WaterParams {
  const { tileM, tilesPerDoubling } = WAVES[key];
  const { slope, roughness, lean, rise, graze, clouds, towers } = WATERS[key];
  return {
    wave: new Vector4(1 / tileM, tilesPerDoubling, slope[0], slope[1]),
    finish: new Vector4(roughness[0], roughness[1], lean[0], lean[1]),
    mirror: new Vector4(rise, graze, clouds, towers),
  };
}

/** The chunk's uniforms: the look's shared PMREM, the wave tiles, and the material's own drift. */
export function waterUniforms(look: Look, waves: Texture, key: WaterKey): Record<string, IUniform> {
  const { uEnvMap, uEnvMaxLod } = skyLightUniforms(look);
  return { ...cloudMirrorUniforms(look), uEnvMap, uEnvMaxLod, uWaves: { value: waves }, uGlintPath: { value: new Vector2(...WATERS[key].glint) }, uWaveDrift: { value: new Vector4() } };
}

const wrap = (x: number): number => x - Math.floor(x);

/**
 * Move a material's waves to ride time `time` (s): each tile's offset, wrapped to the tile so it
 * stays precise however long the ride. Allocates nothing.
 */
export function advanceWaves(material: ShaderMaterial, key: WaterKey, time: number): void {
  const { swell, ripple } = WAVES[key].drift;
  (material.uniforms.uWaveDrift!.value as Vector4).set(
    wrap(swell[0] * time),
    wrap(swell[1] * time),
    wrap(ripple[0] * time),
    wrap(ripple[1] * time),
  );
}

// The water materials of each look, and whether the preset in force has a PMREM to reflect.
interface WaterRegistry {
  envMap: boolean;
  readonly materials: Set<ShaderMaterial>;
}

const registries = new WeakMap<object, WaterRegistry>();

function registryOf(look: object): WaterRegistry {
  let registry = registries.get(look);
  if (!registry) {
    registry = { envMap: false, materials: new Set() };
    registries.set(look, registry);
  }
  return registry;
}

function apply(material: ShaderMaterial, envMap: boolean): void {
  if (envMap) material.defines[WATER_ENV_DEFINE] = '';
  else delete material.defines[WATER_ENV_DEFINE];
}

/** Make a material with water in it follow {@link setWaterEnvMap}. Returns the material. */
export function reflectSky<M extends ShaderMaterial>(look: object, material: M): M {
  const registry = registryOf(look);
  apply(material, registry.envMap);
  registry.materials.add(material);
  material.addEventListener('dispose', () => registry.materials.delete(material));
  return material;
}

/**
 * Reflect the sky's PMREM (Medium and up), or the sky view's table. A change marks each material
 * for a new program in place of its old one; call it before the preset's programs compile, as
 * setSurfaceQuality does.
 */
export function setWaterEnvMap(look: object, envMap: boolean): void {
  const registry = registryOf(look);
  if (registry.envMap === envMap) return;
  registry.envMap = envMap;
  for (const material of registry.materials) {
    apply(material, envMap);
    material.needsUpdate = true;
  }
}
