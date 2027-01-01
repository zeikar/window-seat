import { BackSide, Color, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, NoBlending, ShaderMaterial, Vector2, Vector3, Vector4, type BufferGeometry, type IUniform, type Material, type PerspectiveCamera, type Texture } from 'three';
import {
  NORMAL_MAP_FADE_FAR_M,
  NORMAL_MAP_FADE_NEAR_M,
  EDGE_LIGHT,
  OUTLINE_DARKEN,
  OUTLINE_FADE_FAR_M,
  OUTLINE_FADE_NEAR_M,
  OUTLINE_WIDTH_PX,
  CAMERA_ACROSS_AISLE,
  CAMERA_HEIGHT,
} from '../config';
import {
  ATLAS_MAP_TILES,
  CABIN,
  ORM_OCCLUSION_SCALE,
  ORM_VARIATION,
  SNOW_LIES,
  SURFACE_MAPS,
  STEPPED_HIGHLIGHT,
  SURFACES,
  surfaceAlbedo,
  surfaceDefines,
  surfaceNormalStrength,
  type SurfaceKey,
  type SurfaceParams,
} from '../materials';
import { CARRIAGE, VILLAGE } from '../palette';
import { bakeSurfaceMaps, getBakedTextures } from './bake';
import { STATION_MATTE_BELOW, STATION_MATTE_UV, STATION_PLAIN_UV } from './stationAtlas';
import { surfaceMaps } from './bakeMaps';
import { LEAF_LIGHT_GLSL } from './light/leafLight';
import { CABIN_FRAGMENT_GLSL, CABIN_VERTEX_GLSL, type CabinUniforms } from './light/cabin';
import { ENV_MAP_GLSL, evalSkyLight, installedSkySh, SKY_LIGHT_GLSL, skyLightUniforms } from './light/ibl';
import { receiveShadows, setShadowReceivers, SHADOW_FRAGMENT_GLSL, SHADOW_VERTEX_GLSL } from './light/shadows';
import { GLASS_BLENDING, INK_LEVELS, type Ink } from './post/edges';
import { setWaterEnvMap } from './water/waterShading';
import { PRESETS, type QualityPreset } from './quality';
import { AERIAL_GLSL } from './atmosphere/aerial';
import { WET_GLSL } from './rain/wet';
import { SNOW_COVER_GLSL, SNOW_DEEP_M, SNOW_EDGE_U, SNOW_GLSL, SNOW_MARK_GLSL, SNOW_OPEN_GLSL, SNOW_TRACKS_GLSL } from './snow';
import { LOOK_UNIFORMS_GLSL, NORMAL_GLSL, type LightColorUniforms, type Look } from './toon';
import { SKY_COLOR_GLSL, skyColorUniforms } from './worldMaterials';

// The surface material family (PLAN §6, "Shading model"): one material shades every lit
// surface, a hybrid of anime NPR and physically based shading.
// - Diffuse: the palette's 3-band ramp over `N·L × shadow`, with soft band edges whose width
//   each surface sets; the shadow band is lit by the shadow tint and the ambient, each times the
//   sky light in the normal's direction (light/ibl.ts: the sky's SH irradiance), so shadows stay
//   coloured, never black, and are bluer where they face more sky.
// - Specular: GGX (Smith height-correlated visibility, Schlick Fresnel) from the sun, plus an
//   environment term weighted by an analytic environment BRDF (the split sum's DFG): the sky's
//   PMREM at the roughness's mip where the preset has one, else the analytic sky (worldMaterials'
//   skyColor) in the reflected direction, or on Low the sky light. Metalness workflow; a surface
//   may step its highlight into a hard-edged anime one.
// - Rim: a sun-side Fresnel rim on silhouettes turned to the sun, its strength the palette's.
// - Hooks (#define) for the children of #44 to fill in without touching any call site: normal
//   maps (SURFACE_NORMAL_MAP), sun shadows (SURFACE_SHADOWS), image-based light (SURFACE_IBL,
//   whose defaults #54 filled in) and aerial perspective (SURFACE_AERIAL, whose default is the
//   atmosphere's on every preset: #53, render/atmosphere/aerial.ts). Each child defines its hook
//   and supplies the function ahead of the defaults (SURFACE_HOOKS_GLSL).
// - Normal and ORM maps (#51): a surface whose row has baked maps (materials.ts, SURFACE_MAPS)
//   bends its normal by them, tangent-free, and takes its occlusion, roughness and metalness
//   from them (SURFACE_MAPS_GLSL).
// Material parameters come from src/materials.ts by surface key only; colours from the palette.
// The shared look (uniforms, ramp, palette application) is toon.ts, re-exported here.

export * from './toon';

export interface SurfaceOptions {
  /**
   * Base (albedo) colour, sRGB `0xRRGGBB` from the palette, in place of the surface row's own
   * albedo (a station's roof and its pillars are both painted metal, in their own colours); or a
   * colour of the hour, as one of the look's uniforms, shared by reference.
   */
  readonly color?: number | IUniform<Color>;
  /** A baked texture multiplied into the base colour. */
  readonly map?: Texture;
  /**
   * World-space unit vector towards the light, for surfaces lit by a light of their own rather
   * than the sun (the carriage interior). Shared by reference. Default: the look's sun.
   */
  readonly light?: Vector3;
  /**
   * The colours of a light of its own (lit, shadow tint, ambient), for surfaces lit by
   * something other than the sun and sky. Shared by reference. Default: the look's. Such a
   * surface reflects the room its light fills, not the sky.
   */
  readonly lightColors?: LightColorUniforms;
  /**
   * Multiply the base colour by the geometry's `color` attribute (linear RGB, from palette
   * colours), so differently coloured parts can share one mesh and one draw call.
   */
  readonly vertexColors?: boolean;
  /**
   * Draw without the row's baked normal and ORM maps: flat, with the row's roughness and
   * metalness, as the CPU mirror shades a point (the probe's patches).
   */
  readonly flat?: boolean;
  /**
   * Drawn in ink by the depth edges, where the preset has them (render/post/edges.ts): written
   * into the target's alpha. Only for a surface that carries no hull there; none by default.
   */
  readonly ink?: Ink;
  /**
   * Drawn in the carriage's light (render/light/cabin.ts), with the sun through its window from the
   * direction `sun` (shared by reference). Give it a light of its own too, and geometry with the
   * contact shading (`shadeContacts`).
   */
  readonly cabin?: { readonly uniforms: CabinUniforms; readonly sun: Vector3 };
  /**
   * How strongly the map's own light shines: its alpha is the share of a texel's colour that is
   * lit from elsewhere, 1 for all of it, and the rest shines this many times itself (a lit window,
   * render/houseAtlas.ts). None by default.
   */
  readonly glow?: number;
  /**
   * What of the map is a lamp (#139), which comes on as the hour's `lampsOn` passes its moment
   * ({@link lampU} writes both into a texture coordinate): per kind, where the lit picture lies from
   * the unlit one (u, v), and how much the whole of it shines whatever the map's alpha says (below 0,
   * how strongly it is lit before its moment too: a machine's window); and how strongly, once lit. With that below 0, it is no lamp but film the day shines through, that strongly by daylight
   * and less as the sky darkens (the hour's `paneSky`), with a lamp behind it as strong as the third number.
   * None by default.
   */
  readonly lamps?: { readonly kinds?: readonly Vector4[]; /** How much light the lamps over it lay on all of it (a platform under its tubes), most on what is turned up to them. */ readonly wash?: number };
  /** How deep the shade of a great tree's leaves lies on it (#300; light/leafLight.ts): 1, as on all else, or less on what is there to be read. */
  readonly leaves?: number;
}

/**
 * How many kinds of lamp a map may hold, and how many moments a lamp may come on at: as the evening goes
 * on, and before it the few with which the day ends, at the golden hour ({@link EARLY}).
 */
export const LAMP_KINDS = 8;
export const LAMP_MOMENTS = 32;
export const LAMP_EARLY = 4;
const LAMP_STEPS = LAMP_MOMENTS + LAMP_EARLY;
const LAMP_U = 64;
/**
 * Added to `u`, a surface's vertex takes no ink where its material has some: a thing too thin for a line round it,
 * in the mesh of others that have one. A whole number, so the map's repeat reads the same texel; far past any repeat of its own.
 */
export const NO_INK_U = 1024;

/** The moments before the evening's, as {@link lampU} takes them: from −1 up to 0, which is the evening's first. */
export const EARLY = -1;

/** The hour's `lampsOn` from which the lamps cast light about them: only windows, which cast none, are lit before (render/lamps.ts). */
export const LAMPS_CAST_FROM = 0.02;

/** A lamp's `u` in its texture: `u` (0–1) with the lamp's kind and moment (0–1, or one before from {@link EARLY}) written into its whole part. */
export function lampU(u: number, kind: number, moment: number): number {
  const step = moment < 0 ? LAMP_MOMENTS + Math.min(Math.floor((moment - EARLY) * LAMP_EARLY), LAMP_EARLY - 1) : Math.min(Math.floor(moment * LAMP_MOMENTS), LAMP_MOMENTS - 1);
  return u - (LAMP_U + kind * LAMP_STEPS + step);
}
/** The hour's `lampsOn` at which the lamp written in a `u` comes on, or null where it holds none: as the vertex shader has it. */
export function lampOnAt(u: number): number | null {
  if (u >= 1 - LAMP_U) return null;
  const moment = ((-Math.floor(u) - LAMP_U) % LAMP_STEPS) / LAMP_MOMENTS;
  return moment < 1 ? LAMPS_CAST_FROM + 0.95 * moment : 0.096 * moment - 0.093;
}
/**
 * Washing on its pole (#348): at which wetness (`wet`) and, with the evening, at which of the hour's `lampsOn` (`dark`) it is taken in, each house at its own
 * moment between the two and over `over` of either, its sheets one after another; all of it in well before dusk's `lampsOn` and under the thinnest rain, and none by a clear golden hour. So many
 * moments there are, and so long a step its length is told in (m).
 */
