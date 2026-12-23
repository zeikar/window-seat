import {
  BufferGeometry,
  Camera,
  CubeCamera,
  Float32BufferAttribute,
  HalfFloatType,
  LinearMipmapLinearFilter,
  Mesh,
  NearestFilter,
  NoBlending,
  PMREMGenerator,
  RGBAFormat,
  ShaderMaterial,
  Vector3,
  WebGLCubeRenderTarget,
  WebGLRenderTarget,
  type IUniform,
  type PerspectiveCamera,
  type Texture,
  type WebGLRenderer,
} from 'three';
import {
  CAMERA_FAR_M,
  IBL_CPU_SH_GRID,
  IBL_CPU_SKY_VIEW_LUT,
  IBL_REFRESH_DRIFT_DEG,
  IBL_REFRESH_MIN_DEG,
  IBL_SH_GRID,
} from '../../config';
import type { Palette } from '../../palette';
import { drawsHalfFloat, type Atmosphere } from '../atmosphere/luts';
import {
  createLut,
  fillSkyViewLut,
  lookupSky,
  skyViewInputs,
  type Lut,
  type Rgb,
  type SkyViewInputs,
} from '../atmosphere/skyRadiance';
import { PRESETS, type QualityPreset } from '../quality';
import type { Sky } from '../Sky';
import type { Look } from '../toon';
import type { DrawnOnce } from '../drawnOnce';

// Image-based light from the sky (PLAN §6, "Shading model"; #54). Two things light a surface
// from the sky besides the sun:
// - The sky light: the sky's irradiance as 9 spherical-harmonic (SH) coefficients, which the
//   surface material multiplies into its shadow band (with the palette's shadow tint) and its
//   ambient (with the palette's ambient), so a face's shadow is lit by the sky it faces.
// - The environment specular: a PMREM of the sky (three's PMREMGenerator), which surfaces
//   reflect at their roughness's mip, weighted by the split-sum's analytic DFG (surface.ts,
//   envBrdf).
//
// On Medium and up (a preset with a `pmremSize`, where the GPU draws half-float targets), the sky
// (dome and clouds, without the sun's disc, which the surfaces light by themselves) is captured
// into a cube target of that size, one face per frame, then filtered into the PMREM and projected
// into the SH by one tiny pass into a 9 × 1 half-float target that the surfaces read: no read back
// to the CPU, so a day cycle never stalls the pipeline. Until the new environment is ready the
// surfaces keep the previous one: the faces are captured into a cube no surface reads, and the
// PMREM and the SH are both rewritten in the frame after the last face. The capture runs only
// when the sun moves IBL_REFRESH_MIN_DEG or the palette changes (Atmosphere.onSunChange), or the
// clouds have slid IBL_REFRESH_DRIFT_DEG on (update), never otherwise; a move during a capture starts another once it is filtered. A preset of another size
// captures the same way, the surfaces keeping the old size's PMREM until the new one is filtered;
// at startup and on a return from Low (no environment to keep) it runs whole, outside the frame
// callback. The filter (the PMREM's mips, then the SH) is one synchronous step: splitting it
// across frames (a PMREM mip a frame, double-buffered) is left to the GPU budgets' tuning (#71).
//
// On Low (and where the GPU cannot draw half-float targets) there is no cube: the SH is projected
// on the CPU from the painted sky's mirror (atmosphere/skyRadiance.ts) at a small table, into
// a uniform array, once at startup and again only on a sun or palette change; the environment
// specular stays the preset's own (surface.ts).

/** The coefficients of an SH, RGB per coefficient: [c0.r, c0.g, c0.b, c1.r, …], 27 floats. */
export type Sh = Float32Array;

/** The SH's coefficient count: bands 0 to 2. */
export const SH_COEFFICIENTS = 9;

export function createSh(): Sh {
  return new Float32Array(SH_COEFFICIENTS * 3);
}

// The real SH basis's constants, in three's order (math/SphericalHarmonics3): band 0; band 1 by
// y, z, x; band 2 by xy, yz, 3z² − 1, xz, x² − y².
const Y00 = 0.282095;
const Y1 = 0.488603;
const Y2 = 1.092548;
const Y20 = 0.315392;
const Y22 = 0.546274;

/**
 * The cosine lobe's convolution per band, over π (Ramamoorthi and Hanrahan 2001: π, 2π/3, π/4):
 * the irradiance SH over π is the radiance SH times these, so it evaluates to the mean radiance
 * the cosine weights, in the radiance's own units (as the ramp's light is the sun's irradiance
 * over π).
 */
const BAND_OVER_PI = [1, 2 / 3, 2 / 3, 2 / 3, 1 / 4, 1 / 4, 1 / 4, 1 / 4, 1 / 4] as const;

/** Rec. 709 luminance weights. */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

const basis = new Float64Array(SH_COEFFICIENTS);

/** The 9 basis functions at a unit direction, into `out`. */
export function shBasis(x: number, y: number, z: number, out: Float64Array = basis): Float64Array {
  out[0] = Y00;
  out[1] = Y1 * y;
  out[2] = Y1 * z;
  out[3] = Y1 * x;
  out[4] = Y2 * x * y;
  out[5] = Y2 * y * z;
  out[6] = Y20 * (3 * z * z - 1);
  out[7] = Y2 * x * z;
  out[8] = Y22 * (x * x - y * y);
  return out;
}

/**
 * A direction of the cube grid: face `face` (+x, −x, +y, −y, +z, −z), at (u, v) in −1…1 across
 * it, unnormalised (the cube's surface). Mirrors SKY_LIGHT_SH_PASS_GLSL's faceDirection.
 */
