import { ANIME, paintedSkyGlsl } from '../anime/look';
import {
  BufferGeometry,
  Camera,
  ClampToEdgeWrapping,
  DataTexture,
  Float32BufferAttribute,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoBlending,
  RGBAFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type IUniform,
  type Texture,
  type WebGLRenderer,
} from 'three';
import {
  AERIAL_CPU_MULTI_SCATTERING_LUT,
  AERIAL_CPU_TRANSMITTANCE_LUT,
  AERIAL_SKY_LIFT,
  AERIAL_SKY_SAMPLES,
  ATMOSPHERE_MULTI_SCATTERING_DIRECTIONS,
  ATMOSPHERE_MULTI_SCATTERING_LUT,
  ATMOSPHERE_MULTI_SCATTERING_STEPS,
  ATMOSPHERE_SKY_VIEW_LUT,
  ATMOSPHERE_SKY_VIEW_STEPS,
  ATMOSPHERE_TRANSMITTANCE_LUT,
  ATMOSPHERE_TRANSMITTANCE_STEPS,
  ATMOSPHERE_VIEW_ALTITUDE_KM,
  SKY_GRADE_SHOULDER,
  SKY_GRADE_TOP_ELEVATION,
  SUN_DISC_RADIANCE,
  SUN_DISC_RADIUS_DEG,
} from '../../config';
import type { Palette } from '../../palette';
import { LOOK_UNIFORMS_GLSL, type Look } from '../toon';
import {
  createLut,
  fillMultiScatteringLut,
  fillSkyViewLut,
  fillTransmittanceLut,
  hitsGround,
  linearRgb,
  luminance,
  skyViewInputs,
  skyViewRadiance,
  transmittance,
  type AtmosphereModel,
  type Lut,
  type Rgb,
  type SkyViewInputs,
} from './skyRadiance';

// The physical sky's tables on the GPU (PLAN §6, "Sky and atmosphere"; #52): Hillaire's
// transmittance, multiple-scattering and sky-view LUTs, each drawn by one full-screen pass. They
// are drawn when the renderer is attached and again only when the palette changes (3 passes) or
// the sun moves (the debug hooks; the sky view alone, 1 pass, and none for a turn in azimuth, as
// the sky view is kept relative to the sun's azimuth). Never per frame.
//
// Transmittance and multiple scattering are physical quantities over a wide range: half-float
// targets. The sky view holds the graded sky, which the grade's shoulder keeps within 0–1, so it
// is stored in 8 bits per channel, square-root encoded (precision where the sky is dark): the
// dome reads it on every sky pixel, and on SwiftShader an 8-bit fetch costs far less than a
// half-float one (Low's sky must cost no more than the painted dome's; see the PR of #52).
//
// Where the GPU cannot draw into half-float targets (neither EXT_color_buffer_float nor
// EXT_color_buffer_half_float, which three enables at start and which either make RGBA16F
// renderable in WebGL2, where filtering it is core), the tables are
// filled on the CPU instead (skyRadiance.ts, the shaders' mirror) and the sky view uploaded as
// an 8-bit texture: the same sky, from the same code, at a one-off CPU cost.
//
// The dome and `skyColor` (worldMaterials.ts) read only the sky-view table, through the look's
// uniforms: every material made from the look shares the same uniform object, so a redraw or a
// switch of backend reaches them all.

/** Where the sky-view table is filled: by the GPU's passes, or on the CPU and uploaded. */
export type AtmosphereBackend = 'gpu' | 'cpu';
export const ATMOSPHERE_BACKENDS: readonly AtmosphereBackend[] = ['gpu', 'cpu'];

/** The dev and e2e URL parameter that forces a backend (`?atmosphere=cpu`), to test the fallback. */
export const ATMOSPHERE_PARAM = 'atmosphere';

/** The backend `?atmosphere=` names, or null when absent or unknown. */
export function atmosphereParam(search: string): AtmosphereBackend | null {
  const value = new URLSearchParams(search).get(ATMOSPHERE_PARAM);
  return (ATMOSPHERE_BACKENDS as readonly string[]).includes(value ?? '') ? (value as AtmosphereBackend) : null;
}

/** The atmosphere's uniforms in the look (see {@link atmosphereUniforms}). */
export interface AtmosphereUniforms {
  /**
   * The graded sky's radiance, relative to the sun's azimuth (skyRadiance.ts, skyViewUnitCoords),
   * square-root encoded in 8 bits.
   */
  uSkyViewLut: IUniform<Texture | null>;
  /** The sun's azimuth as a horizontal unit vector (x, z), for the sky view's lookup. */
  uSunFlat: IUniform<Vector2>;
  /** The sun disc's HDR radiance at its middle (linear RGB). */
  uSunDiscRadiance: IUniform<Vector3>;
  /** Cosine of the disc's angular radius. */
  uSunDiscCos: IUniform<number>;
  /**
   * The light aerial perspective scatters in (aerial.ts, `aerialSky`): the sky near the horizon
   * round the azimuths, fitted ({@link AerialSkyFit}) so that no surface reads the sky view for it.
   */
  uAerialSky: IUniform<Vector3[]>;
}

/** The fit's terms: the horizon away from the sun and what the sun adds, then the lifted sky's difference from both. */
export const AERIAL_SKY_TERMS = 4;

const installed = new WeakMap<Look, AtmosphereUniforms>();

/**
 * The atmosphere's uniforms, put into the look's shared uniforms on first use, so every material
 * made from the look afterwards (the dome, the paddies' and the water's reflections) reads the
 * same objects. Make the {@link Atmosphere} before those materials. Until an atmosphere fills
 * it, the sky-view table is unset.
 */