export const WASHING_IN = { wet: [0.015, 0.16], dark: [0.1, 0.36], over: 0.02, moments: 32, stepM: 0.02 } as const;
const WASH_V = 64;
/** A `v` of the map with a sheet's moment (0–1) written into its whole part, and how far under its pole this corner of it hangs (m). */
export function washingV(v: number, moment: number, drop: number): number {
  return v - (WASH_V + Math.min(Math.floor(moment * WASHING_IN.moments), WASHING_IN.moments - 1) + WASHING_IN.moments * Math.round(drop / WASHING_IN.stepM));
}
/** What is written there instead for the plants in the pots by a door, past any sheet: they are in all winter (#369). */
const TENDER = 4000;
export const tenderV = (v: number): number => v - (WASH_V + TENDER);
/** How far in the washing written in a `v` is, 0–1, as the vertex shader has it, and how far under its pole this corner hangs when out (m); null for none. */
export function washingIn(v: number, wet: number, lampsOn: number): { in: number; drop: number } | null {
  if (v >= 1 - WASH_V) return null;
  const sheet = -Math.floor(v) - WASH_V;
  if (sheet >= TENDER) return null;
  const moment = (sheet % WASHING_IN.moments) / WASHING_IN.moments;
  const by = ([a, b]: readonly [number, number], x: number): number => Math.min(Math.max((x - a - (b - a - WASHING_IN.over) * moment) / WASHING_IN.over, 0), 1);
  return { in: Math.max(by(WASHING_IN.wet, wet), by(WASHING_IN.dark, lampsOn)), drop: Math.floor(sheet / WASHING_IN.moments) * WASHING_IN.stepM };
}
/** How much a kind of a map's lamps shines that is no lamp but grown land: next to nothing, which keeps it out of the `wash`, and by which it is known (#300): no puddle lies on it, and a low light falls on it as on the open fields. */
export const LAND = 1e-4;
/**
 * How high the sun stands (its direction's y) where its light goes by the shape of a rise of such land, and below which it hardly does, and how much is left of
 * that shape then: the fields are lit as level ground leaning a little (relief.ts), and by a low sun or the moon a steep green end would stand out of them like a lamp.
 * `graze`: from where up such a light reaches the turf at all; one as low as the moon's passes over it, as it does over the fields' blades, whose own shade leaves them `shade` as bright.
 */
const LAND_LOW = { from: 0.12, whole: 0.45, left: 0.04, graze: [0.11, 0.2], shade: 0.74 } as const;
const NO_LAMPS: readonly Vector4[] = Array.from({ length: LAMP_KINDS }, () => new Vector4());

/**
 * What a surface's environment specular reflects (config.ts, `envSpecular` and `pmremSize`):
 * the sky's PMREM, read with the GPU's SH (`map`: SURFACE_ENV_MAP and SKY_LIGHT_MAP); the
 * analytic sky (`sky`: SURFACE_ENV_SPECULAR); or the sky light at the normal (`flat`: Low's).
 */
export type SurfaceEnv = 'flat' | 'sky' | 'map';

// The preset's surface defines, per look, and the materials that follow them.
interface SurfaceRegistry {
  env: SurfaceEnv;
  normalMaps: boolean;
  readonly materials: Set<ShaderMaterial>;
  /** Whether the depth edges ink the large objects, in place of their hulls ({@link setDepthEdges}). */
  depthEdges: boolean;
  /** The large objects' outline materials, drawn only without the depth edges. */
  readonly largeOutlines: Set<ShaderMaterial>;
  /** The viewport (CSS px) every outline's width is measured in ({@link setOutlineViewport}). */
  readonly viewport: IUniform<Vector2>;
  /** One pixel of the target, in those CSS px: what a wire is never drawn thinner than. */
  readonly targetPixel: IUniform<number>;
}

const registries = new WeakMap<Look, SurfaceRegistry>();
/** The normal-map defines of each material with baked maps, in force where the preset has them. */
const mapDefines = new WeakMap<ShaderMaterial, Readonly<Record<string, string>>>();

function registryOf(look: Look): SurfaceRegistry {
  let registry = registries.get(look);
  if (!registry) {
    registry = {
      env: 'flat',
      normalMaps: false,
      materials: new Set(),
      depthEdges: false,
      largeOutlines: new Set(),
      viewport: { value: new Vector2(1280, 720) },
      targetPixel: { value: 1 },
    };
    registries.set(look, registry);
  }
  return registry;
}

function setEnvDefines(material: ShaderMaterial, env: SurfaceEnv): void {
  delete material.defines.SURFACE_ENV_SPECULAR;
  delete material.defines.SURFACE_ENV_MAP;
  delete material.defines.SKY_LIGHT_MAP;
  if (env === 'sky') material.defines.SURFACE_ENV_SPECULAR = '';
  if (env === 'map') {
    material.defines.SURFACE_ENV_MAP = '';
    material.defines.SKY_LIGHT_MAP = '';
  }
}

function setMapDefines(material: ShaderMaterial, on: boolean): void {
  const defines = mapDefines.get(material);
  if (!defines) return;
  for (const [name, value] of Object.entries(defines)) {
    if (on) material.defines[name] = value;
    else delete material.defines[name];
  }
}

/**
 * Put a quality preset's surface defines in force on every surface material of the look, and
 * on those made from now on: on Medium and up the sky's environment specular, from its PMREM
 * where `envMap` says the preset has one (light/ibl.ts, SkyLight.envMap), else the analytic
 * sky; on Low the sky light (config.ts, `envSpecular`); the sun's cast shadows on every
 * receiver (this family's sun-lit surfaces, the ground and the waterside) where the preset has
 * cascades (render/light/shadows.ts); and the baked normal and ORM maps on Medium and up, the
 * rows' flat values on Low (`normalMaps`). Call before the preset's programs compile
 * (Engine.setQuality compiles them); a change marks each material for a new program. Each
 * preset has one environment variant, so its define replaces a program rather than adding one.
 */
export function setSurfaceQuality(look: Look, preset: QualityPreset, envMap = false): void {
  setShadowReceivers(look, PRESETS[preset].shadows.cascades > 0);
  setWaterEnvMap(look, envMap && PRESETS[preset].pmremSize > 0);
  const registry = registryOf(look);
  const settings = PRESETS[preset];
  const { normalMaps } = settings;
  const env: SurfaceEnv = !settings.envSpecular ? 'flat' : envMap && settings.pmremSize > 0 ? 'map' : 'sky';
  if (registry.env === env && registry.normalMaps === normalMaps) return;
  const freeMaps = registry.normalMaps && !normalMaps;
  registry.env = env;
  registry.normalMaps = normalMaps;
  for (const material of registry.materials) {
    if (!('SURFACE_CABIN' in material.defines)) setEnvDefines(material, env);
    setMapDefines(material, normalMaps);
    material.needsUpdate = true;
  }
  const maps = mapTexturesOf(registry);
  // The first preset that draws the maps bakes them (once), before its programs compile.
  if (normalMaps && maps.length > 0) bakeSurfaceMaps();
  // A preset that draws the rows flat frees the shared map textures' GPU copies, as switching
  // back must leave no more than the switch made; they keep their data, and a preset that
  // draws them again uploads them again (Engine.compile, through surfaceTextures).
  if (freeMaps) for (const map of maps) map.dispose();
}

function mapTexturesOf(registry: SurfaceRegistry): Texture[] {
  const maps = new Set<Texture>();
  for (const material of registry.materials) {
    const map = material.uniforms.uSurfaceMaps?.value as Texture | undefined;
    if (map) maps.add(map);
  }
  return [...maps];
}

/**
 * The textures the look's surfaces draw on the preset in force, in view or not: every surface's
 * own (its `map`) and the shared normal and ORM maps (none where it draws them flat), for the engine
 * to upload as it compiles a preset's programs, so nothing is made at the next frame, nor when a
 * surface first comes into view (a station's, when the ride first reaches one).
 */
export function surfaceTextures(look: Look): Texture[] {
  const registry = registryOf(look);
  const textures = new Set<Texture>(registry.normalMaps ? mapTexturesOf(registry) : []);
  for (const material of registry.materials) {
    const map = material.uniforms.uMap?.value as Texture | undefined;
    if (map) textures.add(map);
  }
  return [...textures];
}

/** Whether the look's surfaces reflect the sky, from its PMREM or analytically (see {@link setSurfaceQuality}). */
export function surfaceEnvSpecular(look: Look): boolean {
  return registryOf(look).env !== 'flat';
}

/** What the look's surfaces reflect (see {@link setSurfaceQuality}). */
export function surfaceEnv(look: Look): SurfaceEnv {
  return registryOf(look).env;
}

/** Whether the look's surfaces draw their baked normal and ORM maps (see {@link setSurfaceQuality}). */
export function surfaceNormalMaps(look: Look): boolean {
  return registryOf(look).normalMaps;
}

/**
 * Whether the depth edges draw (render/post/edges.ts): the large objects' hulls give way to them,
 * so no line is drawn twice, and come back without them. Only a flag on their materials: three
 * leaves an invisible material's meshes out of the frame, and nothing is built or freed.
 */
export function setDepthEdges(look: Look, on: boolean): void {
  const registry = registryOf(look);
  registry.depthEdges = on;
  for (const material of registry.largeOutlines) material.visible = !on;
}

/** Tell the look's outlines the viewport's size (CSS px), which their width is measured in, and its pixel ratio, which the wires' least width is. */
export function setOutlineViewport(look: Look, width: number, height: number, pixelRatio = 1): void {
  const { viewport, targetPixel } = registryOf(look);
  viewport.value.set(width, height);
  targetPixel.value = 1 / pixelRatio;
}

