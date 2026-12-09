import {
  BackSide,
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  InstancedMesh,
  LinearFilter,
  Mesh,
  RGBAFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector3,
  type BufferGeometry,
  type IUniform,
  type Texture,
} from 'three';
import {
  FOG_FAR_M,
  FOG_MAX,
  FOG_NEAR_M,
  OUTLINE_DARKEN,
  OUTLINE_FADE_FAR_M,
  OUTLINE_FADE_NEAR_M,
  OUTLINE_WIDTH_M,
  RAMP_TEXTURE_WIDTH,
  SHADOW_LIFT,
} from '../config';
import { NEUTRAL_ALBEDO, type Palette, type RampStop } from '../palette';
import { HIFI } from './hifi/flag';
import { createHifiToonMaterial, hifiOutlineWidthScale, type HifiSurface } from './hifi/materials';

// The cel material family: one shared 3-band ramp, coloured shadows, aerial perspective, and
// inverted-hull outlines. Palettes, not lights, drive the look: no Three.js lights are used.

/** Every palette-driven uniform, as one object whose entries all materials share. */
export interface LookUniforms {
  [name: string]: IUniform;
  /** World-space unit vector towards the sun. */
  uSunDir: IUniform<Vector3>;
  uSunColor: IUniform<Color>;
  uSunDisc: IUniform<Color>;
  uSunGlow: IUniform<Color>;
  uShadowTint: IUniform<Color>;
  uShadowLift: IUniform<number>;
  uAmbient: IUniform<Color>;
  uFogColor: IUniform<Color>;
  uFogNear: IUniform<number>;
  uFogFar: IUniform<number>;
  uFogMax: IUniform<number>;
  uRamp: IUniform<Texture>;
  uHorizon: IUniform<Color>;
  uHorizonAway: IUniform<Color>;
  uSkyLow: IUniform<Color>;
  uSkyUpper: IUniform<Color>;
  uSkyTop: IUniform<Color>;
  uGroundHaze: IUniform<Color>;
  uCloudLit: IUniform<Color>;
  uCloudMid: IUniform<Color>;
  uCloudShadow: IUniform<Color>;
  uCloudRim: IUniform<Color>;
}

/** The shared look: uniforms and the ramp texture, created once and reused by every material. */
export interface Look {
  readonly uniforms: LookUniforms;
  readonly ramp: DataTexture;
  /** The palette last applied. */
  palette: Palette;
}

/** Light level (0 shadow … 1 lit) of the ramp band an `N·L` falls in; mirrors the shader. */
export function rampLevel(ramp: readonly RampStop[], nDotL: number): number {
  let level = ramp[0]?.level ?? 0;
  for (const stop of ramp) if (nDotL >= stop.from) level = stop.level;
  return level;
}

/**
 * The ramp as RGBA texels over `N·L` 0–1: hard steps between flat bands. Band edges are
 * softened on screen by the shader (a few taps over one or two pixels), not in the texture.
 */
export function buildRampData(ramp: readonly RampStop[], width: number): Uint8Array {
  const data = new Uint8Array(width * 4);
  writeRampData(ramp, data, width);
  return data;
}