function faceDirection(face: number, u: number, v: number, out: [number, number, number]): [number, number, number] {
  const sign = face % 2 === 0 ? 1 : -1;
  const axis = face >> 1;
  if (axis === 0) {
    out[0] = sign;
    out[1] = u;
    out[2] = v;
  } else if (axis === 1) {
    out[0] = u;
    out[1] = sign;
    out[2] = v;
  } else {
    out[0] = u;
    out[1] = v;
    out[2] = sign;
  }
  return out;
}

/** Radiance in a world direction (unit), written into `out`. */
export type Radiance = (x: number, y: number, z: number, out: Rgb) => Rgb;

const sample: Rgb = [0, 0, 0];
const direction: [number, number, number] = [0, 0, 0];

/** A projection under way ({@link addFaceSh}): the coefficients' sums, and the solid angle summed. */
interface ShSums {
  readonly sums: Float64Array;
  total: number;
}

const createShSums = (): ShSums => ({ sums: new Float64Array(SH_COEFFICIENTS * 3), total: 0 });
const whole = createShSums();

/**
 * Project radiance into the irradiance SH over π (see BAND_OVER_PI): a sky of one colour
 * projects to a constant of that colour. The integral runs over `grid` × `grid` texel centres on
 * each face of a cube, each weighted by the solid angle it subtends, their total rescaled to the
 * sphere's 4π. SKY_LIGHT_SH_PASS_GLSL runs the same sum on the GPU. Writes into and returns `out`.
 */
export function projectIrradianceSh(radiance: Radiance, grid: number, out: Sh): Sh {
  clearSh(whole);
  for (let face = 0; face < 6; face++) addFaceSh(radiance, grid, face, whole);
  return writeSh(whole, out);
}

function clearSh(into: ShSums): void {
  into.sums.fill(0);
  into.total = 0;
}

/** One face of the cube added to a projection. */
function addFaceSh(radiance: Radiance, grid: number, face: number, into: ShSums): void {
  const { sums } = into;
  const texel = 2 / grid;
  for (let j = 0; j < grid; j++) {
    for (let i = 0; i < grid; i++) {
      const u = (i + 0.5) * texel - 1;
      const v = (j + 0.5) * texel - 1;
      const r2 = 1 + u * u + v * v;
      const inv = 1 / Math.sqrt(r2);
      // A texel's solid angle: its area over the cube's distance cubed (the projected area).
      const w = (texel * texel * inv) / r2;
      faceDirection(face, u, v, direction);
      const x = direction[0] * inv;
      const y = direction[1] * inv;
      const z = direction[2] * inv;
      radiance(x, y, z, sample);
      shBasis(x, y, z);
      for (let k = 0; k < SH_COEFFICIENTS; k++) {
        const b = basis[k]! * w;
        sums[k * 3] = sums[k * 3]! + sample[0] * b;
        sums[k * 3 + 1] = sums[k * 3 + 1]! + sample[1] * b;
        sums[k * 3 + 2] = sums[k * 3 + 2]! + sample[2] * b;
      }
      into.total += w;
    }
  }
}

/** The projection once every face is in: the irradiance SH over π, into `out`. */
function writeSh({ sums, total }: ShSums, out: Sh): Sh {
  const scale = (4 * Math.PI) / total;
  for (let k = 0; k < SH_COEFFICIENTS; k++) {
    const f = scale * BAND_OVER_PI[k]!;
    for (let c = 0; c < 3; c++) out[k * 3 + c] = sums[k * 3 + c]! * f;
  }
  return out;
}

/** An SH evaluated at a unit direction (for an irradiance SH over π, the cosine-weighted mean radiance there). */
export function evalSh(sh: Readonly<Sh>, x: number, y: number, z: number, out: Rgb): Rgb {
  shBasis(x, y, z);
  out[0] = out[1] = out[2] = 0;
  for (let k = 0; k < SH_COEFFICIENTS; k++) {
    const b = basis[k]!;
    out[0] += sh[k * 3]! * b;
    out[1] += sh[k * 3 + 1]! * b;
    out[2] += sh[k * 3 + 2]! * b;
  }
  return out;
}

/**
 * The sky light from the sky's irradiance SH over π: over the luminance of the whole sky's mean
 * radiance (its band-0 term), so it is about 1 where a face sees an average of the sky, and its
 * colour pulled towards its own luminance by `1 − chroma` (the palette's skyLightChroma). Both
 * are linear in the coefficients, so this is applied to them, not per pixel. SKY_LIGHT_SH_PASS_GLSL
 * does the same. Writes into and returns `out` (which may be `irradiance`).
 */
export function skyLightSh(irradiance: Readonly<Sh>, chroma: number, out: Sh): Sh {
  const mean = Math.max((LUMA[0] * irradiance[0]! + LUMA[1] * irradiance[1]! + LUMA[2] * irradiance[2]!) * Y00, 1e-4);
  for (let k = 0; k < SH_COEFFICIENTS; k++) {
    const r = irradiance[k * 3]!;
    const g = irradiance[k * 3 + 1]!;
    const b = irradiance[k * 3 + 2]!;
    const lum = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
    out[k * 3] = (lum + (r - lum) * chroma) / mean;
    out[k * 3 + 1] = (lum + (g - lum) * chroma) / mean;
    out[k * 3 + 2] = (lum + (b - lum) * chroma) / mean;
  }
  return out;
}

/** The sky light before any sky is known (or for a surface lit by a light of its own): 1 in every direction. */
export function flatSkyLightSh(out: Sh = createSh()): Sh {
  out.fill(0);
  out[0] = out[1] = out[2] = 1 / Y00;
  return out;
}