export function atmosphereUniforms(look: Look): AtmosphereUniforms {
  let uniforms = installed.get(look);
  if (!uniforms) {
    uniforms = {
      uSkyViewLut: { value: null },
      uSunFlat: { value: new Vector2() },
      uSunDiscRadiance: { value: new Vector3() },
      uSunDiscCos: { value: Math.cos((SUN_DISC_RADIUS_DEG * Math.PI) / 180) },
      uAerialSky: { value: Array.from({ length: AERIAL_SKY_TERMS }, () => new Vector3()) },
    };
    Object.assign(look.uniforms, uniforms);
    installed.set(look, uniforms);
  }
  return uniforms;
}

const vec2Literal = (size: { readonly width: number; readonly height: number }): string =>
  `vec2(${size.width.toFixed(1)}, ${size.height.toFixed(1)})`;

/** The sun's azimuth, declared once for the chunks that read it (guarded). */
export const SUN_FLAT_GLSL = /* glsl */ `
#ifndef SUN_FLAT
#define SUN_FLAT
uniform vec2 uSunFlat;
#endif
`;

/**
 * The sky-view table's lookup, shared by the dome and `skyColor`: the graded sky's radiance in a
 * world direction (unit, or within a percent of it: the dome passes its interpolated one),
 * relative to the sun's azimuth (uSunFlat). Mirrors skyRadiance.ts's lookupSky. Kept lean: the
 * dome runs it on every sky pixel. An explicit level of detail spares the derivatives (the
 * table has no mipmaps). Guarded, so a shader may take it both from `skyColor` and from aerial
 * perspective (aerial.ts).
 */
export const SKY_VIEW_GLSL = /* glsl */ `
#ifndef SKY_VIEW_LOOKUP
#define SKY_VIEW_LOOKUP
${SUN_FLAT_GLSL}
uniform sampler2D uSkyViewLut;

${ANIME ? paintedSkyGlsl(ANIME) : ''}
vec3 skyView(vec3 d) {
  ${ANIME ? 'if (true) return paintedSky(d);' : ''}
  float cosAz = dot(d.xz, uSunFlat) * inversesqrt(max(dot(d.xz, d.xz), 1e-8));
  vec2 x = vec2(sqrt(max(0.5 - 0.5 * cosAz, 0.0)), 0.5 + 0.5 * sign(d.y) * sqrt(abs(d.y)));
  vec2 size = ${vec2Literal(ATMOSPHERE_SKY_VIEW_LUT)};
  vec3 encoded = textureLod(uSkyViewLut, 0.5 / size + x * (1.0 - 1.0 / size), 0.0).rgb;
  return encoded * encoded;
}
#endif
`;

const PASS_VERTEX = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** The model, its tables and its phase functions: skyRadiance.ts, line for line. */
const ATMOSPHERE_GLSL = /* glsl */ `
#define ATMO_PI 3.141592653589793
uniform float uBottomRadius;
uniform float uTopRadius;
uniform vec3 uRayleighScattering;
uniform float uRayleighScaleHeight;
uniform float uMieScattering;
uniform float uMieExtinction;
uniform float uMieScaleHeight;
uniform float uMieG;
uniform vec3 uOzoneAbsorption;
uniform float uOzoneCentre;
uniform float uOzoneHalfWidth;
uniform float uGroundAlbedo;
uniform float uBackscatter;

float discriminant(float r, float mu, float radius) {
  return (radius - r) * (radius + r) + r * r * mu * mu;
}

float raySphere(float r, float mu, float radius) {
  float disc = discriminant(r, mu, radius);
  if (disc < 0.0) return -1.0;
  float s = sqrt(disc);
  float nearHit = -r * mu - s;
  float farHit = -r * mu + s;
  if (nearHit > 0.0) return nearHit;
  return farHit > 0.0 ? farHit : -1.0;
}

float distanceToTop(float r, float mu) {
  return max(0.0, -r * mu + sqrt(max(discriminant(r, mu, uTopRadius), 0.0)));
}

bool hitsGround(float r, float mu) {
  return mu < 0.0 && discriminant(r, mu, uBottomRadius) >= 0.0;
}

// The near hit of a ray that meets the ground, 0 from on it (never the planet's far side), else -1.
float groundDistance(float r, float mu) {
  if (!hitsGround(r, mu)) return -1.0;
  return max(-r * mu - sqrt(discriminant(r, mu, uBottomRadius)), 0.0);
}

void sampleMedium(float altitude, out vec3 rayleigh, out float mie, out vec3 extinction) {
  float h = max(altitude, 0.0);
  float dr = exp(-h / uRayleighScaleHeight);
  float dm = exp(-h / uMieScaleHeight);
  float dozone = max(0.0, 1.0 - abs(h - uOzoneCentre) / uOzoneHalfWidth);
  mie = uMieScattering * dm;
  rayleigh = uRayleighScattering * dr;
  extinction = rayleigh + uMieExtinction * dm + uOzoneAbsorption * dozone;
}

float transmittanceH() {
  return sqrt((uTopRadius - uBottomRadius) * (uTopRadius + uBottomRadius));
}

vec2 transmittanceUnitCoords(float r, float mu) {
  float H = transmittanceH();
  float rho = sqrt(max((r - uBottomRadius) * (r + uBottomRadius), 0.0));
  float d = distanceToTop(r, mu);
  float dMin = uTopRadius - r;
  float dMax = rho + H;
  return vec2(dMax > dMin ? (d - dMin) / (dMax - dMin) : 0.0, rho / H);
}

float phaseLobe(float cosTheta) {
  return 1.0 + cosTheta * cosTheta * (cosTheta < 0.0 ? uBackscatter : 1.0);
}

float rayleighPhase(float cosTheta) {
  return 3.0 / (16.0 * ATMO_PI) * phaseLobe(cosTheta);
}

float miePhase(float cosTheta) {
  float g2 = uMieG * uMieG;
  float k = 3.0 / (8.0 * ATMO_PI) * ((1.0 - g2) / (2.0 + g2));
  return k * phaseLobe(cosTheta) / pow(max(1.0 + g2 - 2.0 * uMieG * cosTheta, 1e-6), 1.5);
}

`;

