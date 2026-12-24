import {
  BufferGeometry,
  Camera,
  ClampToEdgeWrapping,
  Float32BufferAttribute,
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
  AERIAL_SKY_SAMPLES,
  ATMOSPHERE_SKY_VIEW_LUT,
  ATMOSPHERE_VIEW_ALTITUDE_KM,
  SKY_GRADE_SHOULDER,
  SKY_STOPS_DEG,
  SUN_DISC_RADIANCE,
  SUN_DISC_RADIUS_DEG,
} from '../../config';
import type { Palette } from '../../palette';
import { LOOK_UNIFORMS_GLSL, type Look } from '../toon';
import { airOf, linearRgb, luminance, skyViewInputs, skyViewRadiance, transmittance, type Air, type Rgb, type SkyViewInputs } from './skyRadiance';
import type { DrawnOnce } from '../drawnOnce';

// The sky's table (PLAN §6, "Sky and atmosphere"; #52, #134): the painted sky over elevation and
// azimuth from the sun, drawn by one full-screen pass. It is drawn when the renderer is attached
// and again only when the palette or the sun's elevation changes (a turn in azimuth needs none, as
// the table is kept relative to the sun's azimuth). Never per frame.
//
// The shoulder keeps the sky within 0–1, so the table is stored in 8 bits per channel, square-root
// encoded (precision where the sky is dark): the dome reads it on every sky pixel, and on
// SwiftShader an 8-bit fetch costs far less than a half-float one.
//
// The dome and `skyColor` (worldMaterials.ts) read only this table, through the look's uniforms:
// every material made from the look shares the same uniform object, so a redraw reaches them all.
// The haze and Low's sky light work the same sky out on the CPU (skyRadiance.ts, its mirror).

/** The atmosphere's uniforms in the look (see {@link atmosphereUniforms}). */
export interface AtmosphereUniforms {
  /**
   * The sky's radiance, relative to the sun's azimuth (skyRadiance.ts, skyViewUnitCoords),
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
 * The sky-view table's lookup, shared by the dome and `skyColor`: the sky's radiance in a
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

vec3 skyView(vec3 d) {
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

const SKY_VIEW_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform vec3 uSkyAway[${SKY_STOPS_DEG.length}];
uniform vec3 uSkySunward[${SKY_STOPS_DEG.length}];

// The painted sky (skyRadiance.ts, paintedTarget).
vec3 paintedTarget(float dy, float cosAz, float cosSun) {
  const float at[${SKY_STOPS_DEG.length}] = float[${SKY_STOPS_DEG.length}](${SKY_STOPS_DEG.map((d) => d.toFixed(2)).join(', ')});
  float e = degrees(asin(clamp(dy, 0.0, 1.0)));
  vec3 away = sqrt(uSkyAway[0]);
  vec3 near = sqrt(uSkySunward[0]);
  for (int i = 1; i < ${SKY_STOPS_DEG.length}; i++) {
    float t = clamp((e - at[i - 1]) / (at[i] - at[i - 1]), 0.0, 1.0);
    away = mix(away, sqrt(uSkyAway[i]), t);
    near = mix(near, sqrt(uSkySunward[i]), t);
  }
  float sunward = cosAz * 0.5 + 0.5;
  vec3 c = mix(away, near, sunward * sunward * sunward);
  float s = max(cosSun, 0.0);
  return c * c + uSunGlow * (uSkyGlow * (0.55 * pow(s, 14.0) + 0.6 * pow(s, 90.0)));
}

// The display's shoulder, rolling the brightest channel off towards 1.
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
  vec3 color = shoulderSky(paintedTarget(y, cosAz, dot(d, s)));
  if (dy < 0.0) {
    // Below the horizon it fades into the painted ground haze.
    vec3 g = mix(sqrt(color), sqrt(uGroundHaze), smoothstep(0.0, 0.25, -dy));
    color = g * g;
  }
  // Square-root encoded into the 8-bit table (the shoulder keeps the sky within 1).
  gl_FragColor = vec4(sqrt(color), 1.0);
}
`;

/** The sky-view table on the GPU, and the pass that draws it. */
class SkyViewTable {
  readonly target: WebGLRenderTarget;
  private readonly pass: ShaderMaterial;
  // The pass's full-screen triangle (the vertex shader ignores the camera). Its own, not
  // FullScreenQuad's: that geometry is shared by every post pass, and the post chain's disposal
  // on a switch to Low would free it from under the table.
  private readonly quad: Mesh;
  private readonly camera = new Camera();