/**
 * The sky's irradiance SH over π on the CPU, from the painted sky (skyRadiance.ts) in a small
 * table (config.ts, IBL_CPU_SKY_VIEW_LUT), filled once per sun or palette: at once ({@link fill}),
 * or a step a frame ({@link begin}, {@link step}). The table is made once, at construction; a fill
 * allocates nothing.
 */
export class CpuSkySh {
  private readonly skyView: Lut = createLut(IBL_CPU_SKY_VIEW_LUT.width, IBL_CPU_SKY_VIEW_LUT.height);
  private inputs: SkyViewInputs | null = null;
  private readonly projection = createShSums();
  /** The next step of a fill under way: the table's two halves, then the cube's faces. */
  private at = 0;
  private readonly sun: [number, number, number] = [0, 0, 0];
  /** The direction a sample looks up, rewritten per sample (no allocation). */
  private readonly direction: [number, number, number] = [0, 0, 0];
  private readonly radiance: Radiance = (x, y, z, out) => {
    const d = this.direction;
    d[0] = x;
    d[1] = y;
    d[2] = z;
    return lookupSky(this.skyView, d, this.sun, out);
  };

  /**
   * The irradiance SH over π of the palette's sky with the sun at an azimuth and elevation
   * (degrees; see Palette), into `out`.
   */
  fill(palette: Palette, azimuthDeg: number, elevationDeg: number, out: Sh): Sh {
    this.begin(palette, azimuthDeg, elevationDeg);
    while (!this.step(out));
    return out;
  }

  /** Start a fill for a palette and a sun, dropping one under way. The palette is read here and not again. */
  begin(palette: Palette, azimuthDeg: number, elevationDeg: number): void {
    const el = (elevationDeg * Math.PI) / 180;
    const az = (azimuthDeg * Math.PI) / 180;
    const sunY = Math.sin(el);
    this.inputs = skyViewInputs(palette, sunY, this.inputs ?? undefined);
    clearSh(this.projection);
    this.at = 0;
    this.sun[0] = Math.sin(az) * Math.cos(el);
    this.sun[1] = sunY;
    this.sun[2] = -Math.cos(az) * Math.cos(el);
  }

  /** The next step of the fill begun, of about an eighth of the work; true once `out` holds the whole of it, untouched till then. */
  step(out: Sh): boolean {
    const half = this.skyView.height / 2;
    if (this.at < 2) fillSkyViewLut(this.inputs!, this.skyView, this.at * half, (this.at + 1) * half);
    else addFaceSh(this.radiance, IBL_CPU_SH_GRID, this.at - 2, this.projection);
    if (++this.at < 2 + FACES) return false;
    writeSh(this.projection, out);
    return true;
  }
}

// The GPU's side.

/** The sky light's and the environment's uniforms, shared through the look (see {@link skyLightUniforms}). */
export interface SkyLightUniforms {
  /** The sky light's SH (see {@link skyLightSh}), projected on the CPU: Low's, read without SKY_LIGHT_MAP. */
  uSkySh: IUniform<Vector3[]>;
  /** The same as a 9 × 1 half-float texture, projected on the GPU: read with SKY_LIGHT_MAP. */
  uSkyShMap: IUniform<Texture | null>;
  /** The sky's PMREM (a cube with GGX-filtered mips), read with SURFACE_ENV_MAP. */
  uEnvMap: IUniform<Texture | null>;
  /** The PMREM's roughest mip level. */
  uEnvMaxLod: IUniform<number>;
}

const installed = new WeakMap<Look, SkyLightUniforms>();

/**
 * The sky light's uniforms, put into the look's shared uniforms on first use, so every material
 * made from the look afterwards shares them (as atmosphereUniforms does). Until a
 * {@link SkyLight} fills them the sky light is flat (1 everywhere) and there is no PMREM.
 */
export function skyLightUniforms(look: Look): SkyLightUniforms {
  let uniforms = installed.get(look);
  if (!uniforms) {
    const flat = flatSkyLightSh();
    uniforms = {
      uSkySh: { value: Array.from({ length: SH_COEFFICIENTS }, (_, k) => new Vector3().fromArray(flat, k * 3)) },
      uSkyShMap: { value: null },
      uEnvMap: { value: null },
      uEnvMaxLod: { value: 0 },
    };
    Object.assign(look.uniforms, uniforms);
    installed.set(look, uniforms);
  }
  return uniforms;
}

const shScratch = createSh();

/** The sky light at a unit normal from its coefficients as vectors (the uniform's), ≥ 0 as `skyLight` clamps it. */
export function evalSkyLight(sh: readonly Vector3[], x: number, y: number, z: number, out: Rgb): Rgb {
  for (let k = 0; k < SH_COEFFICIENTS; k++) sh[k]?.toArray(shScratch, k * 3);
  evalSh(shScratch, x, y, z, out);
  out[0] = Math.max(out[0], 0);
  out[1] = Math.max(out[1], 0);
  out[2] = Math.max(out[2], 0);
  return out;
}

/** The look's sky light SH as the CPU last wrote it (Low's), or null where none is installed. */
export function installedSkySh(look: Look): readonly Vector3[] | null {
  return installed.get(look)?.uSkySh.value ?? null;
}

/**
 * The sky light, for a material that has the look's uniforms (see {@link skyLightUniforms}), from
 * the uniform array, or from the GPU's 9 × 1 texture with SKY_LIGHT_MAP. Mirrors {@link evalSh}.
 * - `skyLightParts(n, even, odd)`: the SH at a unit normal split into its even bands (0 and 2)
 *   and its odd band (1), so the light at `n` is `even + odd` and at `−n` `even − odd`: a vertex
 *   shader evaluates it once for both faces of a surface.
 * - `skyLight(n)`: the sky light at a unit normal (≥ 0).
 */