const SURFACE_VERTEX = /* glsl */ `
varying vec3 vNormalW;
varying vec3 vWorld;
varying vec2 vUv;
uniform float uMapped;
varying vec3 vTint;
#ifdef SURFACE_NORMAL_MAP
  varying vec3 vMapPos;
#endif
uniform float uEnvSky;
varying vec3 vSkyEven;
varying vec3 vSkyOdd;
uniform vec3 uBounce;
// How strongly the map's own light shines (its alpha: 1 for none), 0 for none; and its lamps (lampU).
uniform float uGlow;
uniform float uLampsOn;
uniform float uTakenIn;
uniform vec4 uLamps[${LAMP_KINDS}];
uniform float uLampWash;
uniform vec3 uPaneSky;
uniform vec3 uFilmLamp;
flat varying vec2 vGlow;
flat varying vec3 vPane;
${SNOW_MARK_GLSL}
${CABIN_VERTEX_GLSL}
${NORMAL_GLSL}
${SHADOW_VERTEX_GLSL}
${SKY_LIGHT_GLSL}

void main() {
  vTint = color;
  vec4 local = vec4(position, 1.0);
  vec3 n = normal;
  #ifdef USE_INSTANCING
    local = vec4((instanceMatrix * local).xyz, 1.0);
    n = transformNormal(mat3(instanceMatrix), n);
  #endif
  vec4 world = modelMatrix * local;
  vNormalW = normalize(transformNormal(mat3(modelMatrix), n));
  // Snow (render/snow.ts) lies thick on a roof, over its slopes and the tops of their edges.
  vSnow = 0.0;
  if (uSnow > 0.0 && uEnvSky > 0.5) {
    vSnow = snowMark(normal);
    if (abs(vSnow + 1.0) < 0.5 || (vSnow > 1.5 && vSnow < 2.5)) world.y += ${SNOW_DEEP_M.toFixed(3)};
  }
  vWorld = world.xyz;
  #ifdef SURFACE_CABIN
    vCabinOpen = cabinOpen;
    vCabin = local.xyz;
  #endif
  // The sky light at the vertex's normal (light/ibl.ts), for both faces: its even and odd bands,
  // the back's light being even − odd. A light of its own (uEnvSky 0) takes 1, no sky.
  vec3 skyEven, skyOdd;
  skyLightParts(vNormalW, skyEven, skyOdd);
  // With it the sunlit ground's, on the face turned down to it: max(-n.y, 0)² in the same two parts.
  vec3 below = (0.5 * vNormalW.y * abs(vNormalW.y)) * uBounce;
  vSkyEven = mix(vec3(1.0), skyEven + abs(below), uEnvSky);
  vSkyOdd = (skyOdd - below) * uEnvSky;
  vUv = uv;
  #ifdef USE_INSTANCING
    // An instance's own place in the texture, in its matrix's unused bottom row (0 but where a
    // layer writes it: render/forests.ts, whose trees share an atlas): a shift, and a scale of v.
    vUv += vec2(instanceMatrix[0].w, instanceMatrix[1].w + instanceMatrix[2].w * uv.y);
  #endif
  vGlow = vec2(uGlow, 0.0);
  vPane = vec3(1.0);
  if (uMapped > 0.5) {
    // Lamps close over it light the whole of it, their light laid on by the way it faces.
    if (uLampWash > 0.0) vGlow = vec2(uLampWash * smoothstep(0.06, 0.2, uLampsOn) * (0.6 + 0.4 * vNormalW.y), 1.0);
    if (vUv.y < -${WASH_V - 1}.0) {
      // A sheet of washing (washingV): drawn up to its pole as it grows wet or dark, and once it is in, nothing.
      float sheet = -floor(vUv.y) - ${WASH_V}.0;
      vUv.y = fract(vUv.y);
      if (sheet >= ${TENDER}.0) {
        if (uSnow > 0.0) world.xyz = vec3(0.0);
      } else {
        const vec2 from = vec2(${WASHING_IN.wet[0]}, ${WASHING_IN.dark[0]});
        const vec2 last = vec2(${WASHING_IN.wet[1]}, ${WASHING_IN.dark[1]}) - ${WASHING_IN.over};
        vec2 taken = clamp((vec2(uTakenIn, uLampsOn) - mix(from, last, mod(sheet, ${WASHING_IN.moments}.0) / ${WASHING_IN.moments}.0)) / ${WASHING_IN.over}, 0.0, 1.0);
        float up = max(taken.x, taken.y);
        world.y += up * floor(sheet / ${WASHING_IN.moments}.0) * ${WASHING_IN.stepM};
        if (up >= 1.0) world.xyz = vec3(0.0);
      }
      vWorld = world.xyz;
    }
    if (vUv.x < -${LAMP_U - 1}.0) {
      float lamp = -floor(vUv.x) - ${LAMP_U}.0;
      vUv.x = fract(vUv.x);
      vec4 kind = uLamps[int(lamp / ${LAMP_STEPS}.0)];
      float moment = mod(lamp, ${LAMP_STEPS}.0) / ${LAMP_MOMENTS}.0;
      // From 1 on, the moments before the evening's: the day's last, all of them past by LAMPS_CAST_FROM.
      float on = step(moment < 1.0 ? ${LAMPS_CAST_FROM} + 0.95 * moment : 0.096 * moment - 0.093, uLampsOn);
      vUv += on * kind.xy;
      // What moves to another picture with no light of its own, a flower that shuts, is lit as all about it is.
      bool shuts = kind.y != 0.0 && kind.z == 0.0 && kind.w == 0.0;
      if (!shuts) vGlow = vec2(mix(max(-kind.z, 0.0), kind.w, on), kind.z);
      if (kind.w < 0.0) {
        const vec3 luma = vec3(0.2126, 0.7152, 0.0722); // palette-guard: not a colour
        float day = dot(uPaneSky, luma);
        vGlow = vec2(on * kind.z - kind.w * day * day, 0.0);
        vPane = mix(vPane, uFilmLamp, on * step(1e-3, kind.z));
      }
      // A pane not lit has the hour's sky lying in it.
      if (!shuts && lamp >= ${LAMP_STEPS}.0 && vGlow.x <= 0.0) vPane = uPaneSky;
    }
  }
  #ifdef SURFACE_NORMAL_MAP
    // The object's own position (a chunk's, which stays put as the world streams past), for a
    // projected tile.
    vMapPos = local.xyz;
  #endif
  gl_Position = projectionMatrix * viewMatrix * world;
  sunShadowVertex(vWorld, vNormalW, -(viewMatrix * world).z);
}
`;

/**
 * The analytic ramp: the palette's three levels with soft edges, `w` either side of each edge
 * (at least a pixel's worth of `x`, so an edge is never aliased). The CPU mirror is
 * {@link surfaceRampLevel}.
 */
export const SURFACE_RAMP_GLSL = /* glsl */ `
float surfaceRamp(float x, float softness) {
  float w = max(fwidth(x), max(softness, uRampSoft));
  float a = smoothstep(uRampEdges.x - w, uRampEdges.x + w, x);
  float b = smoothstep(uRampEdges.y - w, uRampEdges.y + w, x);
  return uRampLevels.x + (uRampLevels.y - uRampLevels.x) * a + (uRampLevels.z - uRampLevels.y) * b;
}
`;

/**
 * GGX specular: the normal distribution, Smith height-correlated visibility and Schlick's
 * Fresnel, and an analytic environment BRDF (Karis, "Physically Based Shading on Mobile",
 * 2014), whose scale and bias weight the reflected environment. Fresnel rises to `f90` at
 * grazing, which is 1 unless the reflectance is under 2%: as in Filament, so low a reflectance
 * is read as micro-shadowing (grass blades, a moquette's pile hide their own grazing sheen).
 * Mirrored by {@link ggxD}, {@link smithV}, {@link schlickFresnel}, {@link fresnel90} and
 * {@link envBrdf}.
 */
export const SURFACE_BRDF_GLSL = /* glsl */ `
#define SURFACE_PI 3.141592653589793
float ggxD(float ndh, float a) {
  float a2 = a * a;
  float d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / (SURFACE_PI * d * d);
}
float smithV(float ndl, float ndv, float a) {
  float a2 = a * a;
  float gv = ndl * sqrt(ndv * ndv * (1.0 - a2) + a2);
  float gl = ndv * sqrt(ndl * ndl * (1.0 - a2) + a2);
  return 0.5 / max(gv + gl, 1e-5);
}
vec3 schlickFresnel(vec3 f0, float f90, float vdh) {
  float c = 1.0 - vdh;
  float c2 = c * c;
  return f0 + (f90 - f0) * (c2 * c2 * c);
}
vec2 envBrdf(float ndv, float roughness) {
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022); // palette-guard: not a colour
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04); // palette-guard: not a colour
  vec4 r = roughness * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * ndv)) * r.x + r.y;
  return vec2(-1.04, 1.04) * a004 + r.zw;
}
`;

/**
 * The hooks' defaults: today's look. A child of #44 that fills one in defines its macro and
 * supplies the function (and its uniforms) ahead of these, in createSurfaceMaterial, so no call
 * site changes:
 * - SURFACE_NORMAL_MAP (normal maps, #51; SURFACE_MAPS_GLSL): `vec3 surfaceNormal(vec3 n)`, the
 *   shading normal from the geometry's, bent by the map at the row's strength
 *   (`uNormalStrength`), and `vec3 surfaceOrm()`, the occlusion, roughness and metalness (the
 *   row's, and no occlusion, by default).
 * - SURFACE_SHADOWS (sun shadows, #55): `float surfaceShadow()`, 0 in the sun's shadow, 1 in
 *   its light; the diffuse ramps `N·L × shadow`, so a cast shadow lands in the shadow band.
 *   Filled in by SURFACE_SHADOW_GLSL on the sun-lit surfaces, where the preset has shadows.
 * - SURFACE_IBL (image-based light, #54, which filled in its defaults): `vec3
 *   surfaceSkyLight(vec3 n)`, the sky light that the shadow tint and the ambient are multiplied
 *   by (1 for a surface with a light of its own): the default's, at the geometry's normal,
 *   evaluated per vertex, and `vec3 surfaceEnvRadiance(vec3
 *   r, vec3 n, float a, vec3 sky)`, the radiance reflected (`sky` is the sky light at `n`).
 * - SURFACE_AERIAL (aerial perspective, #53): `vec3 surfaceAerial(vec3 color, vec3 world)`. Its
 *   default is the atmosphere's aerial perspective and height fog (render/atmosphere/aerial.ts),
 *   on every preset; the hook is left for a preset that would draw it otherwise.
 */