  constructor(look: Look) {
    const { width, height } = ATMOSPHERE_SKY_VIEW_LUT;
    this.target = new WebGLRenderTarget(width, height, {
      type: UnsignedByteType,
      format: RGBAFormat,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      wrapS: ClampToEdgeWrapping,
      wrapT: ClampToEdgeWrapping,
      generateMipmaps: false,
      depthBuffer: false,
    });
    this.target.texture.name = 'atmosphere-sky-view';
    this.pass = new ShaderMaterial({
      name: 'atmosphere-sky-view',
      uniforms: { ...look.uniforms },
      vertexShader: PASS_VERTEX,
      fragmentShader: SKY_VIEW_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    });
    this.quad = new Mesh(fullScreenTriangle(), this.pass);
    this.quad.frustumCulled = false;
  }

  draw(renderer: WebGLRenderer): void {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.render(this.quad, this.camera);
    renderer.setRenderTarget(previous);
  }

  dispose(): void {
    this.target.dispose();
    this.pass.dispose();
    this.quad.geometry.dispose();
  }
}

/** A triangle covering clip space, as the passes draw it. */
function fullScreenTriangle(): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
  return geometry;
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
 * The light aerial perspective scatters in, as `a + b · max(cos, 0)²` of the azimuth from the sun:
 * thin, the hour's own haze (palette.ts, hazeAway and hazeSunward), chosen like every colour of
 * the land; thick, the sky's at the horizon, which the plain runs out into, fitted from the CPU's
 * mirror of the sky view (skyRadiance.ts, skyViewRadiance) by least squares over AERIAL_SKY_SAMPLES
 * azimuths. Low over the land the sky is that smooth, and a surface so needs no texture read (on
 * Low, the read alone cost more than the whole budget). Made once; a fit allocates nothing.
 */
export class AerialSkyFit {
  private readonly sample: Rgb = [0, 0, 0];

  /** Fit the inputs' sky into `out` (AERIAL_SKY_TERMS vectors), in place. */
  fit(inputs: SkyViewInputs, out: readonly Vector3[]): void {
    this.fitHorizon(inputs, out[0]!, out[1]!);
    const { hazeAway, hazeSunward } = inputs.painted;
    out[2]!.fromArray(hazeAway);
    out[3]!.fromArray(hazeSunward).sub(out[2]!).sub(out[1]!);
    out[2]!.sub(out[0]!);
  }

  /** Allocates nothing: a passing day's sun asks for it every frame. */
  private fitHorizon(inputs: SkyViewInputs, a: Vector3, b: Vector3): void {
    let ss = 0;
    let s2 = 0;
    a.setScalar(0);
    b.setScalar(0);
    const sky = this.sample;
    for (let i = 0; i < AERIAL_FIT_COS.length; i++) {
      const cos = AERIAL_FIT_COS[i]!;
      const s = Math.max(cos, 0) ** 2;
      skyViewRadiance(inputs, 0, cos, sky);
      const x = sky[0]!;
      const y = sky[1]!;
      const z = sky[2]!;
      ss += s;
      s2 += s * s;
      a.set(a.x + x, a.y + y, a.z + z);
      b.set(b.x + x * s, b.y + y * s, b.z + z * s);
    }
    // The normal equations of [1, s]: a holds Σ sky and b Σ s · sky until solved.
    const n = AERIAL_FIT_COS.length;
    const det = n * s2 - ss * ss;
    b.set((n * b.x - ss * a.x) / det, (n * b.y - ss * a.y) / det, (n * b.z - ss * a.z) / det);
    a.set((a.x - b.x * ss) / n, (a.y - b.y * ss) / n, (a.z - b.z * ss) / n);
  }
}

/**
 * The sky and the sun: the sky's table, the haze's light and the sun disc's radiance, all in the
 * look's shared uniforms. Make it right after the look (before any material), then {@link attach}
 * the renderer before the first frame.
 *
 * It is the sun's one owner. Whatever moves the sun (the debug hooks now, a day cycle later)
 * calls {@link setSun} or {@link setPalette}, which write the look's `uSunDir`, the sky view and
 * the disc together. Whatever follows the sun (the shadowed sun of #55, its shadow camera)
 * subscribes with {@link onSunChange} instead of writing `uSunDir` itself, so that one move
 * updates the light, the sky and the shadows alike.
 */
export class Atmosphere implements DrawnOnce {
  readonly uniforms: AtmosphereUniforms;
  private readonly look: Look;
  private renderer: WebGLRenderer | null = null;
  private table: SkyViewTable | null = null;
  private palette: Palette;
  /** The sky view's inputs and the air: rewritten in place by a palette change. */
  private readonly inputs: SkyViewInputs;
  private readonly air: Air;
  private azimuthDeg: number;
  private elevationDeg: number;
  private readonly aerial = new AerialSkyFit();
  private readonly sunTransmittance: Rgb = [0, 0, 0];
  private readonly discColour: Rgb = [0, 0, 0];
  private passCount = 0;
  private paletteCount = 0;
  private readonly sun: { azimuthDeg: number; elevationDeg: number; readonly direction: Vector3 };
  private readonly sunListeners: SunListener[] = [];