export const SKY_LIGHT_GLSL = /* glsl */ `
#ifdef SKY_LIGHT_MAP
  uniform sampler2D uSkyShMap;
  #define SKY_SH(i) texelFetch(uSkyShMap, ivec2(i, 0), 0).rgb
#else
  uniform vec3 uSkySh[9];
  #define SKY_SH(i) uSkySh[i]
#endif
void skyLightParts(vec3 n, out vec3 even, out vec3 odd) {
  even = SKY_SH(0) * ${Y00};
  odd = SKY_SH(1) * (${Y1} * n.y) + SKY_SH(2) * (${Y1} * n.z) + SKY_SH(3) * (${Y1} * n.x);
  even += SKY_SH(4) * (${Y2} * n.x * n.y) + SKY_SH(5) * (${Y2} * n.y * n.z);
  even += SKY_SH(6) * (${Y20} * (3.0 * n.z * n.z - 1.0)) + SKY_SH(7) * (${Y2} * n.x * n.z);
  even += SKY_SH(8) * (${Y22} * (n.x * n.x - n.y * n.y));
}
vec3 skyLight(vec3 n) {
  vec3 even, odd;
  skyLightParts(n, even, odd);
  return max(even + odd, 0.0);
}
`;

/**
 * The PMREM lookup, with SURFACE_ENV_MAP: `envMapRadiance(d, roughness)`, the PMREM in a
 * direction at a perceptual roughness's mip (three's roughnessToMip: the inverse of
 * PMREMGenerator.lodToRoughness).
 */
export const ENV_MAP_GLSL = /* glsl */ `
#ifdef SURFACE_ENV_MAP
  uniform samplerCube uEnvMap;
  uniform float uEnvMaxLod;
  vec3 envMapRadiance(vec3 d, float roughness) {
    float r = clamp(roughness, 0.0, 1.0);
    return textureLod(uEnvMap, d, uEnvMaxLod * r * (2.0 - r)).rgb;
  }
#endif
`;

/**
 * The SH pass: each of the 9 texels of its target projects the captured cube (at the mip whose
 * faces are `uGrid` texels wide, so every texel is averaged in) into all 9 coefficients, as
 * projectIrradianceSh does, makes them the sky light (skyLightSh) and writes its own. The grid is
 * a uniform so the loops are not unrolled (as three's PMREM integration does).
 */
export const SKY_LIGHT_SH_PASS_GLSL = /* glsl */ `
#define SH_PI 3.141592653589793
uniform samplerCube uSource;
uniform float uSourceLod;
uniform int uGrid;
uniform float uChroma;

vec3 faceDirection(int face, vec2 uv) {
  if (face == 0) return vec3(1.0, uv);
  if (face == 1) return vec3(-1.0, uv);
  if (face == 2) return vec3(uv.x, 1.0, uv.y);
  if (face == 3) return vec3(uv.x, -1.0, uv.y);
  if (face == 4) return vec3(uv, 1.0);
  return vec3(uv, -1.0);
}

void main() {
  vec3 sh[9];
  for (int k = 0; k < 9; k++) sh[k] = vec3(0.0);
  float total = 0.0;
  float texel = 2.0 / float(uGrid);
  for (int face = 0; face < 6; face++) {
    for (int j = 0; j < uGrid; j++) {
      for (int i = 0; i < uGrid; i++) {
        vec2 uv = (vec2(float(i), float(j)) + 0.5) * texel - 1.0;
        float r2 = 1.0 + dot(uv, uv);
        float inv = inversesqrt(r2);
        float w = texel * texel * inv / r2;
        vec3 d = faceDirection(face, uv) * inv;
        vec3 L = textureLod(uSource, d, uSourceLod).rgb * w;
        sh[0] += L * ${Y00};
        sh[1] += L * (${Y1} * d.y);
        sh[2] += L * (${Y1} * d.z);
        sh[3] += L * (${Y1} * d.x);
        sh[4] += L * (${Y2} * d.x * d.y);
        sh[5] += L * (${Y2} * d.y * d.z);
        sh[6] += L * (${Y20} * (3.0 * d.z * d.z - 1.0));
        sh[7] += L * (${Y2} * d.x * d.z);
        sh[8] += L * (${Y22} * (d.x * d.x - d.y * d.y));
        total += w;
      }
    }
  }
  const vec3 luma = vec3(${LUMA.join(', ')}); // palette-guard: not a colour
  float scale = 4.0 * SH_PI / total;
  float mean = max(dot(sh[0] * scale, luma) * ${Y00}, 1e-4);
  int index = int(gl_FragCoord.x);
  vec3 e = sh[0];
  for (int k = 1; k < 9; k++) if (k == index) e = sh[k];
  e *= scale * (index == 0 ? 1.0 : index < 4 ? ${2 / 3} : 0.25);
  float lum = dot(e, luma);
  gl_FragColor = vec4((vec3(lum) + (e - lum) * uChroma) / mean, 1.0);
}
`;

const PASS_VERTEX = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** A triangle covering clip space. */
function fullScreenTriangle(): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
  return geometry;
}

/** Faces of a cube. */
const FACES = 6;

/** The face size (px) of three's roughest PMREM mip (PMREMGenerator's LOD_MIN, 2³). */
const PMREM_MIN_LOD_SIZE = 8;