/** The transmittance table's lookup (every pass after the first reads it). */
const TRANSMITTANCE_LOOKUP_GLSL = /* glsl */ `
uniform sampler2D uTransmittanceLut;

vec3 lookupTransmittance(float r, float mu) {
  if (hitsGround(r, mu)) return vec3(0.0);
  vec2 size = ${vec2Literal(ATMOSPHERE_TRANSMITTANCE_LUT)};
  return texture2D(uTransmittanceLut, 0.5 / size + transmittanceUnitCoords(r, mu) * (1.0 - 1.0 / size)).rgb;
}
`;

/** The multiple-scattering table's lookup (the sky view's pass). */
const MULTI_SCATTERING_LOOKUP_GLSL = /* glsl */ `
uniform sampler2D uMultiScatteringLut;

vec3 lookupMultiScattering(float r, float muS) {
  vec2 x = clamp(vec2(muS * 0.5 + 0.5, (r - uBottomRadius) / (uTopRadius - uBottomRadius)), 0.0, 1.0);
  vec2 size = ${vec2Literal(ATMOSPHERE_MULTI_SCATTERING_LUT)};
  return texture2D(uMultiScatteringLut, 0.5 / size + x * (1.0 - 1.0 / size)).rgb;
}
`;

/** The ray march of the multiple-scattering and sky-view passes. */
const MARCH_GLSL = /* glsl */ `
// In-scattered radiance per unit sun illuminance along a ray from radius r (on the y axis) in
// direction d, the sun towards s, to the top or the ground (whose lit albedo it adds). With
// SKY_VIEW, the sky view's march (phases and the multiple-scattering table); without, the
// multiple-scattering table's own (isotropic, collecting the transfer in F).
void marchRay(float r, vec3 d, vec3 s, int steps, out vec3 L, out vec3 F) {
  L = vec3(0.0);
  F = vec3(0.0);
  float ground = groundDistance(r, d.y);
  float len = ground >= 0.0 ? ground : max(raySphere(r, d.y, uTopRadius), 0.0);
  if (ground < 0.0 && len <= 0.0) return;
  float cosTheta = dot(d, s);
  #ifdef SKY_VIEW
    float phaseR = rayleighPhase(cosTheta);
    float phaseM = miePhase(cosTheta);
  #else
    float phaseR = 1.0 / (4.0 * ATMO_PI);
    float phaseM = phaseR;
  #endif
  vec3 throughput = vec3(1.0);
  vec3 rayleigh;
  float mie;
  vec3 extinction;
  for (int i = 0; i < steps; i++) {
    float x0 = float(i) / float(steps);
    float x1 = float(i + 1) / float(steps);
    float xm = (float(i) + 0.5) / float(steps);
    float t = len * xm * xm;
    float dt = len * (x1 * x1 - x0 * x0);
    vec3 p = vec3(0.0, r, 0.0) + t * d;
    float ri = length(p);
    float muS = dot(p, s) / ri;
    sampleMedium(ri - uBottomRadius, rayleigh, mie, extinction);
    vec3 sunT = lookupTransmittance(ri, muS);
    vec3 scatter = rayleigh + mie;
    vec3 ext = max(extinction, vec3(1e-9));
    vec3 S = sunT * (rayleigh * phaseR + mie * phaseM);
    #ifdef SKY_VIEW
      S += lookupMultiScattering(ri, muS) * scatter;
    #endif
    vec3 stepT = exp(-ext * dt);
    L += throughput * (S - S * stepT) / ext;
    F += throughput * (scatter - scatter * stepT) / ext;
    throughput *= stepT;
  }
  if (ground >= 0.0) {
    vec3 p = vec3(0.0, r, 0.0) + ground * d;
    float ri = length(p);
    float muS = dot(p, s) / ri;
    L += throughput * lookupTransmittance(ri, muS) * (max(muS, 0.0) * uGroundAlbedo / ATMO_PI);
  }
}
`;

const TRANSMITTANCE_FRAGMENT = /* glsl */ `
${ATMOSPHERE_GLSL}

void main() {
  // Bruneton's mapping, inverted: this texel's altitude and view angle.
  vec2 x = (gl_FragCoord.xy - 0.5) / (${vec2Literal(ATMOSPHERE_TRANSMITTANCE_LUT)} - 1.0);
  float H = transmittanceH();
  float rho = H * x.y;
  float r = sqrt(rho * rho + uBottomRadius * uBottomRadius);
  float dMin = uTopRadius - r;
  float dMax = rho + H;
  float d = dMin + x.x * (dMax - dMin);
  float mu = d == 0.0 ? 1.0 : clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0);
  // Optical depth to the top, sampled quadratically (crowded where the air is densest).
  float len = distanceToTop(r, mu);
  vec3 depth = vec3(0.0);
  vec3 rayleigh;
  float mie;
  vec3 extinction;
  for (int i = 0; i < ${ATMOSPHERE_TRANSMITTANCE_STEPS}; i++) {
    float xi = (float(i) + 0.5) / ${ATMOSPHERE_TRANSMITTANCE_STEPS.toFixed(1)};
    float t = len * xi * xi;
    float dt = 2.0 * len * xi / ${ATMOSPHERE_TRANSMITTANCE_STEPS.toFixed(1)};
    float ri = sqrt(r * r + t * t + 2.0 * r * t * mu);
    sampleMedium(ri - uBottomRadius, rayleigh, mie, extinction);
    depth += extinction * dt;
  }
  gl_FragColor = vec4(exp(-depth), 1.0);
}
`;