export const SURFACE_HOOKS_GLSL = /* glsl */ `
#ifndef SURFACE_NORMAL_MAP
vec3 surfaceNormal(vec3 n) { return n; }
vec3 surfaceOrm() { return vec3(1.0, uRoughness, uMetalness); }
#endif
#ifndef SURFACE_SHADOWS
float surfaceShadow() { return 1.0; }
#endif
#ifndef SURFACE_IBL
// The sky light (light/ibl.ts) for a surface the sky lights, 1 for a light of its own (the
// carriage, uEnvSky 0), which lights the shadow band with its own tint alone: evaluated per
// vertex at the geometry's normal (the SH is smooth, and nine texel reads a fragment are not),
// the face turned away taking the back's.
vec3 surfaceSkyLight(vec3 n) { return max(vSkyEven + (gl_FrontFacing ? vSkyOdd : -vSkyOdd), 0.0); }
vec3 surfaceEnvRadiance(vec3 r, vec3 n, float a, vec3 sky) {
  // A surface with a light of its own reflects the room that light fills: half lit, half in its
  // shadow tint. Others reflect the sky.
  vec3 room = mix(uShadowTint, uSunColor, 0.5) + uAmbient;
  #if defined(SURFACE_ENV_MAP)
    // The sky's PMREM at the roughness's mip (the maps', √a), leaning to the normal as three's
    // getIBLRadiance does.
    return mix(room, envMapRadiance(normalize(mix(r, n, a * a)), sqrt(a)), uEnvSky);
  #elif defined(SURFACE_ENV_SPECULAR)
    // The analytic sky in the reflected direction, leaning to the normal as roughness widens
    // the lobe.
    return mix(room, skyColor(normalize(mix(r, n, a))), uEnvSky);
  #else
    // Low: the sky light at the normal (what lights the shadow band), free.
    return mix(room, (uShadowTint + uAmbient) * sky, uEnvSky);
  #endif
}
#endif
#ifndef SURFACE_AERIAL
vec3 surfaceAerial(vec3 color, vec3 world) { return applyAtmosphereAt(color, world); }
#endif
`;

/**
 * The normal-map hook (SURFACE_NORMAL_MAP, #51): the row's baked normal and ORM maps
 * (render/bakeMaps.ts), two layers of an array texture (`uMapLayer` and the next), sampled at
 * the UVs or, for a projected tile (materials.ts, PROJECTED_MAP_TILES: concrete, asphalt;
 * `uMapScale` above 0), at the object's position across the face's main axis, `uMapScale` tiles
 * a metre; below 0, the station's atlas's, whose bands alone have maps (stationAtlas.ts, STATION_MAP_SCALE). The projection is picked by a uniform, not a define, so it adds no program variant. The normal is bent in a cotangent frame built from
 * screen-space derivatives (Schüler, "Followup: Normal Mapping Without Precomputed Tangents",
 * 2013, as three's perturbNormal2Arb), so neither instanced nor custom geometry needs a tangent
 * attribute. The map holds slopes up to 1, scaled by `uNormalStrength`, and the bend fades out
 * with view distance (config.ts, NORMAL_MAP_FADE_*): on distant, minified surfaces a derivative
 * frame shimmers. Seen from behind, the relief is a relief seen from behind.
 */
export const SURFACE_MAPS_GLSL = /* glsl */ `
#ifdef SURFACE_NORMAL_MAP
#define SURFACE_MAP_PLAIN ${STATION_PLAIN_UV.map(glslFloat).join(', ')}
#define SURFACE_MAP_MATTE ${STATION_MATTE_UV.map(glslFloat).join(', ')}
#define SURFACE_MAP_MATTE_BELOW ${glslFloat(STATION_MATTE_BELOW)}
uniform sampler2DArray uSurfaceMaps;
uniform float uMapLayer;
uniform float uMapScale;
varying vec3 vMapPos;
vec2 surfaceMapUv() {
  // The face's own normal, from the derivatives, so a face takes one projection whole. Taken
  // outside any branch (derivatives are undefined in one), and picked by a select, not an if.
  vec3 f = abs(cross(dFdx(vMapPos), dFdy(vMapPos)));
  vec2 p = f.x > f.y && f.x > f.z ? vMapPos.zy : (f.y > f.z ? vMapPos.xz : vMapPos.xy);
  // The maps are of an atlas's upper part alone where it is that many times higher: past it, one plain spot of them, or further down a matte one.
  float v = 1.0 - (1.0 - vUv.y) * -uMapScale;
  vec2 part = uMapScale < 0.0 ? (v < 0.0 ? (v < SURFACE_MAP_MATTE_BELOW ? vec2(SURFACE_MAP_MATTE) : vec2(SURFACE_MAP_PLAIN)) : vec2(vUv.x, v)) : vUv;
  return uMapScale > 0.0 ? p * uMapScale : part;
}
vec3 surfaceNormal(vec3 n) {
  vec2 uv = surfaceMapUv();
  vec3 m = texture(uSurfaceMaps, vec3(uv, uMapLayer)).xyz * 2.0 - 1.0;
  float fade = 1.0 - smoothstep(SURFACE_MAP_FADE_NEAR, SURFACE_MAP_FADE_FAR, length(vWorld - cameraPosition));
  vec2 slope = m.xy / max(m.z, 0.5) * (uNormalStrength * fade * (gl_FrontFacing ? 1.0 : -1.0));
  vec3 dp1 = dFdx(vWorld);
  vec3 dp2 = dFdy(vWorld);
  vec2 duv1 = dFdx(uv);
  vec2 duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, n);
  vec3 dp1perp = cross(n, dp1);
  vec3 t = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 b = dp2perp * duv1.y + dp1perp * duv2.y;
  float size = max(dot(t, t), dot(b, b));
  return size > 0.0 ? normalize(n + (t * slope.x + b * slope.y) * inversesqrt(size)) : n;
}
vec3 surfaceOrm() {
  vec3 orm = texture(uSurfaceMaps, vec3(surfaceMapUv(), uMapLayer + 1.0)).rgb;
  return vec3(orm.r * SURFACE_OCCLUSION_SCALE, orm.gb);
}
#endif
`;

/**
 * The sun shadow hook (#55): the shared receiver GLSL (render/light/shadows.ts), and the hook
 * reading it. Only a sun-lit surface on a preset with shadows defines SURFACE_SHADOWS.
 */
export const SURFACE_SHADOW_GLSL = /* glsl */ `
${SHADOW_FRAGMENT_GLSL}
#ifdef SURFACE_SHADOWS
float surfaceShadow() { return sunShadow(); }
#endif
`;

const SURFACE_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform vec3 uBaseColor;
uniform float uRoughness;
uniform float uMetalness;
uniform float uF0;
uniform float uRim;
uniform float uRampSoftness;
uniform float uNormalStrength;
uniform float uEnvSky;
// Its ink level, 0 for none.
uniform float uInk;
uniform float uTinted;
uniform sampler2D uMap;
uniform float uMapped;
// How strongly the map's own light shines (its alpha: 1 for none), 0 for none; and how much of the whole does.
flat varying vec2 vGlow;
// The hour's sky in a pane, white for all else.
flat varying vec3 vPane;
varying vec3 vNormalW;
varying vec3 vWorld;
varying vec2 vUv;
varying vec3 vSkyEven;
varying vec3 vSkyOdd;
varying vec3 vTint;
${AERIAL_GLSL}
${SKY_COLOR_GLSL}
${ENV_MAP_GLSL}
${SURFACE_RAMP_GLSL}
${SURFACE_BRDF_GLSL}
${SURFACE_MAPS_GLSL}
${SURFACE_SHADOW_GLSL}
${SURFACE_HOOKS_GLSL}
${WET_GLSL}
${SNOW_GLSL}
varying float vSnow;
${SNOW_TRACKS_GLSL}
${SNOW_OPEN_GLSL}
${SNOW_COVER_GLSL}
${LEAF_LIGHT_GLSL}
uniform vec4 uLeafAt;
uniform float uLeafShare;