/**
 * three's PMREMGenerator, filtering at the capture's own size (a power of two, at least
 * PMREM_MIN_LOD_SIZE × 2). three rounds any face under 256 px up to 256 (its MIN_SIZE, so every
 * PMREM has the same rough mips): Medium's 64 px sky would cost Ultra's to filter, about a second
 * on SwiftShader. At 64 px the PMREM has 4 mips (roughness 0, 0.18, 0.42 and 1), which a sky
 * this soft fills, and the surfaces read its mip count (uEnvMaxLod). It overrides the generator's
 * private size setter and frees its private copy of the cube and box, whose presence the unit tests
 * check, and the sky light checks every PMREM's size against its capture's, so a three upgrade
 * that drops either fails rather than silently filtering at 256.
 */
export class SizedPmremGenerator extends PMREMGenerator {
  _setSize(cubeSize: number): void {
    (this as unknown as { _cubeSize: number })._cubeSize = Math.max(2 ** Math.floor(Math.log2(cubeSize)), PMREM_MIN_LOD_SIZE * 2);
  }

  /** The generator's own copy of the cube it filters from (three's `_sourceTarget`), null until the first filter. */
  get sourceTarget(): WebGLCubeRenderTarget | null {
    return (this as unknown as { _sourceTarget: WebGLCubeRenderTarget | null })._sourceTarget;
  }

  /**
   * Free what the generator holds on the GPU but its materials (and so their programs): its copy
   * of the cube, and its box's buffers (three's `_boxMesh`). The next filter makes the one and
   * uploads the other anew.
   */
  freeGpuData(): void {
    this.sourceTarget?.dispose();
    (this as unknown as { _sourceTarget: WebGLCubeRenderTarget | null })._sourceTarget = null;
    (this as unknown as { _boxMesh: Mesh })._boxMesh.geometry.dispose();
  }
}

/** A capture cube: half-float, mipmapped (the SH pass reads a coarse mip), no depth (the sky is drawn back to front). */
function captureTarget(size: number): WebGLCubeRenderTarget {
  const target = new WebGLCubeRenderTarget(size, {
    type: HalfFloatType,
    generateMipmaps: true,
    minFilter: LinearMipmapLinearFilter,
    depthBuffer: false,
  });
  target.texture.name = 'sky-light-capture';
  return target;
}

/** The SH's target: 9 × 1 half-float texels, one per coefficient, read with texelFetch. */
function shTarget(): WebGLRenderTarget {
  const target = new WebGLRenderTarget(SH_COEFFICIENTS, 1, {
    type: HalfFloatType,
    format: RGBAFormat,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
    generateMipmaps: false,
    depthBuffer: false,
  });
  target.texture.name = 'sky-light-sh';
  return target;
}

/** The capture's mip whose faces are IBL_SH_GRID texels wide. */
function shSourceLod(size: number): number {
  return Math.max(Math.log2(size / IBL_SH_GRID), 0);
}

/**
 * The render targets a GPU sky light keeps between refreshes (see {@link SkyLight.renderTargets}):
 * the capture cube, the PMREM, PMREMGenerator's own copy of the cube it filters from, and the SH's
 * 9 × 1. Across a preset's new size the old PMREM is kept too, until the new one is filtered.
 */
export const SKY_LIGHT_GPU_TARGETS = 4;

/**
 * The GPU's targets and passes. The passes (the generator's materials, the SH pass) live as long
 * as the sky light, so a return from Low compiles nothing; the targets are made for a size and
 * freed on Low.
 */
class GpuSkyLight {
  capture: WebGLCubeRenderTarget | null = null;
  sh: WebGLRenderTarget | null = null;
  pmrem: WebGLCubeRenderTarget | null = null;
  /** The PMREM of the size before a preset's new one: still the surfaces' until the new one is filtered. */
  retired: WebGLCubeRenderTarget | null = null;
  readonly generator: SizedPmremGenerator;
  private readonly cubeCamera: CubeCamera;
  private readonly shPass: ShaderMaterial;
  private readonly quad = new Mesh(fullScreenTriangle());
  private readonly camera = new Camera();

  constructor(renderer: WebGLRenderer, size: number) {
    this.generator = new SizedPmremGenerator(renderer);
    this.capture = captureTarget(size);
    this.cubeCamera = new CubeCamera(1, CAMERA_FAR_M, this.capture);
    this.cubeCamera.coordinateSystem = renderer.coordinateSystem;
    this.cubeCamera.updateCoordinateSystem();
    this.shPass = new ShaderMaterial({
      name: 'sky-light-sh',
      uniforms: {
        uSource: { value: this.capture.texture },
        uSourceLod: { value: shSourceLod(size) },
        uGrid: { value: IBL_SH_GRID },
        uChroma: { value: 1 },
      },
      vertexShader: PASS_VERTEX,
      fragmentShader: SKY_LIGHT_SH_PASS_GLSL,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    });
    this.quad.material = this.shPass;
    this.quad.frustumCulled = false;
    this.sh = shTarget();
  }

  /** The capture cube's face size (px), 0 with no targets. */
  get size(): number {
    return this.capture?.width ?? 0;
  }

  /** Whether the surfaces have an environment from it to keep (a PMREM, of this size or the last). */
  get bound(): boolean {
    return this.pmrem !== null || this.retired !== null;
  }

  /**
   * Targets for a capture of `size`: a capture cube of that size (in place of another's: no
   * surface reads it) and the SH's target. A PMREM of another size is retired, not freed: the
   * surfaces keep it until the next filter makes one of the new size. True when the capture is new.
   */
  allocate(size: number): boolean {
    this.sh ??= shTarget();
    if (this.capture && this.capture.width === size) return false;
    this.capture?.dispose();
    this.capture = captureTarget(size);
    this.cubeCamera.renderTarget = this.capture;
    this.shPass.uniforms.uSource!.value = this.capture.texture;
    this.shPass.uniforms.uSourceLod!.value = shSourceLod(size);
    if (this.pmrem && this.pmrem.width !== size) {
      this.retired?.dispose();
      this.retired = this.pmrem;
      this.pmrem = null;
    }
    return true;
  }