const MULTI_SCATTERING_FRAGMENT = /* glsl */ `
${ATMOSPHERE_GLSL}
${TRANSMITTANCE_LOOKUP_GLSL}
${MARCH_GLSL}

void main() {
  vec2 x = (gl_FragCoord.xy - 0.5) / (${vec2Literal(ATMOSPHERE_MULTI_SCATTERING_LUT)} - 1.0);
  float muS = x.x * 2.0 - 1.0;
  float r = uBottomRadius + x.y * (uTopRadius - uBottomRadius);
  vec3 s = vec3(sqrt(max(1.0 - muS * muS, 0.0)), muS, 0.0);
  const int n = ${ATMOSPHERE_MULTI_SCATTERING_DIRECTIONS};
  vec3 Lsum = vec3(0.0);
  vec3 Fsum = vec3(0.0);
  vec3 L;
  vec3 F;
  for (int a = 0; a < n; a++) {
    for (int b = 0; b < n; b++) {
      // A stratified grid of directions, uniform over the sphere.
      float phi = 2.0 * ATMO_PI * (float(a) + 0.5) / float(n);
      float cosT = 1.0 - 2.0 * (float(b) + 0.5) / float(n);
      float sinT = sqrt(max(1.0 - cosT * cosT, 0.0));
      marchRay(r, vec3(sinT * cos(phi), cosT, sinT * sin(phi)), s, ${ATMOSPHERE_MULTI_SCATTERING_STEPS}, L, F);
      Lsum += L;
      Fsum += F;
    }
  }
  float count = float(n * n);
  // Second-order radiance, summed over every order as a geometric series of the transfer.
  gl_FragColor = vec4(Lsum / count / (1.0 - Fsum / count), 1.0);
}
`;

const SKY_VIEW_FRAGMENT = /* glsl */ `
#define SKY_VIEW
${LOOK_UNIFORMS_GLSL}
${ATMOSPHERE_GLSL}
${TRANSMITTANCE_LOOKUP_GLSL}
${MULTI_SCATTERING_LOOKUP_GLSL}
${MARCH_GLSL}
uniform float uSunIntensity;
uniform float uHorizonPull;
uniform float uTopPull;
uniform float uSaturation;
uniform float uContrast;

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722)); // palette-guard: not a colour
}

// The painted gradient (the Phase 1 dome's), the art direction's target.
vec3 paintedTarget(float dy, float cosAz, float cosSun) {
  float sunward = cosAz * 0.5 + 0.5;
  sunward *= sunward;
  float e = max(dy, 0.0);
  float low = mix(0.07, 0.12, sunward);
  vec3 c = sqrt(mix(uHorizonAway, uHorizon, sunward));
  c = mix(c, sqrt(uSkyLow), smoothstep(0.0, low, e));
  c = mix(c, sqrt(uSkyUpper), smoothstep(low * 0.8, 0.26, e));
  c = mix(c, sqrt(uSkyTop), smoothstep(0.18, 0.6, e));
  float s = max(cosSun, 0.0);
  float glow = clamp(0.45 * pow(s, 6.0) + 0.55 * pow(s, 80.0), 0.0, 1.0);
  return mix(c * c, uSunGlow, glow);
}

// The art-direction grade: hue pulled to the target's with the luminance kept, saturation,
// the luminance range compressed about 1; then the display's shoulder, rolling the brightest
// channel off towards 1.
vec3 gradeSky(vec3 L, vec3 target, float dy) {
  float lum = luma(L);
  vec3 pulled = target * (lum / max(luma(target), 1e-6));
  L = mix(L, pulled, mix(uHorizonPull, uTopPull, smoothstep(0.0, ${SKY_GRADE_TOP_ELEVATION.toFixed(4)}, max(dy, 0.0))));
  L = max(vec3(lum) + (L - vec3(lum)) * uSaturation, 0.0) * pow(max(lum, 1e-6), uContrast - 1.0);
  return L;
}

vec3 shoulderSky(vec3 L) {
  float peak = max(max(L.r, L.g), max(L.b, 1e-6));
  const float knee = ${SKY_GRADE_SHOULDER.toFixed(4)};
  float rolled = peak <= knee ? peak : knee + (1.0 - knee) * (1.0 - exp(-(peak - knee) / (1.0 - knee)));
  return L * (rolled / peak);
}

void main() {
  vec2 x = (gl_FragCoord.xy - 0.5) / (${vec2Literal(ATMOSPHERE_SKY_VIEW_LUT)} - 1.0);
  float sv = 2.0 * x.y - 1.0;
  float dy = sign(sv) * sv * sv;
  float cosAz = 1.0 - 2.0 * x.x * x.x;
  float sunY = uSunDir.y;
  vec3 s = vec3(sqrt(max(1.0 - sunY * sunY, 0.0)), sunY, 0.0);
  float y = max(dy, 0.0);
  float horizontal = sqrt(max(1.0 - y * y, 0.0));
  vec3 d = vec3(horizontal * cosAz, y, horizontal * sqrt(max(1.0 - cosAz * cosAz, 0.0)));
  vec3 L;
  vec3 F;
  marchRay(uBottomRadius + ${ATMOSPHERE_VIEW_ALTITUDE_KM.toFixed(6)}, d, s, ${ATMOSPHERE_SKY_VIEW_STEPS}, L, F);
  vec3 target = paintedTarget(y, cosAz, dot(d, s));
  vec3 color = shoulderSky(gradeSky(L * uSunIntensity, target, y));
  if (dy < 0.0) {
    // Below the horizon: the painted ground haze at the horizon's luminance.
    float below = -dy;
    float scale = luma(color) / max(luma(target), 1e-6);
    vec3 haze = mix(sqrt(uHorizonAway), sqrt(uGroundHaze), 0.35);
    vec3 g = mix(haze, sqrt(uGroundHaze), smoothstep(0.0, 0.25, below));
    color = mix(color, g * g * scale, smoothstep(0.0, 0.004, below));
  }
  // Square-root encoded into the 8-bit table (the grade's shoulder keeps the sky within 1).
  gl_FragColor = vec4(sqrt(color), 1.0);
}
`;

