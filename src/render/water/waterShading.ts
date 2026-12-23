import { type IUniform, type ShaderMaterial, type Texture, Vector3, Vector4 } from 'three';
import { WATER_FAR_M, WATER_NEAR_M, WAVE_FINE, WAVES } from '../../config';
import { SURFACES, WATER_GLINT, WATERS, type WaterKey } from '../../materials';
import { WAVE_LAYER } from '../bakeMaps';
import { ENV_MAP_GLSL, skyLightUniforms } from '../light/ibl';
import { SLOPE_TILES_GLSL } from '../relief';
import { ANIME, glsl } from '../anime/look';
import { paintedCloudsGlsl, panoramaUniforms } from '../anime/panorama';
import type { Look } from '../toon';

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
//   Low the sky view's table, without the clouds. Only the sky: no hills, trees or houses.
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
${ENV_MAP_GLSL}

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

${paintedCloudsGlsl()}
vec3 waterShade(vec2 slope, vec3 ray, vec3 body, vec4 finish, vec3 mirror, float lit) {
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
  r.y = sqrt(r.y * r.y + mirror.x * mirror.x) + 2.0 * grown.y;
  ${ANIME ? `// The picture's own sky, read higher than it stands: its blue close by, its clouds beyond.
  vec3 up = normalize(vec3(r.x + 0.8 * slope.x, r.y * ${ANIME.mirror.toFixed(2)}, r.z));
  float toSun = smoothstep(-0.1, 0.96, dot(normalize(dir.xz), uSunFlat));
  vec3 paint = mix(mix(${glsl(ANIME.water[0])}, ${glsl(ANIME.water[1])}, smoothstep(0.25, 0.7, toSun)), ${glsl(ANIME.water[2])}, smoothstep(0.74, 1.0, toSun));
  // Lighter and darker with the waves, as strokes.
  paint *= 1.0 + clamp(3.5 * (slope.x + slope.y), -0.22, 0.3) + 0.35 * smoothstep(0.7, 1.0, toSun) * ${ANIME.water[2] === ANIME.water[0] ? '0.0' : '1.0'};
  vec3 color = mix(body, mix(paintedClouds(skyColor(up), up), paint, ${ANIME.water[3].toFixed(2)}), max(fresnel, ${ANIME.water[2] === ANIME.water[0] ? '0.45' : '0.78'}));` : 'vec3 color = mix(body, waterSky(r, grown.x, mirror.z), fresnel);'}

  // Only towards the sun: GGX's denominator (small where a facet mirrors the sun) as a
  // hard-edged path, its waves steeper than the reflection's, so it breaks into streaks, and
  // dashes on the crests that lean to the sun, fading out away from it. Far off, where a wave
  // is thinner than a pixel, the facets level out, or their glints would sparkle.
  float far = dist * ${f(1 / calmM)};
  vec2 glinting = slope / (1.0 + far * far);
  float sunward = dot(dir.xz, uSunFlat);
  if (sunward > 0.0) {
    vec3 h = uSunDir - dir;
    vec3 m = vec3(glinting.x * ${f(path.steepen)}, 1.0, glinting.y * ${f(path.steepen)});
    float mh = dot(m, h);
    float d = 1.0 - ${f(1 - path.roughness ** 4)} * mh * mh / (dot(m, m) * dot(h, h));
    float streak = 1.0 - smoothstep(${f(path.full)}, ${f(path.none)}, d);
    float crest = smoothstep(${f(dash.none)}, ${f(dash.full)}, dot(glinting, uSunFlat)) * sunward * sunward * sunward;
    color += uSunGlow * ((${f(path.level)} * streak + ${f(dash.level)} * crest) * lit);
  }
  ${ANIME?.sparkle ? `{
    float crest = smoothstep(0.55, 0.8, dot(glinting, vec2(0.7, 0.7)) * 9.0);
    color += ${glsl(0xffffff)} * ${ANIME.sparkle.toFixed(2)} * crest * lit;
  }` : ''}
  return color;
}
`;

/** A water's own numbers (WAVES, WATERS), as {@link WATER_GLSL}'s functions take them. */
export interface WaterParams {
  /** Tiles per metre along the line, tiles per doubling of the distance, the swell's and the ripples' slope. */
  readonly wave: Vector4;
  /** Roughness near and far, the facets' lean to the eye near and far. */
  readonly finish: Vector4;
  /** The least rise of the mirrored ray, how grazing the view counts, and the share of the clouds mirrored. */
  readonly mirror: Vector3;
}

export function waterParams(key: WaterKey): WaterParams {
  const { tileM, tilesPerDoubling } = WAVES[key];
  const { slope, roughness, lean, rise, graze, clouds } = WATERS[key];
  return {
    wave: new Vector4(1 / tileM, tilesPerDoubling, slope[0], slope[1]),
    finish: new Vector4(roughness[0], roughness[1], lean[0], lean[1]),
    mirror: new Vector3(rise, graze, clouds),
  };
}

/** The chunk's uniforms: the look's shared PMREM, the wave tiles, and the material's own drift. */
export function waterUniforms(look: Look, waves: Texture): Record<string, IUniform> {
  const { uEnvMap, uEnvMaxLod } = skyLightUniforms(look);
  return { ...panoramaUniforms(), uEnvMap, uEnvMaxLod, uWaves: { value: waves }, uWaveDrift: { value: new Vector4() } };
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