  /** Make the capture cube on the GPU now, not when its first face is drawn. */
  allocateCapture(renderer: WebGLRenderer): void {
    if (this.capture) renderer.initRenderTarget(this.capture);
  }

  /** Free every target and buffer (Low), keeping the passes' materials. */
  freeTargets(): void {
    this.capture?.dispose();
    this.sh?.dispose();
    this.pmrem?.dispose();
    this.retired?.dispose();
    this.capture = this.sh = this.pmrem = this.retired = null;
    this.generator.freeGpuData();
    // The pass's triangle too (uploaded again at its next draw), so Low keeps no buffer of it.
    this.quad.geometry.dispose();
    this.shPass.uniforms.uSource!.value = null;
  }

  /** The targets alive now: the capture, the SH, the PMREM (and a retired one), and the generator's copy of the cube. */
  get renderTargets(): number {
    return [this.capture, this.sh, this.pmrem, this.retired, this.generator.sourceTarget].filter((t) => t !== null).length;
  }

  /**
   * Capture one face of the sky (from the sky's centre, without the sun's disc) into the capture
   * cube. Its mips are made once the last face is in, for the SH pass.
   */
  captureFace(renderer: WebGLRenderer, sky: Sky, face: number): void {
    const capture = this.capture;
    if (!capture) return;
    this.cubeCamera.position.copy(sky.object.position);
    this.cubeCamera.updateMatrixWorld(true);
    capture.texture.mipmapsAutoUpdate = face === FACES - 1;
    const previous = renderer.getRenderTarget();
    const previousFace = renderer.getActiveCubeFace();
    const previousLevel = renderer.getActiveMipmapLevel();
    renderer.setRenderTarget(capture, face);
    sky.capture(renderer, this.cubeCamera.children[face] as PerspectiveCamera);
    renderer.setRenderTarget(previous, previousFace, previousLevel);
  }

  /**
   * Filter the captured cube into the PMREM and project it into the SH: the new environment, in
   * one go. A retired PMREM is freed once the new one is made. Throws if the PMREM is not the
   * capture's size (three filtering at its own size after all; see SizedPmremGenerator).
   */
  filter(renderer: WebGLRenderer, chroma: number): void {
    const capture = this.capture;
    const sh = this.sh;
    if (!capture || !sh) return;
    // The first filter at a size makes the PMREM's target; every later one refilters into it.
    this.pmrem = this.generator.fromCubemap(capture.texture, this.pmrem);
    if (this.pmrem.width !== capture.width) {
      throw new Error(`sky light: PMREM ${this.pmrem.width} px, capture ${capture.width} px (three's PMREMGenerator._setSize ignored?)`);
    }
    this.retired?.dispose();
    this.retired = null;
    this.shPass.uniforms.uChroma!.value = chroma;
    const previous = renderer.getRenderTarget();
    const previousFace = renderer.getActiveCubeFace();
    const previousLevel = renderer.getActiveMipmapLevel();
    renderer.setRenderTarget(sh);
    renderer.render(this.quad, this.camera);
    renderer.setRenderTarget(previous, previousFace, previousLevel);
  }

  dispose(): void {
    this.freeTargets();
    this.generator.dispose();
    this.shPass.dispose();
    this.quad.geometry.dispose();
  }
}

/** Where the sky light comes from: the GPU's capture (`gpu`) or the CPU's model (`cpu`). */
export type SkyLightMode = 'gpu' | 'cpu';

/** What the sky light has done since startup, for the e2e tests (debug.ts). */
export interface SkyLightStats {
  /** `gpu` or `cpu`, null before {@link SkyLight.attach}. */
  readonly mode: SkyLightMode | null;
  /** The capture cube's face size (px), 0 on the CPU. */
  readonly size: number;
  /** The PMREM's face size (px) in force, 0 with none: the capture's once a refresh at a new size is done. */
  readonly pmremSize: number;
  /** Cube faces captured and filters run (a PMREM and an SH each) on the GPU, SH projected on the CPU. */
  readonly faces: number;
  readonly pmrems: number;
  readonly cpuFills: number;
  /** Times the GPU's passes (the PMREM generator's materials, the SH pass) were made: once at most, as Low keeps them. */
  readonly gpuSetups: number;
  /** Whether a refresh is under way (faces still to capture, or the filter). */
  readonly pending: boolean;
  /** The render targets alive now (SKY_LIGHT_GPU_TARGETS on the GPU between refreshes). */
  readonly renderTargets: number;
}

/** Cosine of IBL_REFRESH_MIN_DEG: a sun direction closer to the light's than this is no move. */
const REFRESH_COS = Math.cos((IBL_REFRESH_MIN_DEG * Math.PI) / 180);

/**
 * The sky's image-based light (see the top of this file): the SH sky light on every preset, and
 * the PMREM on those with a `pmremSize` where the GPU draws half-float targets. Make it after the
 * Atmosphere and the Sky; {@link attach} it once the atmosphere is attached, before the first
 * frame; call {@link update} once per frame (it does nothing unless a refresh is under way); call
 * {@link setQuality} on a preset change, outside the frame callback.
 */