/** The parameter uniforms the passes share (the look's are added for the sky view). */
interface ParamUniforms {
  [name: string]: IUniform;
  uBottomRadius: IUniform<number>;
  uTopRadius: IUniform<number>;
  uRayleighScattering: IUniform<Vector3>;
  uRayleighScaleHeight: IUniform<number>;
  uMieScattering: IUniform<number>;
  uMieExtinction: IUniform<number>;
  uMieScaleHeight: IUniform<number>;
  uMieG: IUniform<number>;
  uOzoneAbsorption: IUniform<Vector3>;
  uOzoneCentre: IUniform<number>;
  uOzoneHalfWidth: IUniform<number>;
  uGroundAlbedo: IUniform<number>;
  uBackscatter: IUniform<number>;
  uTransmittanceLut: IUniform<Texture | null>;
  uMultiScatteringLut: IUniform<Texture | null>;
  uSunIntensity: IUniform<number>;
  uHorizonPull: IUniform<number>;
  uTopPull: IUniform<number>;
  uSaturation: IUniform<number>;
  uContrast: IUniform<number>;
}

function lutTarget(
  size: { readonly width: number; readonly height: number },
  name: string,
  type: typeof HalfFloatType | typeof UnsignedByteType = HalfFloatType,
): WebGLRenderTarget {
  const target = new WebGLRenderTarget(size.width, size.height, {
    type,
    format: RGBAFormat,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    wrapS: ClampToEdgeWrapping,
    wrapT: ClampToEdgeWrapping,
    generateMipmaps: false,
    depthBuffer: false,
  });
  target.texture.name = name;
  return target;
}

function passMaterial(name: string, fragmentShader: string, uniforms: Record<string, IUniform>): ShaderMaterial {
  return new ShaderMaterial({
    name,
    uniforms,
    vertexShader: PASS_VERTEX,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
    blending: NoBlending,
  });
}

/** The GPU's tables: two half-float targets and the 8-bit sky view, and the passes that draw them. */
class GpuLuts {
  readonly transmittance = lutTarget(ATMOSPHERE_TRANSMITTANCE_LUT, 'atmosphere-transmittance');
  readonly multiScattering = lutTarget(ATMOSPHERE_MULTI_SCATTERING_LUT, 'atmosphere-multi-scattering');
  readonly skyView = lutTarget(ATMOSPHERE_SKY_VIEW_LUT, 'atmosphere-sky-view', UnsignedByteType);
  private readonly transmittancePass: ShaderMaterial;
  private readonly multiScatteringPass: ShaderMaterial;
  private readonly skyViewPass: ShaderMaterial;
  // The passes' full-screen triangle (the vertex shader ignores the camera). Their own, not
  // FullScreenQuad's: that geometry is shared by every post pass, and the post chain's disposal
  // on a switch to Low would free it from under the tables.
  private readonly quad = new Mesh(fullScreenTriangle());
  private readonly camera = new Camera();

  constructor(params: ParamUniforms, look: Look) {
    this.quad.frustumCulled = false;
    params.uTransmittanceLut.value = this.transmittance.texture;
    params.uMultiScatteringLut.value = this.multiScattering.texture;
    this.transmittancePass = passMaterial('atmosphere-transmittance', TRANSMITTANCE_FRAGMENT, params);
    this.multiScatteringPass = passMaterial('atmosphere-multi-scattering', MULTI_SCATTERING_FRAGMENT, params);
    this.skyViewPass = passMaterial('atmosphere-sky-view', SKY_VIEW_FRAGMENT, { ...look.uniforms, ...params });
  }

  /** Draw the tables: every one (3 passes), or the sky view alone (1). Returns the passes drawn. */
  draw(renderer: WebGLRenderer, all: boolean): number {
    const previous = renderer.getRenderTarget();
    if (all) {
      this.pass(renderer, this.transmittancePass, this.transmittance);
      this.pass(renderer, this.multiScatteringPass, this.multiScattering);
    }
    this.pass(renderer, this.skyViewPass, this.skyView);
    renderer.setRenderTarget(previous);
    return all ? 3 : 1;
  }

  private pass(renderer: WebGLRenderer, material: ShaderMaterial, target: WebGLRenderTarget): void {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.quad, this.camera);
  }

  dispose(): void {
    this.transmittance.dispose();
    this.multiScattering.dispose();
    this.skyView.dispose();
    this.transmittancePass.dispose();
    this.multiScatteringPass.dispose();
    this.skyViewPass.dispose();
    this.quad.geometry.dispose();
  }
}

/** A triangle covering clip space, as the passes draw it. */
function fullScreenTriangle(): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
  return geometry;
}

/** The CPU's tables (the fallback): float arrays, and the sky view uploaded as the GPU's is stored. */
class CpuLuts {
  readonly transmittance = createLut(ATMOSPHERE_TRANSMITTANCE_LUT.width, ATMOSPHERE_TRANSMITTANCE_LUT.height);
  readonly multiScattering = createLut(ATMOSPHERE_MULTI_SCATTERING_LUT.width, ATMOSPHERE_MULTI_SCATTERING_LUT.height);
  readonly skyView = createLut(ATMOSPHERE_SKY_VIEW_LUT.width, ATMOSPHERE_SKY_VIEW_LUT.height);
  readonly texture: DataTexture;
  private readonly bytes: Uint8Array;