function writeRampData(ramp: readonly RampStop[], data: Uint8Array, width: number): void {
  for (let i = 0; i < width; i++) {
    const v = Math.round(rampLevel(ramp, (i + 0.5) / width) * 255);
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
}

/** World-space unit vector towards the sun for a palette, written into `target`. */
export function sunDirection(palette: Palette, target: Vector3): Vector3 {
  const el = (palette.sunElevationDeg * Math.PI) / 180;
  const az = (palette.sunAzimuthDeg * Math.PI) / 180;
  return target.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}

export function createLook(palette: Palette): Look {
  const ramp = new DataTexture(
    buildRampData(palette.ramp, RAMP_TEXTURE_WIDTH),
    RAMP_TEXTURE_WIDTH,
    1,
    RGBAFormat,
    UnsignedByteType,
  );
  ramp.wrapS = ClampToEdgeWrapping;
  ramp.wrapT = ClampToEdgeWrapping;
  ramp.magFilter = LinearFilter;
  ramp.minFilter = LinearFilter;
  ramp.generateMipmaps = false;
  ramp.needsUpdate = true;

  const color = (): IUniform<Color> => ({ value: new Color() });
  const uniforms: LookUniforms = {
    uSunDir: { value: new Vector3() },
    uSunColor: color(),
    uSunDisc: color(),
    uSunGlow: color(),
    uShadowTint: color(),
    uShadowLift: { value: SHADOW_LIFT },
    uAmbient: color(),
    uFogColor: color(),
    uFogNear: { value: FOG_NEAR_M },
    uFogFar: { value: FOG_FAR_M },
    uFogMax: { value: FOG_MAX },
    uRamp: { value: ramp },
    uHorizon: color(),
    uHorizonAway: color(),
    uSkyLow: color(),
    uSkyUpper: color(),
    uSkyTop: color(),
    uGroundHaze: color(),
    uCloudLit: color(),
    uCloudMid: color(),
    uCloudShadow: color(),
    uCloudRim: color(),
  };
  const look: Look = { uniforms, ramp, palette };
  applyPalette(look, palette);
  return look;
}

/** Write a palette into the shared uniforms and ramp, in place (no allocation). */
export function applyPalette(look: Look, palette: Palette): void {
  const u = look.uniforms;
  sunDirection(palette, u.uSunDir.value);
  u.uSunColor.value.set(palette.sun);
  u.uSunDisc.value.set(palette.sunDisc);
  u.uSunGlow.value.set(palette.sunGlow);
  u.uShadowTint.value.set(palette.shadowTint);
  u.uAmbient.value.set(palette.ambient);
  u.uFogColor.value.set(palette.fog);
  u.uHorizon.value.set(palette.horizon);
  u.uHorizonAway.value.set(palette.horizonAway);
  u.uSkyLow.value.set(palette.skyLow);
  u.uSkyUpper.value.set(palette.skyUpper);
  u.uSkyTop.value.set(palette.skyTop);
  u.uGroundHaze.value.set(palette.groundHaze);
  u.uCloudLit.value.set(palette.cloudLit);
  u.uCloudMid.value.set(palette.cloudMid);
  u.uCloudShadow.value.set(palette.cloudShadow);
  u.uCloudRim.value.set(palette.cloudRim);
  const image = look.ramp.image as { data: Uint8Array; width: number };
  writeRampData(palette.ramp, image.data, image.width);
  look.ramp.needsUpdate = true;
  look.palette = palette;
}

// GLSL shared by the look's materials. Colours are linear; `colorspace_fragment` converts.

/** Declarations of the shared look uniforms. */
export const LOOK_UNIFORMS_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSunDisc;
uniform vec3 uSunGlow;
uniform vec3 uShadowTint;
uniform float uShadowLift;
uniform vec3 uAmbient;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uFogMax;
uniform sampler2D uRamp;
uniform vec3 uHorizon;
uniform vec3 uHorizonAway;
uniform vec3 uSkyLow;
uniform vec3 uSkyUpper;
uniform vec3 uSkyTop;
uniform vec3 uGroundHaze;
uniform vec3 uCloudLit;
uniform vec3 uCloudMid;
uniform vec3 uCloudShadow;
uniform vec3 uCloudRim;
`;

/**
 * The shared ramp, read with three taps spread over about two pixels of screen space,
 * so band edges are soft but narrow at any scale.
 */
export const RAMP_GLSL = /* glsl */ `
float rampLevel(float x) {
  float w = max(fwidth(x), 0.0005);
  return (
    texture2D(uRamp, vec2(x - w, 0.5)).r +
    texture2D(uRamp, vec2(x, 0.5)).r +
    texture2D(uRamp, vec2(x + w, 0.5)).r
  ) / 3.0;
}
`;

/**
 * A normal from object to world space by `m`'s upper 3×3: divided by each axis's squared
 * scale first, which inverts a non-uniform scale (as three's defaultnormal_vertex does), so
 * squashed or stretched shapes keep perpendicular normals. Normalise the result.
 */
export const NORMAL_GLSL = /* glsl */ `
vec3 transformNormal(mat3 m, vec3 n) {
  return m * (n / vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2])));
}
`;

/** Aerial perspective: mix towards the fog colour by view distance. */
export const AERIAL_GLSL = /* glsl */ `
vec3 aerial(vec3 color, float viewDistance) {
  float f = smoothstep(uFogNear, uFogFar, viewDistance) * uFogMax;
  return mix(color, uFogColor, f);
}
`;

const TOON_VERTEX = /* glsl */ `
varying vec3 vNormalW;
varying vec3 vViewPos;
varying vec2 vUv;
#ifdef USE_COLOR
  varying vec3 vTint;