export class SkyLight implements DrawnOnce {
  readonly uniforms: SkyLightUniforms;
  private readonly look: Look;
  private readonly sky: Sky;
  private readonly atmosphere: Atmosphere;
  private renderer: WebGLRenderer | null = null;
  /** The GPU's passes, once a preset has needed them (kept on Low, without targets). */
  private gpu: GpuSkyLight | null = null;
  /** Whether the preset in force draws the sky light on the GPU. */
  private onGpu = false;
  private cpu: CpuSkySh | null = null;
  private readonly sh = createSh();
  /** The next face to capture (0–5), 6 for the filter, -1 when idle. */
  private step = -1;
  /** Whether the CPU is at a new palette's light, a step a frame. */
  private filling = false;
  /** The sun or the palette moved on while a capture was under way: start another once it is filtered. */
  private dirty = false;
  /** The sun and the palette (Atmosphere.paletteChanges) the light in force, or under way, was made for. */
  private madeAzimuthDeg = Number.NaN;
  private madeElevationDeg = Number.NaN;
  private madePalette = -1;
  /** How far the clouds had slid then ({@link Sky.drift}). */
  private madeDrift = Number.NaN;
  /**
   * Whether it follows the sun and the palette by itself. Off while the day passes (LiveHour.pass), when they
   * move in steps too small to be worth a light each: {@link renew} asks for one. The clouds' drift still does.
   */
  following = true;
  private faceCount = 0;
  private pmremCount = 0;
  private cpuFillCount = 0;
  private gpuSetupCount = 0;
  private stopSun: (() => void) | null = null;

  constructor(look: Look, sky: Sky, atmosphere: Atmosphere) {
    this.look = look;
    this.sky = sky;
    this.atmosphere = atmosphere;
    this.uniforms = skyLightUniforms(look);
  }

  /**
   * Whether a preset's surfaces reflect the PMREM (its `pmremSize`, where the renderer draws
   * half-float targets): the surface material's SURFACE_ENV_MAP (surface.ts, setSurfaceQuality).
   */
  envMap(preset: QualityPreset): boolean {
    return PRESETS[preset].pmremSize > 0 && this.renderer !== null && drawsHalfFloat(this.renderer);
  }

  /** Start on a preset with this renderer: its sky light, made now. Then follow the sun. */
  attach(renderer: WebGLRenderer, preset: QualityPreset): void {
    this.renderer = renderer;
    this.setQuality(preset);
    // Called at once with the sun in force, which the light above was made for.
    let now = true;
    this.stopSun = this.atmosphere.onSunChange(() => {
      if (!now) this.sunMoved();
    });
    now = false;
  }

  /**
   * Put a preset in force. On the GPU at a new size: a capture cube of that size, and a refresh
   * one face a frame as for a sun move, the surfaces keeping the environment of the size before
   * until it is filtered (no stall at the switch). Coming from Low (no environment to keep) or at
   * startup: the whole capture at once. To Low: every GPU target freed (its passes kept, so a
   * return compiles nothing), and the SH on the CPU at once. Outside the frame callback only: it
   * allocates, and the first PMREM compiles its programs. Call it after Engine.setQuality, so the
   * sky is captured on the new path.
   */
  setQuality(preset: QualityPreset): void {
    const renderer = this.renderer;
    if (!renderer) throw new Error('SkyLight.setQuality before attach');
    const size = PRESETS[preset].pmremSize;
    if (this.envMap(preset)) {
      const gpu = this.gpu;
      const keep = this.onGpu && gpu !== null && gpu.bound;
      this.onGpu = true;
      if (!gpu) {
        this.gpu = new GpuSkyLight(renderer, size);
        this.gpuSetupCount++;
      }
      this.filling = false;
      const fresh = gpu ? gpu.allocate(size) : true;
      this.uniforms.uSkyShMap.value = this.gpu!.sh!.texture;
      if (keep) {
        // A new size: capture anew, one face a frame (one under way restarts on the new cube), the
        // cube itself made here.
        if (fresh) {
          gpu.allocateCapture(renderer);
          this.start();
        }
        return;
      }
      // Nothing to keep: draw the sky's programs as a capture would, then the whole light now.
      this.sky.repickPrograms();
      this.refreshNow();
    } else {
      this.onGpu = false;
      this.gpu?.freeTargets();
      if (this.gpu) this.sky.freeCapture();
      this.uniforms.uSkyShMap.value = null;
      this.uniforms.uEnvMap.value = null;
      this.uniforms.uEnvMaxLod.value = 0;
      this.step = -1;
      this.dirty = false;
      this.fillCpu();
    }
  }

  /**
   * Run the next step of a refresh under way, if any: one face, or the filter; on the CPU, an eighth of a
   * new palette's light. One starts here when
   * the clouds have slid on by IBL_REFRESH_DRIFT_DEG. Allocates nothing.
   */
  update(): void {
    if (this.filling) {
      if (this.cpu!.step(this.sh)) this.writeCpu();
      return;
    }
    const gpu = this.gpu;
    const renderer = this.renderer;
    if (!gpu || !renderer || !this.onGpu) return;
    if (this.step < 0) {
      // Idle, until the clouds have slid on. A ride started afresh slides them back.
      if (Math.abs(this.sky.drift - this.madeDrift) < IBL_REFRESH_DRIFT_DEG) return;
      this.start();
    }
    if (this.step < FACES) {
      gpu.captureFace(renderer, this.sky, this.step);
      this.faceCount++;
      this.step++;
      return;
    }
    this.filter(gpu, renderer);
    this.step = -1;
    // The sun moved on during the capture: catch up with it now.
    if (this.dirty) this.start();
  }

  /**
   * On a new graphics context: the whole light again, for the sky as it is now (the old one, which a
   * refresh under way would keep until it is done, is gone). The CPU's is in the uniforms still. The
   * sky's table must be drawn.
   */
  restore(): void {
    if (this.onGpu) this.refreshNow();
  }

  /** Whether a refresh is under way: the light in force is still the one before it. */
  get busy(): boolean {
    return this.step >= 0 || this.filling;
  }

