import {
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  LinearFilter,
  RGBAFormat,
  UnsignedByteType,
  Vector2,
  Vector3,
  type IUniform,
  type Texture,
} from 'three';
import { FOG_FAR_M, FOG_MAX, FOG_NEAR_M, RAMP_TEXTURE_WIDTH, SHADOW_LIFT } from '../config';
import type { Palette, RampStop } from '../palette';

// The shared look: the palette's light and colours as one set of uniforms every material reads
// (the 3-band ramp, coloured shadows, aerial perspective, the sky's colours), and the GLSL that
// reads them. The palette drives the light: the sun's direction and colour, the shadow tint and
// the ambient are palette entries written into these uniforms, and the surface material
// (surface.ts) does its own lighting maths with them (ramp diffuse, GGX specular, rim), so no
// Three.js light objects are used.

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
  /** The ramp's two band edges in `N·L` (mid, lit), for the surface material's analytic ramp. */
  uRampEdges: IUniform<Vector2>;
  /** The ramp's three levels (shadow, mid, lit). */
  uRampLevels: IUniform<Vector3>;
  uRimIntensity: IUniform<number>;
  uSpecularIntensity: IUniform<number>;
  /**
   * The view depth (m) where the sun's second shadow cascade takes over from the first
   * (render/light/Sun.ts sets it per preset).
   */
  uSunCascadeSplit: IUniform<number>;
  /**
   * The view depth (m) where the sun's cast shadows have faded out: the preset's shadow reach
   * (render/light/Sun.ts sets it per preset; 0 without shadows).
   */
  uSunShadowFar: IUniform<number>;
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
export function sunDirection(palette: Pick<Palette, 'sunAzimuthDeg' | 'sunElevationDeg'>, target: Vector3): Vector3 {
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
    uRampEdges: { value: new Vector2() },
    uRampLevels: { value: new Vector3() },
    uRimIntensity: { value: 0 },
    uSpecularIntensity: { value: 0 },
    uSunCascadeSplit: { value: 1e30 },
    uSunShadowFar: { value: 0 },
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
  const [shadow, mid, lit] = palette.ramp;
  u.uRampEdges.value.set(mid.from, lit.from);
  u.uRampLevels.value.set(shadow.level, mid.level, lit.level);
  u.uRimIntensity.value = palette.rimIntensity;
  u.uSpecularIntensity.value = palette.specularIntensity;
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
uniform vec2 uRampEdges;
uniform vec3 uRampLevels;
uniform float uRimIntensity;
uniform float uSpecularIntensity;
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