#endif
${NORMAL_GLSL}

void main() {
  #ifdef USE_COLOR
    vTint = color;
  #endif
  vec4 local = vec4(position, 1.0);
  vec3 n = normal;
  #ifdef USE_INSTANCING
    local = instanceMatrix * local;
    n = transformNormal(mat3(instanceMatrix), n);
  #endif
  vec4 world = modelMatrix * local;
  vNormalW = normalize(transformNormal(mat3(modelMatrix), n));
  vec4 mv = viewMatrix * world;
  vViewPos = mv.xyz;
  vUv = uv;
  gl_Position = projectionMatrix * mv;
}
`;

const TOON_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform vec3 uBaseColor;
#ifdef USE_TOON_MAP
  uniform sampler2D uMap;
#endif
varying vec3 vNormalW;
varying vec3 vViewPos;
varying vec2 vUv;
#ifdef USE_COLOR
  varying vec3 vTint;
#endif
${RAMP_GLSL}
${AERIAL_GLSL}

void main() {
  vec3 base = uBaseColor;
  #ifdef USE_COLOR
    base *= vTint;
  #endif
  #ifdef USE_TOON_MAP
    base *= texture2D(uMap, vUv).rgb;
  #endif
  vec3 n = normalize(vNormalW);
  if (!gl_FrontFacing) n = -n;
  float level = rampLevel(clamp(dot(n, uSunDir), 0.0, 1.0));
  vec3 light = mix(uShadowTint, uSunColor, level) + uAmbient;
  vec3 color = base * light + (1.0 - level) * uShadowLift * uShadowTint;
  gl_FragColor = vec4(aerial(color, length(vViewPos)), 1.0);
  #include <colorspace_fragment>
}
`;

export interface ToonOptions {
  /** Base (albedo) colour, sRGB `0xRRGGBB` from the palette's ALBEDO. Default neutral. */
  readonly color?: number;
  /** A baked texture multiplied into the base colour. */
  readonly map?: Texture;
  /**
   * World-space unit vector towards the light, for surfaces lit by a light of their own rather
   * than the sun (the carriage interior). Shared by reference. Default: the look's sun.
   */
  readonly light?: Vector3;
  /**
   * The colours of a light of its own (lit, shadow tint, ambient), for surfaces lit by
   * something other than the sun and sky. Shared by reference. Default: the look's.
   */
  readonly lightColors?: LightColorUniforms;
  /**
   * Multiply the base colour by the geometry's `color` attribute (linear RGB, from palette
   * colours), so differently coloured parts can share one mesh and one draw call.
   */
  readonly vertexColors?: boolean;
  /** SPIKE: what the surface is, for the hifi look's maps and BRDF parameters. */
  readonly surface?: HifiSurface;
}

/** The colours of a light, as uniforms that materials lit by it share. */
export interface LightColorUniforms {
  [name: string]: IUniform;
  uSunColor: IUniform<Color>;
  uShadowTint: IUniform<Color>;
  uAmbient: IUniform<Color>;
}

/** Light colour uniforms from sRGB `0xRRGGBB` numbers (from the palette). */
export function createLightColors(lit: number, shadowTint: number, ambient: number): LightColorUniforms {
  return {
    uSunColor: { value: new Color(lit) },
    uShadowTint: { value: new Color(shadowTint) },
    uAmbient: { value: new Color(ambient) },
  };
}

/** A cel-shaded material. Its look uniforms are the shared objects, so a palette change reaches it. */
export function createToonMaterial(look: Look, options: ToonOptions = {}): ShaderMaterial {
  // SPIKE: the hifi look swaps in its NPR-PBR material (used only as a Material by callers).
  if (HIFI) return createHifiToonMaterial(look, options) as unknown as ShaderMaterial;
  const material = new ShaderMaterial({
    name: 'toon',
    uniforms: {
      ...look.uniforms,
      ...(options.light ? { uSunDir: { value: options.light } } : {}),
      ...options.lightColors,
      uBaseColor: { value: new Color(options.color ?? NEUTRAL_ALBEDO) },
      ...(options.map ? { uMap: { value: options.map } } : {}),
    },
    vertexShader: TOON_VERTEX,
    fragmentShader: TOON_FRAGMENT,
  });
  if (options.map) material.defines = { USE_TOON_MAP: '' };
  // Three.js declares the `color` attribute and defines USE_COLOR for this.
  if (options.vertexColors) material.vertexColors = true;
  return material;
}