  /** Whether a refresh is dear: a capture and its filter on the GPU, not the CPU's few sums. */
  get dear(): boolean {
    return this.onGpu;
  }

  /** Start a refresh for the sun and the palette in force, if none is under way: {@link update} goes on with it. */
  renew(): void {
    if (this.busy) return;
    if (this.onGpu) this.start();
    else this.beginCpu();
  }

  /** Finish the refresh under way, and any it was followed by, now. Never from the frame callback. */
  finish(): void {
    while (this.busy) this.update();
  }

  /** The sky light's work since startup, and the targets it keeps. */
  get stats(): SkyLightStats {
    const gpu = this.onGpu ? this.gpu : null;
    return {
      mode: this.renderer ? (gpu ? 'gpu' : 'cpu') : null,
      size: gpu?.size ?? 0,
      pmremSize: gpu ? (gpu.pmrem?.width ?? gpu.retired?.width ?? 0) : 0,
      faces: this.faceCount,
      pmrems: this.pmremCount,
      cpuFills: this.cpuFillCount,
      gpuSetups: this.gpuSetupCount,
      pending: this.busy,
      renderTargets: this.renderTargets,
    };
  }

  /** The render targets alive now: the GPU's (SKY_LIGHT_GPU_TARGETS between refreshes), none on the CPU. */
  get renderTargets(): number {
    return this.gpu?.renderTargets ?? 0;
  }

  /** Free every target and pass, and stop following the sun. */
  dispose(): void {
    this.stopSun?.();
    this.stopSun = null;
    this.gpu?.dispose();
    this.gpu = null;
    this.onGpu = false;
    this.filling = false;
    this.cpu = null;
    this.step = -1;
    this.uniforms.uSkyShMap.value = null;
    this.uniforms.uEnvMap.value = null;
  }

  /**
   * The sun or the palette moved. Only a move of IBL_REFRESH_MIN_DEG or more from the light in
   * force (or under way), or a new palette, counts. On the CPU, the new SH now for a move, and over
   * the next frames for a palette; on the GPU, a new
   * capture from its first face, the old environment kept until it is done; one under way is
   * finished first, and another started after it (so a sun moved every frame still gets a new
   * light every 7 frames at most, never none).
   */
  private sunMoved(): void {
    if (!this.following || !this.movedSinceMade()) return;
    if (!this.onGpu) {
      if (this.filling || this.atmosphere.paletteChanges !== this.madePalette) this.beginCpu();
      else this.fillCpu();
    } else if (this.step >= 0) this.dirty = true;
    else this.start();
  }

  /** Whether the sun is IBL_REFRESH_MIN_DEG or more from the light's, or the palette is another. */
  private movedSinceMade(): boolean {
    const atmosphere = this.atmosphere;
    if (atmosphere.paletteChanges !== this.madePalette) return true;
    const deg = Math.PI / 180;
    const e0 = this.madeElevationDeg * deg;
    const e1 = atmosphere.sunElevationDeg * deg;
    const cos = Math.sin(e0) * Math.sin(e1) + Math.cos(e0) * Math.cos(e1) * Math.cos((atmosphere.sunAzimuthDeg - this.madeAzimuthDeg) * deg);
    // NaN (no light made yet) counts as a move.
    return !(cos >= REFRESH_COS);
  }

  /** Remember the sun and the palette a light is made for. */
  private madeNow(): void {
    this.madeAzimuthDeg = this.atmosphere.sunAzimuthDeg;
    this.madeElevationDeg = this.atmosphere.sunElevationDeg;
    this.madePalette = this.atmosphere.paletteChanges;
    if (this.onGpu) this.madeDrift = this.sky.drift;
  }

  /** Start a capture from its first face, one face a frame (see {@link update}). */
  private start(): void {
    this.madeNow();
    this.dirty = false;
    this.step = 0;
  }

  /** The whole GPU sky light at once (startup, and a return from Low). */
  private refreshNow(): void {
    const gpu = this.gpu;
    const renderer = this.renderer;
    if (!gpu || !renderer) return;
    this.madeNow();
    this.dirty = false;
    for (let face = 0; face < FACES; face++) gpu.captureFace(renderer, this.sky, face);
    this.faceCount += FACES;
    this.filter(gpu, renderer);
    this.step = -1;
  }

  private filter(gpu: GpuSkyLight, renderer: WebGLRenderer): void {
    gpu.filter(renderer, this.look.palette.skyLightChroma);
    this.pmremCount++;
    const pmrem = gpu.pmrem;
    this.uniforms.uEnvMap.value = pmrem?.texture ?? null;
    this.uniforms.uEnvMaxLod.value = pmrem ? pmrem.texture.mipmaps.length - 1 : 0;
  }

  /** Start the CPU's light for the sun and the palette in force: {@link update} goes on with it. */
  private beginCpu(): void {
    this.cpu ??= new CpuSkySh();
    this.madeNow();
    this.cpu.begin(this.look.palette, this.atmosphere.sunAzimuthDeg, this.atmosphere.sunElevationDeg);
    this.filling = true;
  }

  /** The CPU's light for the sun and the palette in force, now. */
  private fillCpu(): void {
    this.beginCpu();
    while (!this.cpu!.step(this.sh));
    this.writeCpu();
  }

  /** Put the CPU's light in force, whole. */
  private writeCpu(): void {
    this.filling = false;
    skyLightSh(this.sh, this.look.palette.skyLightChroma, this.sh);
    const vectors = this.uniforms.uSkySh.value;
    for (let k = 0; k < SH_COEFFICIENTS; k++) vectors[k]!.fromArray(this.sh, k * 3);
    this.cpuFillCount++;
  }
}