  constructor(look: Look) {
    this.look = look;
    this.uniforms = atmosphereUniforms(look);
    this.palette = look.palette;
    this.inputs = skyViewInputs(look.palette, 0);
    this.air = airOf(look.palette);
    this.azimuthDeg = look.palette.sunAzimuthDeg;
    this.elevationDeg = look.palette.sunElevationDeg;
    this.sun = { azimuthDeg: this.azimuthDeg, elevationDeg: this.elevationDeg, direction: look.uniforms.uSunDir.value };
    this.writeSun();
  }

  /** Full-screen passes drawn since construction (1 at attach, then only on a change). */
  get passes(): number {
    return this.passCount;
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

  /** The sky-view table's target, null until {@link attach} (for the tests that read it back). */
  get skyView(): WebGLRenderTarget | null {
    return this.table?.target ?? null;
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

  /** Draw the table with this renderer. Call once, before the first frame. */
  attach(renderer: WebGLRenderer): void {
    this.renderer = renderer;
    this.table ??= new SkyViewTable(this.look);
    this.redraw();
  }

  /**
   * Put a palette in force: its sky, its air and its sun. Call after applyPalette(look, palette),
   * which writes the painted colours. Redraws the table (1 pass) and tells the sun's listeners.
   * Allocates nothing: what it holds is rewritten in place, so a day cycle can call it every frame.
   */
  setPalette(palette: Palette): void {
    this.palette = palette;
    this.paletteCount++;
    skyViewInputs(palette, Math.sin(palette.sunElevationDeg * DEG), this.inputs);
    airOf(palette, this.air);
    this.azimuthDeg = palette.sunAzimuthDeg;
    this.elevationDeg = palette.sunElevationDeg;
    this.writeSun();
    this.redraw();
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
    if (elevationChanged) this.redraw();
    this.tellSun();
  }

  /** Free the table and stop the sun's listeners. */
  dispose(): void {
    this.table?.dispose();
    this.table = null;
    this.uniforms.uSkyViewLut.value = null;
    this.sunListeners.length = 0;
  }

  private tellSun(): void {
    this.sun.azimuthDeg = this.azimuthDeg;
    this.sun.elevationDeg = this.elevationDeg;
    for (let i = 0; i < this.sunListeners.length; i++) this.sunListeners[i]!(this.sun);
  }

  /** The look's sun direction (as toon.ts's sunDirection), the haze's light and the disc's radiance, in place. */
  private writeSun(): void {
    const el = this.elevationDeg * DEG;
    const az = this.azimuthDeg * DEG;
    const sunY = Math.sin(el);
    this.look.uniforms.uSunDir.value.set(Math.sin(az) * Math.cos(el), sunY, -Math.cos(az) * Math.cos(el));
    this.uniforms.uSunFlat.value.set(Math.sin(az), -Math.cos(az));
    this.inputs.sunY = sunY;
    this.aerial.fit(this.inputs, this.uniforms.uAerialSky.value);
    // The disc: the palette's colour at the luminance of the sunlight that reaches the eye.
    const T = transmittance(this.air, ATMOSPHERE_VIEW_ALTITUDE_KM, sunY, this.sunTransmittance);
    const k = this.palette.sunIntensity * SUN_DISC_RADIANCE * luminance(T);
    linearRgb(this.palette.sunDisc, this.discColour);
    this.uniforms.uSunDiscRadiance.value.set(this.discColour[0] * k, this.discColour[1] * k, this.discColour[2] * k);
  }

  /** The table again, on a new graphics context. */
  restore(): void {
    this.redraw();
  }

  private redraw(): void {
    if (!this.renderer || !this.table) return;
    this.table.draw(this.renderer);
    this.passCount++;
    this.uniforms.uSkyViewLut.value = this.table.target.texture;
  }
}
