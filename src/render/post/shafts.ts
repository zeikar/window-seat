import {
  type BufferGeometry,
  type DepthTexture,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  type PerspectiveCamera,
  ShaderMaterial,
  type Texture,
  Vector2,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { SHAFTS, SHAFTS_PARAM } from '../../config';
import { FULL_SCREEN_VERTEX } from './FinalPass';

// Sun shafts (#58; PLAN §6, "Post chain" and "The sun: three-quarter backlight, just off frame"),
// on High and up: light scattering as a post-process. A mask of the sky by the sun (the sky is
// never written to depth, so it is where depth is at the far plane; poles, wires, trees and
// ridges occlude it, while the carriage, in front of the air the light scatters in, is left out),
// weighted towards the sun's direction, then a radial blur that marches from each pixel towards
// the sun's place on screen, so the gaps between occluders stream light across the view. Both at the preset's share of the frame, into the pass's own
// two targets; the final pass adds the result, scaled by the palette's strength and by how far
// the sun is from the frame (FinalPass, setShafts).
//
// The default sun is about 20° beyond the frame's right edge, so the sun's place is projected
// even off screen and the shafts rake in from the right. They fade out over SHAFTS' margin
// beyond the frame, and over the sun's first degrees above the horizon; past the margin, with
// the sun on or below the horizon, or behind the camera (the carriage wall's side), the pass
// draws nothing at all, and the final pass adds nothing.

/** A preset's shafts (config.ts, QUALITY_PRESETS' `shafts`): resolution (fraction of the frame; 0 for none) and blur taps. */
export interface ShaftSettings {
  readonly resolution: number;
  readonly taps: number;
}

/** Whether a preset has shafts at all. */
export function hasShafts(settings: ShaftSettings): boolean {
  return settings.resolution > 0 && settings.taps > 0;
}

/** False when the URL turns the shafts off (`?shafts=0`, dev and e2e builds), else null. */
export function shaftsParam(search: string): false | null {
  const value = new URLSearchParams(search).get(SHAFTS_PARAM);
  return value === '0' || value === 'off' || value === 'false' ? false : null;
}

/** The shaft targets' size for a frame of `width` × `height` px at a resolution fraction. */
export function shaftSize(width: number, height: number, resolution: number): { width: number; height: number } {
  return { width: Math.max(1, Math.ceil(width * resolution)), height: Math.max(1, Math.ceil(height * resolution)) };
}

const DEG = Math.PI / 180;

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Where the sun falls on screen, and how strongly its shafts draw (see {@link sunOnScreen}). */
export interface SunOnScreen {
  /** The sun's place in the frame's UV (0–1 inside it; beyond, off screen). */
  readonly uv: Vector2;
  /** How many degrees beyond the frame's nearest edge the sun is (0 inside it). */
  outsideDeg: number;
  /** 1 at full strength, 0 for none (the pass draws nothing). */
  weight: number;
}

/**
 * A perspective projection's terms the shafts need (three's column-major `elements`): the x and
 * y scales (0 and 5: 1 / tan of the half field of view, each way) and the view offset's shift
 * (8 and 9: the carriage's camera shifts its view down, Carriage.ts, setViewOffset).
 */
export interface Projection {
  readonly scaleX: number;
  readonly scaleY: number;
  readonly shiftX: number;
  readonly shiftY: number;
}

/** How far (radians) `slope` (a tangent) lies outside the frame's edges `low`..`high` (tangents), 0 inside. */
function beyond(slope: number, low: number, high: number): number {
  if (slope > high) return Math.atan(slope) - Math.atan(high);
  if (slope < low) return Math.atan(low) - Math.atan(slope);
  return 0;
}

/**
 * Project the sun for the shafts, in place into `out`: `view` is the direction towards the sun in
 * view space (unit; the camera looks down −z), `elevationDeg` its elevation above the world's
 * horizon, `projection` the camera's. Off screen the place is still projected (the shafts rake in
 * from it); the weight fades from 1 at SHAFTS.fadeStartDeg beyond the frame to 0 at
 * SHAFTS.marginDeg, and in over the sun's first SHAFTS.horizonFadeDeg above the horizon. Behind
 * the camera it is 0. Allocates nothing.
 */
export function sunOnScreen(view: Readonly<Vector3>, elevationDeg: number, projection: Projection, out: SunOnScreen): SunOnScreen {
  const depth = -view.z;
  if (depth <= 1e-6 || elevationDeg <= 0) {
    out.uv.set(0.5, 0.5);
    out.outsideDeg = 180;
    out.weight = 0;
    return out;
  }
  const { scaleX, scaleY, shiftX, shiftY } = projection;
  // NDC = scale × (slope) − shift, each way; the frame is NDC −1 to 1.
  const slopeX = view.x / depth;
  const slopeY = view.y / depth;
  out.uv.set((scaleX * slopeX - shiftX) * 0.5 + 0.5, (scaleY * slopeY - shiftY) * 0.5 + 0.5);
  const across = beyond(slopeX, (shiftX - 1) / scaleX, (shiftX + 1) / scaleX);
  const up = beyond(slopeY, (shiftY - 1) / scaleY, (shiftY + 1) / scaleY);
  out.outsideDeg = Math.max(across, up) / DEG;
  const rise = SHAFTS.inFrame + (1 - SHAFTS.inFrame) * smoothstep(0, SHAFTS.fadeStartDeg, out.outsideDeg);
  const fade = 1 - smoothstep(SHAFTS.fadeStartDeg, SHAFTS.marginDeg, out.outsideDeg);
  out.weight = rise * fade * smoothstep(0, SHAFTS.horizonFadeDeg, elevationDeg);
  return out;
}

const MASK = /* glsl */ `
#include <packing>
uniform sampler2D tDiffuse;
uniform highp sampler2D tDepth;
uniform float cameraNear;
uniform float cameraFar;
// The mask's own texel size.
uniform vec2 uTexel;
// Towards the sun, in view space.
uniform vec3 uSunView;
uniform float uExposure;
// The projection's scales and its view offset's shift (shafts.ts, Projection).
uniform vec2 uScale;
uniform vec2 uShift;
varying vec2 vUv;

void main() {
  // Four taps over this mask texel, each one of three kinds: sky (depth at the far plane: never
  // written), which lets the light through, in the scene's colour; the world outside, which
  // occludes it; and the carriage (nearer than CARRIAGE_DEPTH), which is in front of the air the
  // light scatters in, so neither: its taps count for nothing, and the alpha is the share of the
  // taps that are outside the carriage.
  vec3 sky = vec3(0.0);
  float outside = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 uv = vUv + (vec2(float(k & 1), float(k >> 1)) - 0.5) * 0.5 * uTexel;
    float depth = texture2D(tDepth, uv).r;
    if (depth >= 1.0) {
      // Clamped by its brightest channel after exposure: the sun's disc no brighter than CLAMP.
      vec3 c = texture2D(tDiffuse, uv).rgb;
      float bright = max(max(c.r, c.g), c.b) * uExposure;
      sky += bright > CLAMP ? c * (CLAMP / bright) : c;
      outside += 1.0;
    } else if (-perspectiveDepthToViewZ(depth, cameraNear, cameraFar) > CARRIAGE_DEPTH) {
      outside += 1.0;
    }
  }
  // The glow round the sun, not the whole sky.
  vec3 ray = normalize(vec3((vUv * 2.0 - 1.0 + uShift) / uScale, -1.0));
  float focus = pow(max(dot(ray, uSunView), 0.0), FOCUS);
  gl_FragColor = vec4(sky * (0.25 * focus), 0.25 * outside);
}
`;

const BLUR = /* glsl */ `
uniform sampler2D tMask;
// The sun's place in UV (off screen too).
uniform vec2 uSunUv;
varying vec2 vUv;

// Interleaved gradient noise (Jimenez): each pixel starts its march a fraction of a step along,
// so the taps' steps never band. Fixed per pixel: a frozen frame keeps it.
float startOffset(const in vec2 pixel) {
  return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
}

void main() {
  // The carriage itself takes no shafts: they are in the air beyond its window.
  float own = texture2D(tMask, vUv).a;
  if (own <= 0.0) {
    gl_FragColor = vec4(vec3(0.0), 1.0);
    return;
  }
  vec2 step = (uSunUv - vUv) * (DENSITY / float(TAPS));
  vec2 uv = vUv + step * startOffset(gl_FragCoord.xy);
  vec3 sum = vec3(0.0);
  float total = 0.0;
  float weight = 1.0;
  for (int i = 0; i < TAPS; i++) {
    // Off the frame there is no mask to read; marching on towards the sun stays off it.
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
    vec4 tap = texture2D(tMask, uv);
    sum += tap.rgb * weight;
    total += tap.a * weight;
    weight *= DECAY;
    uv += step;
  }
  // The mean light along the way to the sun, over the taps outside the carriage (the window's
  // frame and the wall beside it hide the air beyond, they do not darken it), trusted once a few
  // taps have been read.
  float trust = smoothstep(0.0, MIN_TAPS, total);
  gl_FragColor = vec4(sum / max(total, 1e-4) * (trust * own), 1.0);
}
`;

function shaftTarget(name: string): WebGLRenderTarget {
  const target = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    depthBuffer: false,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    generateMipmaps: false,
  });
  target.texture.name = name;
  return target;
}