  constructor() {
    const { width, height } = ATMOSPHERE_SKY_VIEW_LUT;
    this.bytes = new Uint8Array(width * height * 4);
    this.texture = new DataTexture(this.bytes, width, height, RGBAFormat, UnsignedByteType);
    this.texture.minFilter = LinearFilter;
    this.texture.magFilter = LinearFilter;
    this.texture.wrapS = ClampToEdgeWrapping;
    this.texture.wrapT = ClampToEdgeWrapping;
    this.texture.generateMipmaps = false;
    this.texture.name = 'atmosphere-sky-view-cpu';
  }

  /** Fill the tables: every one, or the sky view alone; then upload the sky view. */
  fill(model: AtmosphereModel, inputs: SkyViewInputs, all: boolean): void {
    if (all) {
      fillTransmittanceLut(model, this.transmittance);
      fillMultiScatteringLut(model, this.transmittance, this.multiScattering);
    }
    fillSkyViewLut(inputs, this.transmittance, this.multiScattering, this.skyView);
    encodeSkyView(this.skyView.data, this.bytes);
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
  }
}

/** The sky view's 8-bit storage: square-root encoded, as the sky-view pass writes it. */
export function encodeSkyView(radiance: Float32Array, out: Uint8Array): Uint8Array {
  for (let i = 0; i < radiance.length; i++) out[i] = Math.round(Math.sqrt(Math.min(Math.max(radiance[i]!, 0), 1)) * 255);
  return out;
}

export interface AtmosphereOptions {
  /**
   * Force a backend (`?atmosphere=`, dev and e2e builds); by default `gpu` where the renderer
   * can draw into half-float targets, else `cpu`. `gpu` where it cannot falls back to `cpu`.
   */
  readonly backend?: AtmosphereBackend;
}

const DEG = Math.PI / 180;

/**
 * Whether the renderer can draw into half-float targets: in WebGL2, EXT_color_buffer_float or
 * EXT_color_buffer_half_float (three enables both at start, and counts either as half-float
 * support) makes RGBA16F colour-renderable, and linear filtering of it is core.
 */
export function drawsHalfFloat(renderer: Pick<WebGLRenderer, 'extensions'>): boolean {
  return renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
}

/**
 * The sun as the {@link Atmosphere} holds it: the one object, rewritten in place whenever the
 * sun moves, that every {@link SunListener} is handed.
 */
export interface SunState {
  /** Azimuth and elevation in force (degrees; see Palette). */
  readonly azimuthDeg: number;
  readonly elevationDeg: number;
  /** Unit vector towards the sun: the look's `uSunDir` value, the same object every time. */
  readonly direction: Readonly<Vector3>;
}

/**
 * Told whenever the sun moves (a palette change, {@link Atmosphere.setSun}), with the sun in
 * force. Read it there and then: the object is rewritten on the next move. Must not move the sun.
 */
export type SunListener = (sun: SunState) => void;

const AERIAL_FIT_COS: readonly number[] = Array.from({ length: AERIAL_SKY_SAMPLES }, (_, i) => Math.cos((i / (AERIAL_SKY_SAMPLES - 1)) * Math.PI));

/**
 * The light aerial perspective scatters in, fitted from the CPU's model of the same graded sky the
 * sky view holds (skyRadiance.ts, skyViewRadiance): at the horizon and AERIAL_SKY_LIFT above it,
 * `a + b · max(cos, 0)²` of the azimuth from the sun, by least squares over AERIAL_SKY_SAMPLES
 * azimuths. Low over the land the sky is that smooth, and a surface so needs no texture read (on
 * Low, the read alone cost more than the whole budget). Its tables are small (config.ts,
 * AERIAL_CPU_*), filled once per palette; a sun move only samples the sky again. Made once; a
 * fit allocates nothing.
 */
export class AerialSkyFit {
  private readonly transmittance: Lut = createLut(AERIAL_CPU_TRANSMITTANCE_LUT.width, AERIAL_CPU_TRANSMITTANCE_LUT.height);
  private readonly multiScattering: Lut = createLut(AERIAL_CPU_MULTI_SCATTERING_LUT.width, AERIAL_CPU_MULTI_SCATTERING_LUT.height);
  private readonly sample: Rgb = [0, 0, 0];

  /** Refill the tables for the inputs' model (a new palette). */
  setModel(inputs: SkyViewInputs): void {
    fillTransmittanceLut(inputs.model, this.transmittance);
    fillMultiScatteringLut(inputs.model, this.transmittance, this.multiScattering);
  }

  /** Fit the inputs' sky into `out` (AERIAL_SKY_TERMS vectors), in place. */
  fit(inputs: SkyViewInputs, out: readonly Vector3[]): void {
    this.fitAt(inputs, 0, out[0]!, out[1]!);
    this.fitAt(inputs, AERIAL_SKY_LIFT, out[2]!, out[3]!);
    out[2]!.sub(out[0]!);
    out[3]!.sub(out[1]!);
  }