void main() {
  vec3 base = uBaseColor;
  // An untinted surface's is not read: its geometry need hold no colours, what then stands in the attribute is anyone's, and
  // a white one laid over a face is not 1 to the last bit.
  if (uTinted > 0.5) base *= vTint;
  vec4 texel = vec4(1.0);
  if (uMapped > 0.5) {
    texel = texture2D(uMap, vUv);
    base *= texel.rgb * vPane;
  }
  vec3 n = normalize(vNormalW);
  if (!gl_FrontFacing) n = -n;
  // The shape's own turn, before any map stirs it, and how round it is here: how fast it turns over the surface (1/m), 0 on a flat face.
  vec3 turn = n;
  // What is thinner than a drawn band, a pipe or a bolt, has none either: it would be a broken line of a pixel's parts.
  float bend = length(fwidth(turn)) / max(length(fwidth(vWorld)), 1e-6);
  float round = smoothstep(${EDGE_LIGHT.band.round.map((v) => v.toFixed(2)).join(', ')}, bend) * (1.0 - smoothstep(${EDGE_LIGHT.band.thin.map((v) => v.toFixed(2)).join(', ')}, bend));
  n = surfaceNormal(n);
  // Grown land in a map (LAND) lies in the light of the fields about it.
  bool land = false;
  float reached = 1.0;
  if (uMapped > 0.5) {
    land = vGlow.y < 0.0 && vGlow.y > ${(-2 * LAND).toFixed(4)};
    float own = mix(${LAND_LOW.left.toFixed(2)}, 1.0, smoothstep(${LAND_LOW.from.toFixed(2)}, ${LAND_LOW.whole.toFixed(2)}, uSunDir.y));
    if (land) {
      n = normalize(vec3(n.x * own, mix(1.0, n.y, own), n.z * own));
      reached = smoothstep(${LAND_LOW.graze.map((v) => v.toFixed(2)).join(', ')}, uSunDir.y);
      base *= mix(${LAND_LOW.shade.toFixed(2)}, 1.0, reached);
    }
  }
  // Occlusion (of the sky's light), roughness and metalness: the baked ORM map's, or the row's.
  vec3 orm = surfaceOrm();
  // Snow lies on it in winter (render/snow.ts), over its colour and its relief alike.
  float white = 0.0;
  float hollow = 0.0;
  #ifndef SURFACE_CABIN
  if (uSnow > 0.0 && uEnvSky > 0.5) {
    white = snowCover(turn, vWorld, vSnow, uMapped > 0.5, bend, hollow);
    if (vUv.x > ${SNOW_EDGE_U / 2}.0 && vUv.x < ${NO_INK_U / 2}.0) white = snowOpen(vWorld);
    // Leaves drawn on an upright face are lit from above: it lies on the lighter of them.
    if (uMapped > 0.5 && turn.y - abs(normalize(cross(dFdx(vWorld), dFdy(vWorld))).y) > 0.3) white *= smoothstep(${SNOW_LIES.hedge.map((v) => v.toFixed(2)).join(', ')}, texel.g) * step(1.1 * texel.r, texel.g);
    if (white > 0.0 && vSnow < 0.5 && hollow <= 0.0) hollow = snowSlope(turn, linePlace(vWorld), vWorld.y + 1.0);
    hollow *= white;
    base = mix(base, snowWhite(hollow), white);
    n = normalize(mix(n, turn, white));
    orm = mix(orm, vec3(1.0, 0.9, 0.0), white); // palette-guard: not a colour
  }
  #endif
  vec3 v = normalize(cameraPosition - vWorld);
  vec3 l = uSunDir;
  float nl = dot(n, l);
  float ndl = clamp(nl, 0.0, 1.0);
  float shadow = surfaceShadow();
  shadow *= reached;

  // Diffuse: the ramp, with the shadow band lit by the shadow tint and the ambient, both the
  // sky's light (each times the sky light at the normal, #54), which a crevice's occlusion dims
  // (and the sun's, by part of it). A ridge (over 1) keeps the sky light it gains beyond the
  // sun's share in the light too, so a shadow never brightens it.
  // A cast shadow's edge widens the ramp's antialiasing (its fwidth), which must not lift a pixel
  // the sun alone leaves lower (a normal map puts many just under a band's edge): no shadow
  // brightens (without shadows, the shadow is 1 and the level the same).
  float level = surfaceRamp(ndl * shadow, uRampSoftness);
  #ifdef SURFACE_SHADOWS
    level = min(level, surfaceRamp(ndl, uRampSoftness));
  #endif
  if (white > 0.0) level = mix(level, snowLit(level, hollow), white);
  // Under a great tree the sun lies in patches, whose soft edges the ramp's steps would harden: they take from the light itself.
  if (uLeafAt.y > 0.0 && uEnvSky > 0.5) {
    float leaves = leafLight(vWorld.x, vWorld.y + ${CAMERA_HEIGHT.toFixed(3)}, vWorld.z + ${CAMERA_ACROSS_AISLE.toFixed(3)}, l, uLeafAt, 1.0);
    leaves = 1.0 - uLeafShare * (1.0 - leaves);
    level *= leaves;
    shadow *= leaves;
  }
  vec3 sky = surfaceSkyLight(n);
  // White land all about throws the light back: on a roof the snow is not much darker than on the ground, which has all of it.
  if (white > 0.0) sky = mix(sky, vec3(1.0), ${SNOW_LIES.thrown.toFixed(2)} * white); // palette-guard: not a colour
  vec3 tint = uShadowTint * sky;
  float sunOcclusion = 1.0 - SURFACE_SUN_OCCLUSION * (1.0 - orm.r);
  vec3 sunLight = uSunColor * sunOcclusion + tint * max(orm.r - sunOcclusion, 0.0);
  vec3 light = mix(tint * orm.r, sunLight, level) + uAmbient * sky * orm.r;
  vec3 color = base * (1.0 - orm.b) * light + (1.0 - level) * uShadowLift * tint;

  // The sun's specular. The ramp's light is the sun's irradiance over π, so the lobe is × π.
  float a = max(orm.g * orm.g, 0.002);
  float ndv = max(dot(n, v), 1e-4);
  vec3 h = normalize(l + v);
  float ndh = clamp(dot(n, h), 0.0, 1.0);
  float vdh = clamp(dot(v, h), 0.0, 1.0);
  vec3 f0 = mix(vec3(uF0), base, orm.b);
  float f90 = clamp(50.0 * dot(f0, vec3(0.33)), 0.0, 1.0);
  float lobe = SURFACE_PI * ggxD(ndh, a) * smithV(ndl, ndv, a) * ndl * shadow;
  #ifdef SURFACE_STEPPED_HIGHLIGHT
    // A hard-edged highlight: flat where the lobe passes the step, antialiased over a pixel.
    float edge = max(fwidth(lobe), SURFACE_STEP_EDGE);
    lobe = smoothstep(SURFACE_STEP_AT - edge, SURFACE_STEP_AT + edge, lobe) * SURFACE_STEP_LEVEL;
  #endif
  color += schlickFresnel(f0, f90, vdh) * lobe * uSunColor * uSpecularIntensity;

  // The environment's specular, occluded as the sky's light is.
  vec2 env = envBrdf(ndv, orm.g);
  color += (f0 * env.x + f90 * env.y) * surfaceEnvRadiance(reflect(-v, n), n, a, sky) * orm.r;

  // The sun-side rim: grazing to the eye, on the side turned to the sun, strongest backlit.
  float rim = 1.0 - ndv;
  rim *= rim;
  rim *= rim;
  rim *= smoothstep(-0.1, 0.3, nl) * (0.3 + 0.7 * clamp(dot(-v, l), 0.0, 1.0)) * shadow;
  color += rim * uRim * uRimIntensity * uSunColor * mix(vec3(1.0), base, 0.5);
  // A low sun's own drawn band, down the side of what is round: a flat face keeps the ramp's light and its colours.
  float side = uEdgeLight * round * smoothstep(${EDGE_LIGHT.band.from.toFixed(2)}, ${(EDGE_LIGHT.band.from + 0.05).toFixed(2)}, 1.0 - dot(turn, v)) * smoothstep(0.02, 0.1, dot(turn, l)) * shadow;
  color = mix(color, uSunColor * mix(vec3(1.0), base, 0.45), side * ${EDGE_LIGHT.band.share.toFixed(2)});

  // Wet by the rain (render/rain/wet.ts): what lies open to the sky most, and its puddles mirror it.
  if (uWet > 0.0 && uEnvSky > 0.5) {
    float up = smoothstep(0.35, 0.9, n.y);
    float wet = uWet * mix(WET_UPRIGHT, 1.0, up) * rainOn(vWorld);
    // Grown land drinks it, as the open fields' grass does.
    color = land ? soaked(color, 0.5 * wet, WET_GRASS) : soaked(color, wet, 1.0 - up);
    if (up > 0.0 && !land) {
      // Water stands only where it is level: none on a roof's slope.
      float pool = puddles(linePlace(vWorld), wet) * smoothstep(0.96, 0.99, n.y);
      color = wetPools(color, vWorld, ndv, up * clamp(1.25 - 0.5 * orm.g, 0.0, 1.0), wet, pool);
      if (uRain > 0.0 && -vWorld.z < WET_SPLASH_M) color *= 1.0 + WET_SPLASH * up * wet * rainRings(linePlace(vWorld));
    }
  }

  color += base * (vGlow.x * max(1.0 - texel.a, vGlow.y));

  // The depth edges' mask (render/post/edges.ts); opaque, as nothing here blends.
  gl_FragColor = vec4(surfaceAerial(color, vWorld), 1.0 - uInk * step(vUv.x, ${NO_INK_U / 2}.0) * (1.0 + gl_FragCoord.w));
  #ifdef TONE_MAPPING
    // Drawn straight to the canvas (Low), which no final pass reads: the page would show through (#143).
    gl_FragColor.a = 1.0;
  #endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** The interior's fragment shader (render/light/cabin.ts), over the family's ramp, BRDF and baked maps. */
const CABIN_FRAGMENT = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uShadowTint;
uniform vec3 uAmbient;
uniform vec2 uRampEdges;
uniform float uRampSoft;
uniform vec3 uRampLevels;
uniform vec3 uBaseColor;
uniform float uRoughness;
uniform float uMetalness;
uniform float uF0;
uniform float uRampSoftness;
uniform float uNormalStrength;
uniform float uTinted;
uniform sampler2D uMap;
uniform float uMapped;
varying vec3 vNormalW;
varying vec3 vWorld;
varying vec2 vUv;
varying vec3 vTint;
${SURFACE_RAMP_GLSL}
${SURFACE_BRDF_GLSL}
${SURFACE_MAPS_GLSL}
${CABIN_FRAGMENT_GLSL}
`;

/**
 * A surface material: the row `surface` of src/materials.ts, in the palette's light. Its look
 * uniforms are the shared objects, so a palette change reaches it; its quality defines follow
 * {@link setSurfaceQuality}.
 */
export function createSurfaceMaterial(look: Look, surface: SurfaceKey, options: SurfaceOptions = {}): ShaderMaterial {
  const row: SurfaceParams = SURFACES[surface];
  const registry = registryOf(look);
  // The sky light's uniforms join the look's shared ones first, so they are among those spread.
  skyLightUniforms(look);
  // The row's baked maps (shared by every material, baked once when a preset first draws them).
  // An atlas's follow its UVs, so they are drawn over the atlas's colours only.
  const tile = SURFACE_MAPS[surface];
  const baked = getBakedTextures();
  const offAtlas = tile !== undefined && ATLAS_MAP_TILES.includes(tile) && options.map !== baked[tile as 'kawara' | 'station'];
  const maps = options.flat || offAtlas ? null : surfaceMaps(baked.maps, surface);
  // The row's map defines go in force only where the preset draws normal maps.
  const rowDefines = surfaceDefines(surface);
  // The carriage's light steps its highlight by a uniform, so its metal and its paint share a program.
  if (options.cabin) delete rowDefines.SURFACE_STEPPED_HIGHLIGHT;
  const ownMapDefines: Record<string, string> = {};
  if (maps && 'SURFACE_NORMAL_MAP' in rowDefines) ownMapDefines.SURFACE_NORMAL_MAP = rowDefines.SURFACE_NORMAL_MAP!;
  delete rowDefines.SURFACE_NORMAL_MAP;
  if (maps) {
    ownMapDefines.SURFACE_MAP_FADE_NEAR = glslFloat(NORMAL_MAP_FADE_NEAR_M);
    ownMapDefines.SURFACE_MAP_FADE_FAR = glslFloat(NORMAL_MAP_FADE_FAR_M);
    ownMapDefines.SURFACE_OCCLUSION_SCALE = glslFloat(ORM_OCCLUSION_SCALE);
    if (registry.normalMaps) bakeSurfaceMaps();
  }
  const material = new ShaderMaterial({
    name: 'surface',
    uniforms: {
      ...skyColorUniforms(look),
      ...(options.light ? { uSunDir: { value: options.light } } : {}),
      ...options.lightColors,
      ...(options.lightColors ? { uRampLevels: look.uniforms.uOwnRampLevels } : {}),
      uBaseColor: typeof options.color === 'object' ? options.color : { value: new Color(options.color ?? surfaceAlbedo(surface)) },
      uRoughness: { value: row.roughness },
      uMetalness: { value: row.metalness },
      uF0: { value: row.f0 },
      uRim: { value: row.rim },
      uRampSoftness: { value: row.rampSoftness },
      uNormalStrength: { value: surfaceNormalStrength(surface) },
      uEnvSky: { value: options.lightColors ? 0 : 1 },
      uLeafShare: { value: options.leaves ?? 1 },
      uInk: { value: options.ink ? INK_LEVELS[options.ink] : 0 },
      // Whether it has tints, and a map, are uniforms: as defines, each would be the family's whole program compiled again (#316).
      uTinted: { value: options.vertexColors ? 1 : 0 },
      uMapped: { value: options.map ? 1 : 0 },
      uMap: { value: options.map ?? null },
      uGlow: { value: options.glow ?? 0 },
      uLamps: { value: options.lamps?.kinds ?? NO_LAMPS },
      uLampWash: { value: options.lamps?.wash ?? 0 },
      uFilmLamp: { value: new Color(VILLAGE.windowLit[1]) },
      ...(options.cabin
        ? {
            ...options.cabin.uniforms,
            uCabinSun: { value: options.cabin.sun },
            uPile: { value: surface === 'moquette' ? 1 : 0 },
            uPileSheen: { value: new Color(CARRIAGE.pileSheen) },
            uGloss: { value: row.roughness < CABIN.glossBelow ? 1 : 0 },
            uStepped: { value: row.steppedHighlight ? 1 : 0 },
          }
        : {}),
      ...(maps
        ? {
            uSurfaceMaps: { value: maps.texture },
            uMapLayer: { value: maps.layer },
            // Tiles a metre for a projected tile; 0 follows the UVs, and below 0 those of an atlas that many times higher than its maps.
            uMapScale: { value: maps.projectM > 0 ? 1 / maps.projectM : maps.taller ? -maps.taller : 0 },
          }
        : {}),
    },
    defines: {
      ...rowDefines,
      ...(options.cabin ? { SURFACE_CABIN: '' } : { SURFACE_SUN_OCCLUSION: glslFloat(ORM_VARIATION.sun) }),
      ...('SURFACE_STEPPED_HIGHLIGHT' in rowDefines
        ? {
            SURFACE_STEP_AT: glslFloat(STEPPED_HIGHLIGHT.at),
            SURFACE_STEP_EDGE: glslFloat(STEPPED_HIGHLIGHT.edge),
            SURFACE_STEP_LEVEL: glslFloat(STEPPED_HIGHLIGHT.level),
          }
        : {}),
    },
    vertexShader: SURFACE_VERTEX,
    fragmentShader: options.cabin ? CABIN_FRAGMENT : SURFACE_FRAGMENT,
    // Three.js declares the `color` attribute for this.
    vertexColors: true,
  });
  // The carriage reflects its room, whatever the sky's reflection is.
  if (!options.cabin) setEnvDefines(material, registry.env);
  if (maps) {
    mapDefines.set(material, ownMapDefines);
    setMapDefines(material, registry.normalMaps);
  }
  // Sun-lit surfaces receive the sun's shadows; one lit by a light of its own (the carriage) does not.
  if (!options.light) receiveShadows(look, material);
  registry.materials.add(material);
  material.addEventListener('dispose', () => registry.materials.delete(material));
  return material;
}

function glslFloat(value: number): string {
  return Number.isInteger(value) ? value.toFixed(1) : String(value);
}

// The CPU mirror of the shader, for tests.

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};
const clamp01 = (x: number): number => Math.min(Math.max(x, 0), 1);

/**
 * The ramp's light level at `x` (`N·L × shadow`, 0–1), with band edges `softness` wide either
 * side, or the hour's (Palette.rampSoft) if that is wider; mirrors `surfaceRamp` (whose edges are also never under a pixel wide). At softness 0 it
 * is the hard ramp, {@link rampLevel}.
 */
export function surfaceRampLevel(look: Look, x: number, softness: number): number {
  const [shadow, mid, lit] = look.palette.ramp;
  const w = Math.max(softness, look.palette.rampSoft);
  const step = (edge: number): number => (w > 0 ? smoothstep(edge - w, edge + w, x) : x >= edge ? 1 : 0);
  return shadow.level + (mid.level - shadow.level) * step(mid.from) + (lit.level - mid.level) * step(lit.from);
}

/** GGX's normal distribution at `N·H`, for α = roughness². */
export function ggxD(nDotH: number, alpha: number): number {
  const a2 = alpha * alpha;
  const d = nDotH * nDotH * (a2 - 1) + 1;
  return a2 / (Math.PI * d * d);
}

/** Smith's height-correlated visibility (the geometry term over 4 N·L N·V), for α. */
export function smithV(nDotL: number, nDotV: number, alpha: number): number {
  const a2 = alpha * alpha;
  const gv = nDotL * Math.sqrt(nDotV * nDotV * (1 - a2) + a2);
  const gl = nDotV * Math.sqrt(nDotL * nDotL * (1 - a2) + a2);
  return 0.5 / Math.max(gv + gl, 1e-5);
}

/** Schlick's Fresnel from a reflectance at normal incidence `f0` to `f90` at grazing. */
export function schlickFresnel(f0: number, vDotH: number, f90 = 1): number {
  return f0 + (f90 - f0) * (1 - vDotH) ** 5;
}

/** The grazing reflectance for a reflectance `f0` (per channel): 1 unless `f0` is under 2%. */
export function fresnel90(f0: { r: number; g: number; b: number }): number {
  return clamp01(50 * 0.33 * (f0.r + f0.g + f0.b));
}

/** The analytic environment BRDF's scale and bias at `N·V` and a roughness. */
export function envBrdf(nDotV: number, roughness: number): [number, number] {
  const r = [-roughness + 1, -0.0275 * roughness + 0.0425, -0.572 * roughness + 1.04, 0.022 * roughness - 0.04] as const;
  const a004 = Math.min(r[0] * r[0], 2 ** (-9.28 * nDotV)) * r[0] + r[1];
  return [-1.04 * a004 + r[2], 1.04 * a004 + r[3]];
}

/** Where a surface is seen from and lit from, for {@link shadeSurface}. Unit vectors, world space. */
export interface SurfaceGeometry {
  readonly normal: Vector3;
  /** Towards the eye. */
  readonly view: Vector3;
  /** Towards the light; default the look's sun. */
  readonly light?: Vector3;
}

/** {@link shadeSurface}'s result: each term, linear, and their sum. */
export interface SurfaceShading {
  readonly diffuse: Color;
  readonly specular: Color;
  readonly environment: Color;
  readonly rim: Color;
  readonly color: Color;
}

export interface ShadeOptions {
  /** As {@link SurfaceOptions.lightColors}. */
  readonly lightColors?: LightColorUniforms;
  /** A roughness in place of the row's (a baked ORM map's G). */
  readonly roughness?: number;
  /** A metalness in place of the row's (a baked ORM map's B). */
  readonly metalness?: number;
  /**
   * The sky light's occlusion (a baked ORM map's R, decoded: × ORM_OCCLUSION_SCALE, a mean of 1
   * over a tile, below 1 in a crevice and above on a ridge; default 1).
   */
  readonly occlusion?: number;
  /** The sun's shadow, 0–1 (default 1: lit, as until #55). */
  readonly shadow?: number;
  /** How round the shape is there (0–1): where it is, a low sun draws a band down its side (default 0, a flat face). */
  readonly round?: number;
}

export function createSurfaceShading(): SurfaceShading {
  return { diffuse: new Color(), specular: new Color(), environment: new Color(), rim: new Color(), color: new Color() };
}

/**
 * The sky light at a unit normal, as `surfaceSkyLight` gives it on Low: the look's SH as the CPU
 * last projected it (light/ibl.ts), 1 before any or for a light of its own. Writes into and
 * returns `target`.
 */
export function surfaceSkyLight(look: Look, normal: Vector3, target: Color, lightColors?: LightColorUniforms): Color {
  const sh = installedSkySh(look);
  if (lightColors || !sh) return target.setScalar(1);
  evalSkyLight(sh, normal.x, normal.y, normal.z, skyRgb);
  const down = Math.max(-normal.y, 0) ** 2;
  const bounce = look.uniforms.uBounce.value;
  return target.setRGB(skyRgb[0] + bounce.x * down, skyRgb[1] + bounce.y * down, skyRgb[2] + bounce.z * down);
}

const skyRgb: [number, number, number] = [0, 0, 0];
const skyLight = new Color();

/**
 * How a surface of linear base colour `base` shades, before aerial perspective: the CPU mirror
 * of the shader, for tests. The sky light and the environment term are Low's (the SH the CPU
 * projected, and the sky light at the normal, or the room a light of its own fills): the GPU's
 * SH, its PMREM and the analytic sky have no mirror. Writes into and returns `out`.
 */
export function shadeSurface(
  look: Look,
  surface: SurfaceKey,
  base: Color,
  geometry: SurfaceGeometry,
  options: ShadeOptions = {},
  out: SurfaceShading = createSurfaceShading(),
): SurfaceShading {
  const row: SurfaceParams = SURFACES[surface];
  const u = options.lightColors ?? look.uniforms;
  const sun = u.uSunColor.value;
  const tint = u.uShadowTint.value;
  const ambient = u.uAmbient.value;
  const n = geometry.normal;
  const v = geometry.view;
  const l = geometry.light ?? look.uniforms.uSunDir.value;
  const roughness = options.roughness ?? row.roughness;
  const metalness = options.metalness ?? row.metalness;
  const occlusion = options.occlusion ?? 1;
  const shadow = options.shadow ?? 1;
  const nl = n.dot(l);
  const ndl = clamp01(nl);
  const sky = surfaceSkyLight(look, n, skyLight, options.lightColors);

  shadeDiffuse(look, surface, base, ndl * shadow, out.diffuse, options.lightColors, { metalness, occlusion }, sky);

  const a = Math.max(roughness * roughness, 0.002);
  const ndv = Math.max(n.dot(v), 1e-4);
  const h = new Vector3().addVectors(l, v).normalize();
  const ndh = clamp01(n.dot(h));
  const vdh = clamp01(v.dot(h));
  let lobe = Math.PI * ggxD(ndh, a) * smithV(ndl, ndv, a) * ndl * shadow;
  if (row.steppedHighlight) lobe = (lobe >= STEPPED_HIGHLIGHT.at ? 1 : 0) * STEPPED_HIGHLIGHT.level;
  const specularIntensity = look.uniforms.uSpecularIntensity.value;
  const [scale, bias] = envBrdf(ndv, roughness);
  const vl = -v.dot(l);
  let rim = (1 - ndv) ** 4 * smoothstep(-0.1, 0.3, nl) * (0.3 + 0.7 * clamp01(vl)) * shadow;
  rim *= row.rim * look.uniforms.uRimIntensity.value;
  const f0 = { r: 0, g: 0, b: 0 };
  for (const c of ['r', 'g', 'b'] as const) f0[c] = row.f0 + (base[c] - row.f0) * metalness;
  const f90 = fresnel90(f0);
  for (const c of ['r', 'g', 'b'] as const) {
    out.specular[c] = schlickFresnel(f0[c], vdh, f90) * lobe * sun[c] * specularIntensity;
    // Low's environment: the sky light, or for a light of its own, the room it fills.
    const fill = options.lightColors ? (tint[c] + sun[c]) / 2 + ambient[c] : (tint[c] + ambient[c]) * sky[c];
    out.environment[c] = (f0[c] * scale + f90 * bias) * fill * occlusion;
    out.rim[c] = rim * sun[c] * (1 + (base[c] - 1) * 0.5);
  }
  out.color.copy(out.diffuse).add(out.specular).add(out.environment).add(out.rim);
  // A low sun's band down the side of what is round.
  const { from, share } = EDGE_LIGHT.band;
  const side = look.uniforms.uEdgeLight.value * (options.round ?? 0) * smoothstep(from, from + 0.05, 1 - ndv) * smoothstep(0.02, 0.1, nl) * shadow * share;
  for (const c of ['r', 'g', 'b'] as const) out.color[c] += (sun[c] * (1 + (base[c] - 1) * 0.45) - out.color[c]) * side;
  return out;
}

/**
 * A surface's diffuse alone at a given `N·L × shadow` (the ramp, the shadow tint, the
 * ambient, and the metalness's darkening), linear, the tint and the ambient each times the sky
 * light `sky` (default 1: see {@link surfaceSkyLight}), the sky's light (the tint and the
 * ambient) occluded by `maps.occlusion` and the sun's by ORM_VARIATION.sun of it (a ridge, over
 * 1, keeping the sky light it gains beyond that in the light too), and the metalness the row's
 * unless `maps` gives one. Writes into and returns `target`.
 */
export function shadeDiffuse(
  look: Look,
  surface: SurfaceKey,
  base: Color,
  nDotL: number,
  target: Color,
  lightColors?: LightColorUniforms,
  maps: { readonly metalness?: number; readonly occlusion?: number } = {},
  sky: Readonly<Color> = WHITE,
): Color {
  const row: SurfaceParams = SURFACES[surface];
  const u = lightColors ?? look.uniforms;
  const level = surfaceRampLevel(look, clamp01(nDotL), row.rampSoftness) * (lightColors ? 1 : 1 - look.palette.cloudCover);
  const lift = look.uniforms.uShadowLift.value;
  const shaded = 1 - level;
  const tint = u.uShadowTint.value;
  const occlusion = maps.occlusion ?? 1;
  const sun = 1 - ORM_VARIATION.sun * (1 - occlusion);
  const ridge = Math.max(occlusion - sun, 0);
  const light = (c: 'r' | 'g' | 'b'): number => {
    const t = tint[c] * sky[c];
    return t * occlusion + (u.uSunColor.value[c] * sun + t * ridge - t * occlusion) * level + u.uAmbient.value[c] * sky[c] * occlusion;
  };
  const dielectric = 1 - (maps.metalness ?? row.metalness);
  return target.setRGB(
    base.r * dielectric * light('r') + shaded * lift.x * tint.r * sky.r,
    base.g * dielectric * light('g') + shaded * lift.y * tint.g * sky.g,
    base.b * dielectric * light('b') + shaded * lift.z * tint.b * sky.b,
  );
}

const WHITE: Readonly<Color> = new Color().setScalar(1);

// Inverted-hull outlines.

/**
 * Outline colour for a linear base colour: darkened and pulled slightly towards the shadow
 * tint. A CPU mirror of OUTLINE_FRAGMENT, which reads the live shared tint.
 */
export function outlineColor(look: Look, base: Color, target: Color): Color {
  const tint = look.uniforms.uShadowTint.value;
  return target.setRGB(
    base.r * OUTLINE_DARKEN * (0.5 + 0.5 * tint.r),
    base.g * OUTLINE_DARKEN * (0.5 + 0.5 * tint.g),
    base.b * OUTLINE_DARKEN * (0.5 + 0.5 * tint.b),
  );
}

const OUTLINE_VERTEX = /* glsl */ `
uniform float uOutlineWidth;
uniform vec2 uOutlineViewport;
uniform float uOutlineFadeNear;
uniform float uOutlineFadeFar;
uniform float uWirePixel;
varying vec3 vWorld;
varying vec2 vWire;
varying float vWood;
varying vec3 vNormalW;
${NORMAL_GLSL}
${SHADOW_VERTEX_GLSL}

void main() {
  vec4 local = vec4(position, 1.0);
  vec3 n = normal;
  #ifdef USE_INSTANCING
    local = vec4((instanceMatrix * local).xyz, 1.0);
    n = transformNormal(mat3(instanceMatrix), n);
  #endif
  vec4 world = modelMatrix * local;
  vec3 worldNormal = normalize(transformNormal(mat3(modelMatrix), n));
  float dist = length((viewMatrix * world).xyz);
  // Thins with distance and is gone by the far fade distance.
  float width = uOutlineWidth * (1.0 - smoothstep(uOutlineFadeNear, uOutlineFadeFar, dist));
  vec4 clip = projectionMatrix * viewMatrix * world;
  // A wire (createWireMaterial): its true half-width on screen, drawn no less than half a pixel of
  // the target, and half a pixel more for its soft edge. No wider: every pixel of it blends.
  vWire = vec2(0.0);
  vWood = 0.0;
  if (uWirePixel > 0.0) {
    vWood = step(1e-6, normal.z);
    vWire.y = length(normal) * projectionMatrix[1][1] * uOutlineViewport.y * 0.5 / clip.w;
    width = max(vWire.y, 0.5 * uWirePixel) + 0.5 * uWirePixel;
    vWire.x = sign(normal.y) * width;
  }
  // How the normal's direction moves the vertex on screen (px): the derivative of its projection.
  vec4 along = projectionMatrix * viewMatrix * vec4(worldNormal, 0.0);
  vec2 towards = (along.xy * clip.w - clip.xy * along.w) * uOutlineViewport;
  float len = length(towards);
  if (len > 0.0) clip.xy += towards / len * width * 2.0 / uOutlineViewport * clip.w;
  // Its depth goes along the normal by the same width in the world, so a face at the back stays
  // behind what it touches.
  vec4 moved = clip + along * (width * 2.0 * clip.w / (uOutlineViewport.y * projectionMatrix[1][1]));
  clip.z = moved.z / moved.w * clip.w;
  vWorld = world.xyz;
  vNormalW = worldNormal;
  sunShadowVertex(vWorld, worldNormal, -(viewMatrix * world).z);
  gl_Position = clip;
}
`;

const OUTLINE_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform vec3 uOutlineBase;
uniform float uOutlineDarken;
uniform float uWirePixel;
varying vec3 vWorld;
varying vec2 vWire;
varying float vWood;
varying vec3 vNormalW;
uniform vec3 uWireWood;
uniform float uOutlineSun;
${AERIAL_GLSL}
${SHADOW_FRAGMENT_GLSL}
${WET_GLSL}
${SNOW_GLSL}
${SNOW_OPEN_GLSL}

void main() {
  // Computed here from the shared shadow tint, so a palette change reaches outlines too.
  vec3 color = uOutlineBase * uOutlineDarken * (0.5 + 0.5 * uShadowTint);
  color = mix(color, uWireWood * (0.5 + 0.5 * uShadowTint), vWood);
  // On what is round, the side turned to a low sun is a line of its light and no ink, but in a cast shadow. The side is the
  // world's, not the view's, or it would come and go as the thing goes by; and what is flat, whose hull stands off
  // its corners in broken lines, keeps the ink: its normal is the same all over a face.
  float gold = uEdgeLight * uOutlineSun * step(1e-4, dot(fwidth(vNormalW), vec3(1.0)));
  if (gold > 0.0) gold *= smoothstep(${EDGE_LIGHT.hull.map((v) => v.toFixed(2)).join(', ')}, dot(normalize(vNormalW), uSunDir));
  if (gold > 0.0) color = mix(color, uSunColor, gold * sunShadow());
  // Along the top of what carries snow it is a line of the snow's own shade: ink there would cut the white from the sky, and come and go far off.
  if (uSnow * uOutlineSun > 0.0 && uWirePixel <= 0.0 && vNormalW.y > 0.1) color = mix(color, ${SNOW_LIES.ink.toFixed(2)} * snowIn(0.0, 1.0, vec3(1.0)), smoothstep(0.1, 0.4, normalize(vNormalW).y) * snowOpen(vWorld)); // palette-guard: not a colour
  float alpha = 1.0;
  if (uWirePixel > 0.0) {
    // In pixels of the target, whatever its scale: the wire at least one wide, its edges soft
    // over a pixel, and paler by as much as it is drawn wider than it is.
    vec2 wire = vWire / max(length(vec2(dFdx(vWire.x), dFdy(vWire.x))), 1e-6);
    float drawn = max(wire.y, 0.5);
    alpha = clamp(drawn + 0.5 - abs(wire.x), 0.0, 1.0) * wire.y / drawn;
  }
  gl_FragColor = vec4(applyAtmosphereAt(color, vWorld), alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * CPU mirror of a wire's fragments ({@link createWireMaterial}): its opacity `offset` px of the
 * target from its centreline, for its true half-width there in the same px.
 */
export function wireCoverage(offset: number, half: number): number {
  const drawn = Math.max(half, 0.5);
  return (Math.min(Math.max(drawn + 0.5 - Math.abs(offset), 0), 1) * half) / drawn;
}

/** The outline's width on screen (CSS px) at `distance` m from the eye, as the hull's vertex shader fades it. */
export function outlineWidthAt(distance: number, width = OUTLINE_WIDTH_PX): number {
  const t = Math.min(Math.max((distance - OUTLINE_FADE_NEAR_M) / (OUTLINE_FADE_FAR_M - OUTLINE_FADE_NEAR_M), 0), 1);
  return width * (1 - t * t * (3 - 2 * t));
}

/**
 * CPU mirror of the hull's vertex shader ({@link OUTLINE_VERTEX}): the clip-space position of
 * a hull vertex, for a world position and unit normal seen by `camera` (its matrices up to
 * date) in a `viewport` in CSS px.
 */
export function outlineClip(position: Vector3, normal: Vector3, camera: PerspectiveCamera, viewport: Vector2, width = OUTLINE_WIDTH_PX): Vector4 {
  const px = outlineWidthAt(position.distanceTo(new Vector3().setFromMatrixPosition(camera.matrixWorld)), width);
  const project = (v: Vector4): Vector4 => v.applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
  const clip = project(new Vector4(position.x, position.y, position.z, 1));
  const along = project(new Vector4(normal.x, normal.y, normal.z, 0));
  const towards = new Vector2(along.x * clip.w - clip.x * along.w, along.y * clip.w - clip.y * along.w).multiply(viewport);
  const len = towards.length();
  if (len > 0) {
    clip.x += (((towards.x / len) * px * 2) / viewport.x) * clip.w;
    clip.y += (((towards.y / len) * px * 2) / viewport.y) * clip.w;
  }
  const step = (px * 2 * clip.w) / (viewport.y * camera.projectionMatrix.elements[5]!);
  clip.z = ((clip.z + along.z * step) / (clip.w + along.w * step)) * clip.w;
  return clip;
}

export interface OutlineOptions {
  /** Width on screen (CSS px); default OUTLINE_WIDTH_PX. */
  readonly width?: number;
  /**
   * The outline of a large object (a house, a station, a portal, the sea wall), which the depth
   * edges ink where they draw: not drawn there ({@link setDepthEdges}).
   */
  readonly large?: boolean;
  /** A light of its own whose shadow tint colours the outline, as in {@link SurfaceOptions}. */
  readonly lightColors?: LightColorUniforms;
}

/**
 * Material of an inverted-hull outline: back faces pushed out along the normals. `baseColor`
 * is sRGB `0xRRGGBB`; the shader darkens it (see {@link outlineColor}).
 */
export function createOutlineMaterial(look: Look, baseColor: number, options: OutlineOptions = {}): ShaderMaterial {
  const registry = registryOf(look);
  const material = new ShaderMaterial({
    name: 'surface-outline',
    uniforms: {
      ...skyColorUniforms(look),
      ...(options.lightColors ? { uShadowTint: options.lightColors.uShadowTint } : {}),
      uOutlineBase: { value: new Color(baseColor) },
      uOutlineDarken: { value: OUTLINE_DARKEN },
      // What has a light of its own, or none of the sun's, keeps its ink.
      uOutlineSun: { value: options.lightColors ? 0 : 1 },
      uOutlineWidth: { value: options.width ?? OUTLINE_WIDTH_PX },
      uOutlineViewport: registry.viewport,
      uOutlineFadeNear: { value: OUTLINE_FADE_NEAR_M },
      uOutlineFadeFar: { value: OUTLINE_FADE_FAR_M },
      uWirePixel: { value: 0 },
      uWireWood: { value: new Color() },
    },
    vertexShader: OUTLINE_VERTEX,
    fragmentShader: OUTLINE_FRAGMENT,
    side: BackSide,
    // As opaque as the default, which three would compile apart from the wires' blending.
    blending: NoBlending,
  });
  // Every hull, and the wires, or they would be a program apart.
  receiveShadows(look, material);
  if (options.large) {
    registry.largeOutlines.add(material);
    material.visible = !registry.depthEdges;
    material.addEventListener('dispose', () => registry.largeOutlines.delete(material));
  }
  return material;
}

/**
 * Material of the overhead wires (#67): "phone-wire" antialiasing. A wire is a ribbon of vertex
 * pairs on its centreline, whose normals point up and down, their length its radius (m); the
 * outline shader pushes them apart to the wire's width on screen, at least a pixel of the target,
 * and lowers its opacity by as much as it was widened, so a far wire pales and never breaks up.
 * It is the hulls' program, so it costs none. Tested against the depth and never written to it;
 * its blending keeps the target's alpha (the ink's mask: post/edges.ts). `baseColor` is sRGB, as is `wood`, the colour of a ribbon whose
 * normals point a hair out from the line (z above 0): the wooden poles too far out for a shape (render/pylonLayer.ts).
 */
export function createWireMaterial(look: Look, baseColor: number, wood = baseColor): ShaderMaterial {
  const material = createOutlineMaterial(look, baseColor);
  material.uniforms.uOutlineDarken!.value = 1;
  material.uniforms.uOutlineSun!.value = 0;
  material.uniforms.uWirePixel = registryOf(look).targetPixel;
  material.uniforms.uWireWood!.value = new Color(wood);
  Object.assign(material, GLASS_BLENDING, { transparent: true, depthWrite: false });
  return material;
}

/** Where every {@link createSingle} stands: in its own place. One buffer for them all. */
const IN_PLACE = new InstancedBufferAttribute(new Float32Array(new Matrix4().elements), 16);

/**
 * A mesh that stands once, drawn as one instance: in the program of its material's instanced meshes. Drawn plainly,
 * three would compile the same again without the instance, a good part of a page's start for each. It is culled by
 * the geometry's own bounds, as a plain mesh is, so refill them in place.
 */
export function createSingle<M extends Material>(geometry: BufferGeometry, material: M): InstancedMesh<BufferGeometry, M> {
  const mesh = new InstancedMesh(geometry, material, 1);
  mesh.instanceMatrix = IN_PLACE;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  mesh.boundingSphere = geometry.boundingSphere;
  // The sphere is the geometry's own, which three's would empty before it reads it.
  mesh.computeBoundingSphere = () => {
    geometry.computeBoundingSphere();
    mesh.boundingSphere = geometry.boundingSphere;
  };
  return mesh;
}

/**
 * An inverted-hull outline for `source`, sharing its geometry (and, for an instanced mesh, its
 * instance matrices). Add it next to the source, with the same transform; for poles and
 * structures only, never terrain or far layers.
 */
export function createOutline(source: Mesh, material: ShaderMaterial): Mesh {
  const geometry: BufferGeometry = source.geometry;
  if (source instanceof InstancedMesh) {
    const outline = new InstancedMesh(geometry, material, source.count);
    outline.instanceMatrix = source.instanceMatrix;
    // Draw as many instances as the source, whenever its count changes (no allocation).
    outline.onBeforeRender = () => {
      outline.count = source.count;
    };
    return outline;
  }
  return new Mesh(geometry, material);
}