/**
 * The shafts pass: the sky mask and the radial blur into its own two targets, or nothing at all
 * where the sun is out of reach. It draws nothing into the frame's buffers (no swap);
 * {@link texture} is the result, and {@link weight} how strongly the final pass adds it.
 */
export class ShaftsPass extends Pass {
  private settings: ShaftSettings;
  private readonly camera: PerspectiveCamera;
  private readonly sunDirection: Readonly<Vector3>;
  private readonly maskTarget = shaftTarget('shafts-mask');
  private readonly blurTarget = shaftTarget('shafts');
  private readonly quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly maskMaterial: ShaderMaterial;
  private readonly blurMaterial: ShaderMaterial;
  private readonly maskMesh: Mesh;
  private readonly blurMesh: Mesh;
  private frameWidth = 1;
  private frameHeight = 1;
  private readonly view = new Vector3();
  private readonly projection = { scaleX: 1, scaleY: 1, shiftX: 0, shiftY: 0 };
  private readonly sun: SunOnScreen = { uv: new Vector2(), outsideDeg: 0, weight: 0 };
  private drewLast = false;

  /**
   * `camera` is the one the scene is drawn with (its view and projection are read every frame,
   * so the carriage's sway moves the sun's place), `depth` the HDR target's depth texture,
   * `sunDirection` the direction towards the sun in the world (the look's `uSunDir`, which the
   * physical sky owns and moves), `geometry` the full-screen triangle (owned by the caller).
   */
  constructor(camera: PerspectiveCamera, depth: DepthTexture, sunDirection: Readonly<Vector3>, settings: ShaftSettings, geometry: BufferGeometry) {
    super();
    this.needsSwap = false;
    this.camera = camera;
    this.sunDirection = sunDirection;
    this.settings = settings;
    this.maskMaterial = new ShaderMaterial({
      name: 'shafts-mask',
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: depth },
        uTexel: { value: new Vector2() },
        uSunView: { value: new Vector3() },
        uExposure: { value: 1 },
        uScale: { value: new Vector2() },
        uShift: { value: new Vector2() },
        cameraNear: { value: camera.near },
        cameraFar: { value: camera.far },
      },
      defines: { FOCUS: SHAFTS.focus.toFixed(1), CLAMP: SHAFTS.clamp.toFixed(2), CARRIAGE_DEPTH: SHAFTS.carriageDepthM.toFixed(2) },
      vertexShader: FULL_SCREEN_VERTEX,
      fragmentShader: MASK,
      depthTest: false,
      depthWrite: false,
    });
    this.blurMaterial = new ShaderMaterial({
      name: 'shafts-blur',
      uniforms: { tMask: { value: this.maskTarget.texture }, uSunUv: { value: new Vector2() } },
      defines: {
        TAPS: String(settings.taps),
        DENSITY: SHAFTS.density.toFixed(4),
        DECAY: SHAFTS.decay.toFixed(4),
        MIN_TAPS: SHAFTS.minTaps.toFixed(1),
      },
      vertexShader: FULL_SCREEN_VERTEX,
      fragmentShader: BLUR,
      depthTest: false,
      depthWrite: false,
    });
    for (const material of [this.maskMaterial, this.blurMaterial]) material.toneMapped = false;
    this.maskMesh = fullScreenMesh(geometry, this.maskMaterial);
    this.blurMesh = fullScreenMesh(geometry, this.blurMaterial);
  }

  /** The blurred shafts, at the pass's resolution. */
  get texture(): Texture {
    return this.blurTarget.texture;
  }

  /** The two targets the pass draws into: the mask and the blur. */
  get targets(): readonly WebGLRenderTarget[] {
    return [this.maskTarget, this.blurTarget];
  }

  /** The settings in force. */
  get shaftSettings(): ShaftSettings {
    return this.settings;
  }

  /**
   * How strongly the final pass adds the shafts this frame (0–1): the sun's weight as the last
   * {@link render} found it, 0 when it drew nothing.
   */
  get weight(): number {
    return this.drewLast ? this.sun.weight : 0;
  }

  /** Whether the last frame drew the shafts (false: the sun was out of reach, nothing drawn). */
  get drawn(): boolean {
    return this.drewLast;
  }

  /** The sun's place and weight as the last frame found them. */
  get sunState(): Readonly<SunOnScreen> {
    return this.sun;
  }

  /**
   * Take a preset's settings: a new resolution resizes the targets in place, new taps rebuild the
   * blur shader (compile it with {@link compile}). Outside the frame.
   */
  configure(settings: ShaftSettings): void {
    if (settings.taps !== this.settings.taps) {
      this.blurMaterial.defines.TAPS = String(settings.taps);
      this.blurMaterial.needsUpdate = true;
    }
    this.settings = settings;
    this.resize();
  }

  /** The full frame's size in px; the targets are `resolution` of it. A no-op at the same size. */
  override setSize(width: number, height: number): void {
    this.frameWidth = width;
    this.frameHeight = height;
    this.resize();
  }

  /**
   * Compile the mask and blur programs for the targets, so no program is made at the first frame
   * (nor at the first frame the sun comes into reach), and allocate both targets.
   */
  compile(renderer: WebGLRenderer): void {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.blurTarget);
    renderer.setRenderTarget(this.maskTarget);
    renderer.compile(this.maskMesh, this.quadCamera);
    renderer.compile(this.blurMesh, this.quadCamera);
    renderer.setRenderTarget(previous);
  }

  override render(renderer: WebGLRenderer, _writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    // The camera's view as the scene pass just drew it (the sway included).
    const camera = this.camera;
    const view = this.view.copy(this.sunDirection).transformDirection(camera.matrixWorldInverse);
    const elements = camera.projectionMatrix.elements;
    const projection = this.projection;
    projection.scaleX = elements[0]!;
    projection.scaleY = elements[5]!;
    projection.shiftX = elements[8]!;
    projection.shiftY = elements[9]!;
    const elevationDeg = Math.asin(Math.min(Math.max(this.sunDirection.y, -1), 1)) / DEG;
    sunOnScreen(view, elevationDeg, projection, this.sun);
    this.drewLast = this.sun.weight > 0;
    if (!this.drewLast) return;

    const mask = this.maskMaterial.uniforms;
    mask.tDiffuse!.value = readBuffer.texture;
    (mask.uTexel!.value as Vector2).set(1 / this.maskTarget.width, 1 / this.maskTarget.height);
    (mask.uSunView!.value as Vector3).copy(view);
    mask.uExposure!.value = renderer.toneMappingExposure;
    (mask.uScale!.value as Vector2).set(projection.scaleX, projection.scaleY);
    (mask.uShift!.value as Vector2).set(projection.shiftX, projection.shiftY);
    mask.cameraNear!.value = camera.near;
    mask.cameraFar!.value = camera.far;
    (this.blurMaterial.uniforms.uSunUv!.value as Vector2).copy(this.sun.uv);
    const autoClear = renderer.autoClear;
    // Each draw covers every pixel of its target: nothing to clear.
    renderer.autoClear = false;
    renderer.setRenderTarget(this.maskTarget);
    renderer.render(this.maskMesh, this.quadCamera);
    renderer.setRenderTarget(this.blurTarget);
    renderer.render(this.blurMesh, this.quadCamera);
    renderer.autoClear = autoClear;
  }

  override dispose(): void {
    this.maskTarget.dispose();
    this.blurTarget.dispose();
    this.maskMaterial.dispose();
    this.blurMaterial.dispose();
  }

  private resize(): void {
    const { width, height } = shaftSize(this.frameWidth, this.frameHeight, this.settings.resolution);
    for (const target of [this.maskTarget, this.blurTarget]) {
      if (target.width !== width || target.height !== height) target.setSize(width, height);
    }
  }
}

function fullScreenMesh(geometry: BufferGeometry, material: ShaderMaterial): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.name = material.name;
  mesh.frustumCulled = false;
  return mesh;
}