  private fitAt(inputs: SkyViewInputs, dy: number, a: Vector3, b: Vector3): void {
    let ss = 0;
    let s2 = 0;
    a.setScalar(0);
    b.setScalar(0);
    for (const cos of AERIAL_FIT_COS) {
      const s = Math.max(cos, 0) ** 2;
      const [x, y, z] = skyViewRadiance(inputs, this.transmittance, this.multiScattering, dy, cos, this.sample);
      ss += s;
      s2 += s * s;
      a.set(a.x + x, a.y + y, a.z + z);
      b.set(b.x + x * s, b.y + y * s, b.z + z * s);
    }
    // The normal equations of [1, s]: a holds Σ sky and b Σ s · sky until solved.
    const n = AERIAL_FIT_COS.length;
    const det = n * s2 - ss * ss;
    const solve = (sum: number, weighted: number): number => (n * weighted - ss * sum) / det;
    b.set(solve(a.x, b.x), solve(a.y, b.y), solve(a.z, b.z));
    a.set((a.x - b.x * ss) / n, (a.y - b.y * ss) / n, (a.z - b.z * ss) / n);
  }
}

/**
 * The physical sky: its tables, the art direction's grade baked into the sky view, and the sun
 * disc's radiance, all in the look's shared uniforms. Make it right after the look (before any
 * material), then {@link attach} the renderer before the first frame.
 *
 * It is the sun's one owner. Whatever moves the sun (the debug hooks now, a day cycle later)
 * calls {@link setSun} or {@link setPalette}, which write the look's `uSunDir`, the sky view and
 * the disc together. Whatever follows the sun (the shadowed sun of #55, its shadow camera)
 * subscribes with {@link onSunChange} instead of writing `uSunDir` itself, so that one move
 * updates the light, the sky and the shadows alike.
 */
export class Atmosphere {
  readonly uniforms: AtmosphereUniforms;
  private readonly look: Look;
  private readonly params: ParamUniforms;
  private readonly forced: AtmosphereBackend | null;
  private renderer: WebGLRenderer | null = null;
  private gpu: GpuLuts | null = null;
  private cpu: CpuLuts | null = null;
  private current: AtmosphereBackend | null = null;
  private palette: Palette;
  /** The sky view's inputs, the model among them: rewritten in place by a palette change. */
  private readonly inputs: SkyViewInputs;
  private azimuthDeg: number;
  private elevationDeg: number;
  private readonly aerial = new AerialSkyFit();
  private readonly sunTransmittance: Rgb = [0, 0, 0];
  private readonly discColour: Rgb = [0, 0, 0];
  private passCount = 0;
  private cpuFillCount = 0;
  private paletteCount = 0;
  private readonly sun: { azimuthDeg: number; elevationDeg: number; readonly direction: Vector3 };
  private readonly sunListeners: SunListener[] = [];

  constructor(look: Look, options: AtmosphereOptions = {}) {
    this.look = look;
    this.uniforms = atmosphereUniforms(look);
    this.forced = options.backend ?? null;
    this.palette = look.palette;
    this.inputs = skyViewInputs(look.palette, 0);
    this.azimuthDeg = look.palette.sunAzimuthDeg;
    this.elevationDeg = look.palette.sunElevationDeg;
    this.sun = { azimuthDeg: this.azimuthDeg, elevationDeg: this.elevationDeg, direction: look.uniforms.uSunDir.value };
    const v = (): IUniform<Vector3> => ({ value: new Vector3() });
    const n = (): IUniform<number> => ({ value: 0 });
    this.params = {
      uBottomRadius: n(),
      uTopRadius: n(),
      uRayleighScattering: v(),
      uRayleighScaleHeight: n(),
      uMieScattering: n(),
      uMieExtinction: n(),
      uMieScaleHeight: n(),
      uMieG: n(),
      uOzoneAbsorption: v(),
      uOzoneCentre: n(),
      uOzoneHalfWidth: n(),
      uGroundAlbedo: n(),
      uBackscatter: n(),
      uTransmittanceLut: { value: null },
      uMultiScatteringLut: { value: null },
      uSunIntensity: n(),
      uHorizonPull: n(),
      uTopPull: n(),
      uSaturation: n(),
      uContrast: n(),
    };
    this.writeParams();
  }

  /** The backend filling the sky view; null until {@link attach}. */
  get backend(): AtmosphereBackend | null {
    return this.current;
  }

  /** Full-screen passes drawn on the GPU since construction (3 at attach, then only on a change). */
  get passes(): number {
    return this.passCount;
  }

  /** Times the CPU filled the sky view (the fallback). */
  get cpuFills(): number {
    return this.cpuFillCount;
  }

  /** Palettes put in force since construction ({@link setPalette}): a change of count is a new palette, even one changed in place. */
  get paletteChanges(): number {
    return this.paletteCount;
  }

  /** The sun's azimuth and elevation in force (degrees; see Palette). */
  get sunAzimuthDeg(): number {
    return this.azimuthDeg;
  }

  get sunElevationDeg(): number {
    return this.elevationDeg;
  }

  /**
   * Follow the sun: `listener` is called now with the sun in force, then on every move. Returns
   * the function that stops it. Subscribing allocates; a move allocates nothing.
   */
  onSunChange(listener: SunListener): () => void {
    this.sunListeners.push(listener);
    listener(this.sun);
    return () => {
      const i = this.sunListeners.indexOf(listener);
      if (i >= 0) this.sunListeners.splice(i, 1);
    };
  }

  /**
   * Draw the tables with this renderer: on the GPU where it can draw into half-float targets
   * ({@link drawsHalfFloat}), else on the CPU. Call once, before the first frame.
   */
  attach(renderer: WebGLRenderer): void {
    this.renderer = renderer;
    this.useBackend(this.forced ?? 'gpu');
  }