/**
 * The colour a toon surface of linear base colour `base` shades to at a given `N·L`, before
 * aerial perspective; a CPU mirror of the shader for tests. Writes into and returns `target`.
 * `lightColors` mirrors {@link ToonOptions.lightColors}.
 */
export function shadeToon(
  look: Look,
  base: Color,
  nDotL: number,
  target: Color,
  lightColors?: LightColorUniforms,
): Color {
  const u = lightColors ?? look.uniforms;
  const level = rampLevel(look.palette.ramp, Math.min(Math.max(nDotL, 0), 1));
  const lift = (1 - level) * look.uniforms.uShadowLift.value;
  const light = (c: 'r' | 'g' | 'b'): number =>
    u.uShadowTint.value[c] + (u.uSunColor.value[c] - u.uShadowTint.value[c]) * level + u.uAmbient.value[c];
  return target.setRGB(
    base.r * light('r') + lift * u.uShadowTint.value.r,
    base.g * light('g') + lift * u.uShadowTint.value.g,
    base.b * light('b') + lift * u.uShadowTint.value.b,
  );
}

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
uniform float uOutlineFadeNear;
uniform float uOutlineFadeFar;
varying float vViewDistance;
${NORMAL_GLSL}

void main() {
  vec4 local = vec4(position, 1.0);
  vec3 n = normal;
  #ifdef USE_INSTANCING
    local = instanceMatrix * local;
    n = transformNormal(mat3(instanceMatrix), n);
  #endif
  vec4 world = modelMatrix * local;
  vec3 worldNormal = normalize(transformNormal(mat3(modelMatrix), n));
  float dist = length((viewMatrix * world).xyz);
  // Thins with distance and is gone by the far fade distance.
  float width = uOutlineWidth * (1.0 - smoothstep(uOutlineFadeNear, uOutlineFadeFar, dist));
  world.xyz += worldNormal * width;
  vec4 mv = viewMatrix * world;
  vViewDistance = dist;
  gl_Position = projectionMatrix * mv;
}
`;

const OUTLINE_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform vec3 uOutlineBase;
uniform float uOutlineDarken;
varying float vViewDistance;
${AERIAL_GLSL}

void main() {
  // Computed here from the shared shadow tint, so a palette change reaches outlines too.
  vec3 color = uOutlineBase * uOutlineDarken * (0.5 + 0.5 * uShadowTint);
  gl_FragColor = vec4(aerial(color, vViewDistance), 1.0);
  #include <colorspace_fragment>
}
`;

export interface OutlineOptions {
  /** Width (m) up close; default OUTLINE_WIDTH_M. */
  readonly width?: number;
  /** A light of its own whose shadow tint colours the outline, as in {@link ToonOptions}. */
  readonly lightColors?: LightColorUniforms;
}

/**
 * Material of an inverted-hull outline: back faces pushed out along the normals. `baseColor`
 * is sRGB `0xRRGGBB`; the shader darkens it (see {@link outlineColor}).
 */
export function createOutlineMaterial(look: Look, baseColor: number, options: OutlineOptions = {}): ShaderMaterial {
  return new ShaderMaterial({
    name: 'toon-outline',
    uniforms: {
      ...look.uniforms,
      ...(options.lightColors ? { uShadowTint: options.lightColors.uShadowTint } : {}),
      uOutlineBase: { value: new Color(baseColor) },
      uOutlineDarken: { value: OUTLINE_DARKEN },
      uOutlineWidth: { value: (options.width ?? OUTLINE_WIDTH_M) * (HIFI ? hifiOutlineWidthScale() : 1) },
      uOutlineFadeNear: { value: OUTLINE_FADE_NEAR_M },
      uOutlineFadeFar: { value: OUTLINE_FADE_FAR_M },
    },
    vertexShader: OUTLINE_VERTEX,
    fragmentShader: OUTLINE_FRAGMENT,
    side: BackSide,
  });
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