  /**
   * Switch where the sky view is filled (the e2e fallback test), and fill it there: `gpu` where
   * the renderer cannot falls back to `cpu`. Frees the other backend's tables. Outside the frame
   * loop only: a switch allocates the new backend's tables.
   */
  useBackend(backend: AtmosphereBackend): void {
    const renderer = this.renderer;
    if (!renderer) throw new Error('Atmosphere.useBackend before attach');
    const gpu = backend === 'gpu' && drawsHalfFloat(renderer);
    this.current = gpu ? 'gpu' : 'cpu';
    if (gpu) {
      this.cpu?.dispose();
      this.cpu = null;
      this.gpu ??= new GpuLuts(this.params, this.look);
    } else {
      this.gpu?.dispose();
      this.gpu = null;
      this.cpu ??= new CpuLuts();
    }
    this.redraw(true);
  }

  /**
   * Put a palette in force: its atmosphere, its grade and its sun. Call after applyPalette(look,
   * palette), which writes the painted colours the grade pulls towards. Redraws every table
   * (3 passes) and tells the sun's listeners. Allocates nothing: the model and the sky view's
   * inputs are rewritten in place, so a day cycle can call it every frame.
   */
  setPalette(palette: Palette): void {
    this.palette = palette;
    this.paletteCount++;
    skyViewInputs(palette, Math.sin(palette.sunElevationDeg * DEG), this.inputs);
    this.azimuthDeg = palette.sunAzimuthDeg;
    this.elevationDeg = palette.sunElevationDeg;
    this.writeParams();
    this.redraw(true);
    this.tellSun();
  }

  /**
   * Move the sun: the one way in for anything that moves it (the debug hooks, a day cycle).
   * Writes the look's sun direction, which lights everything, the sun disc, and the sky view,
   * redrawn in one pass when the elevation changes (the table is relative to the sun's azimuth,
   * so a turn needs none); then tells the sun's listeners ({@link onSunChange}). Allocates nothing.
   */
  setSun(azimuthDeg: number, elevationDeg: number): void {
    const elevationChanged = elevationDeg !== this.elevationDeg;
    this.azimuthDeg = azimuthDeg;
    this.elevationDeg = elevationDeg;
    this.writeSun();
    if (elevationChanged) this.redraw(false);
    this.tellSun();
  }

  /** Free both backends' tables (whichever were made) and stop the sun's listeners. */
  dispose(): void {
    this.gpu?.dispose();
    this.cpu?.dispose();
    this.gpu = null;
    this.cpu = null;
    this.current = null;
    this.uniforms.uSkyViewLut.value = null;
    this.sunListeners.length = 0;
  }

  private tellSun(): void {
    this.sun.azimuthDeg = this.azimuthDeg;
    this.sun.elevationDeg = this.elevationDeg;
    for (let i = 0; i < this.sunListeners.length; i++) this.sunListeners[i]!(this.sun);
  }

  private writeParams(): void {
    const m = this.inputs.model;
    const p = this.params;
    const palette = this.palette;
    p.uBottomRadius.value = m.bottomRadius;
    p.uTopRadius.value = m.topRadius;
    p.uRayleighScattering.value.fromArray(m.rayleighScattering);
    p.uRayleighScaleHeight.value = m.rayleighScaleHeight;
    p.uMieScattering.value = m.mieScattering;
    p.uMieExtinction.value = m.mieExtinction;
    p.uMieScaleHeight.value = m.mieScaleHeight;
    p.uMieG.value = m.mieG;
    p.uOzoneAbsorption.value.fromArray(m.ozoneAbsorption);
    p.uOzoneCentre.value = m.ozoneCentre;
    p.uOzoneHalfWidth.value = m.ozoneHalfWidth;
    p.uGroundAlbedo.value = m.groundAlbedo;
    p.uBackscatter.value = m.backscatter;
    p.uSunIntensity.value = palette.sunIntensity;
    p.uHorizonPull.value = palette.skyHorizonPull;
    p.uTopPull.value = palette.skyTopPull;
    p.uSaturation.value = palette.skySaturation;
    p.uContrast.value = palette.skyContrast;
    this.aerial.setModel(this.inputs);
    this.writeSun();
  }

  /** The look's sun direction (as toon.ts's sunDirection) and the disc's radiance, in place. */
  private writeSun(): void {
    const el = this.elevationDeg * DEG;
    const az = this.azimuthDeg * DEG;
    const sunY = Math.sin(el);
    this.look.uniforms.uSunDir.value.set(Math.sin(az) * Math.cos(el), sunY, -Math.cos(az) * Math.cos(el));
    this.uniforms.uSunFlat.value.set(Math.sin(az), -Math.cos(az));
    this.inputs.sunY = sunY;
    this.aerial.fit(this.inputs, this.uniforms.uAerialSky.value);
    // The disc: the palette's colour at the luminance of the sunlight that reaches the eye.
    const r = this.inputs.model.bottomRadius + ATMOSPHERE_VIEW_ALTITUDE_KM;
    const T = this.sunTransmittance;
    if (hitsGround(this.inputs.model, r, sunY)) T.fill(0);
    else transmittance(this.inputs.model, r, sunY, ATMOSPHERE_TRANSMITTANCE_STEPS, T);
    const k = this.palette.sunIntensity * SUN_DISC_RADIANCE * luminance(T);
    linearRgb(this.palette.sunDisc, this.discColour);
    this.uniforms.uSunDiscRadiance.value.set(this.discColour[0] * k, this.discColour[1] * k, this.discColour[2] * k);
  }

  /** Fill the tables on the backend in force: every one, or the sky view alone. */
  private redraw(all: boolean): void {
    const renderer = this.renderer;
    if (!renderer || !this.current) return;
    if (this.current === 'gpu' && this.gpu) {
      this.passCount += this.gpu.draw(renderer, all);
      this.uniforms.uSkyViewLut.value = this.gpu.skyView.texture;
    } else if (this.cpu) {
      this.cpu.fill(this.inputs.model, this.inputs, all);
      this.cpuFillCount++;
      this.uniforms.uSkyViewLut.value = this.cpu.texture;
    }
  }
}
