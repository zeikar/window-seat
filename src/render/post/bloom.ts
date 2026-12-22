import {
  type BufferGeometry,
  CustomBlending,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OneFactor,
  OrthographicCamera,
  ShaderMaterial,
  type Texture,
  Vector2,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { BLOOM, BLOOM_PARAM } from '../../config';
import { FULL_SCREEN_VERTEX } from './FinalPass';

// Bloom (#58; PLAN §6, "Post chain"), on Medium and up: what is brighter than BLOOM's threshold
// in the exposure-scaled HDR image (the sun's disc, its glints) spreads round it. A dual-filter
// chain (Bjørge's downsample and upsample kernels): the scene, thresholded with a soft knee, into
// level 0 at half the frame's resolution (one bilinear tap: the 2 × 2 box under each pixel), then
// down level by level (each half the one before), then back up to level 1, each upsample added
// onto the level above it. Level 1 then holds the blur of the bright parts at every level from it
// down, and the final pass adds it (FinalPass, setBloom), scaled by the palette's strength over
// those levels. Level 0 is only the thresholded source of level 1: its own blur, the tightest,
// would add little round what the threshold passes, at most of the chain's cost (it is the
// largest level), so nothing is upsampled into it.
//
// One half-float target per level, made at a preset switch (or the chain's start) and resized in
// place by setSize, never per frame. The upsamples blend additively into the level the downsample
// left there, so no level needs a second target. Two programs: the downsample (the first,
// thresholding one among them, by a uniform) and the upsample. At least two levels.

/** A preset's bloom (config.ts, QUALITY_PRESETS' `bloom`): its levels, 0 for none. */
export interface BloomSettings {
  readonly levels: number;
}

/** Whether a preset has bloom at all. */
export function hasBloom(settings: BloomSettings): boolean {
  return settings.levels > 0;
}

/** False when the URL turns bloom off (`?bloom=0`, dev and e2e builds), else null. */
export function bloomParam(search: string): false | null {
  const value = new URLSearchParams(search).get(BLOOM_PARAM);
  return value === '0' || value === 'off' || value === 'false' ? false : null;
}

/** A level's size for a frame of `width` × `height` px: level 0 is half of it, each next level half again. */
export function bloomLevelSize(width: number, height: number, level: number): { width: number; height: number } {
  const scale = 2 ** (level + 1);
  return { width: Math.max(1, Math.ceil(width / scale)), height: Math.max(1, Math.ceil(height / scale)) };
}

const DOWNSAMPLE = /* glsl */ `
uniform sampler2D tSource;
// The source's texel size.
uniform vec2 uTexel;
// 1 for the first downsample (from the scene): one tap, thresholded.
uniform float uPrefilter;
uniform float uExposure;
varying vec2 vUv;

void main() {
  // The 2 × 2 source texels under this pixel (one bilinear tap at its centre).
  vec3 centre = texture2D(tSource, vUv).rgb;
  if (uPrefilter > 0.5) {
    // Only what is brighter than the threshold, with a soft knee, by its brightest channel after
    // exposure (so the threshold is in what the screen shows), clamped first.
    float bright = max(max(centre.r, centre.g), centre.b) * uExposure;
    if (bright > CLAMP) {
      centre *= CLAMP / bright;
      bright = CLAMP;
    }
    float soft = clamp(bright - THRESHOLD + KNEE, 0.0, 2.0 * KNEE);
    soft = soft * soft / (4.0 * KNEE);
    gl_FragColor = vec4(centre * (max(soft, bright - THRESHOLD) / max(bright, 1e-4)), 1.0);
    return;
  }
  // Weighted 4, and the four diagonal 2 × 2 blocks round it.
  vec3 sum = centre * 4.0;
  sum += texture2D(tSource, vUv - uTexel).rgb;
  sum += texture2D(tSource, vUv + uTexel).rgb;
  sum += texture2D(tSource, vUv + vec2(uTexel.x, -uTexel.y)).rgb;
  sum += texture2D(tSource, vUv - vec2(uTexel.x, -uTexel.y)).rgb;
  gl_FragColor = vec4(sum * 0.125, 1.0);
}
`;

const UPSAMPLE = /* glsl */ `
uniform sampler2D tSource;
// The source's (the smaller level's) texel size.
uniform vec2 uTexel;
varying vec2 vUv;

void main() {
  vec2 h = uTexel * 0.5;
  // A tent: four taps a source texel out along the axes, four half a texel out on the diagonals
  // (each weighted 2).
  vec3 sum = texture2D(tSource, vUv + vec2(-2.0 * h.x, 0.0)).rgb;
  sum += texture2D(tSource, vUv + vec2(2.0 * h.x, 0.0)).rgb;
  sum += texture2D(tSource, vUv + vec2(0.0, -2.0 * h.y)).rgb;
  sum += texture2D(tSource, vUv + vec2(0.0, 2.0 * h.y)).rgb;
  sum += 2.0 * texture2D(tSource, vUv + vec2(-h.x, h.y)).rgb;
  sum += 2.0 * texture2D(tSource, vUv + vec2(h.x, h.y)).rgb;
  sum += 2.0 * texture2D(tSource, vUv + vec2(h.x, -h.y)).rgb;
  sum += 2.0 * texture2D(tSource, vUv + vec2(-h.x, -h.y)).rgb;
  gl_FragColor = vec4(sum / 12.0, 1.0);
}
`;

function levelTarget(level: number): WebGLRenderTarget {
  const target = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    depthBuffer: false,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    generateMipmaps: false,
  });
  target.texture.name = `bloom-${level}`;
  return target;
}

/**
 * The bloom pass: the dual-filter chain into its own targets. It draws nothing into the frame's
 * buffers (no swap); {@link texture} is the result the final pass adds.
 */
export class BloomPass extends Pass {
  private settings: BloomSettings;
  private readonly levelTargets: WebGLRenderTarget[] = [];
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly downMaterial: ShaderMaterial;
  private readonly upMaterial: ShaderMaterial;
  private readonly downMesh: Mesh;
  private readonly upMesh: Mesh;
  /** The full frame's size in px. */
  private frameWidth = 1;
  private frameHeight = 1;

  /** `geometry` is the full-screen triangle its meshes share (owned by the caller). */
  constructor(settings: BloomSettings, geometry: BufferGeometry) {
    super();
    this.needsSwap = false;
    this.settings = settings;
    this.downMaterial = new ShaderMaterial({
      name: 'bloom-down',
      uniforms: {
        tSource: { value: null },
        uTexel: { value: new Vector2() },
        uPrefilter: { value: 0 },
        uExposure: { value: 1 },
      },
      defines: {
        THRESHOLD: BLOOM.threshold.toFixed(4),
        KNEE: BLOOM.knee.toFixed(4),
        CLAMP: BLOOM.clamp.toFixed(4),
      },
      vertexShader: FULL_SCREEN_VERTEX,
      fragmentShader: DOWNSAMPLE,
      depthTest: false,
      depthWrite: false,
    });
    this.upMaterial = new ShaderMaterial({
      name: 'bloom-up',
      uniforms: { tSource: { value: null }, uTexel: { value: new Vector2() } },
      vertexShader: FULL_SCREEN_VERTEX,
      fragmentShader: UPSAMPLE,
      depthTest: false,
      depthWrite: false,
      // Added onto the level's own downsample.
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneFactor,
    });
    for (const material of [this.downMaterial, this.upMaterial]) material.toneMapped = false;
    this.downMesh = fullScreenMesh(geometry, this.downMaterial);
    this.upMesh = fullScreenMesh(geometry, this.upMaterial);
    this.syncLevels();
  }

  /** Level 1, which ends up holding the blur of every level from it down: what the final pass adds. */
  get texture(): Texture {
    return this.levelTargets[1]!.texture;
  }

  /** The levels the final pass's {@link texture} sums (all but level 0, the thresholded source). */
  get blurLevels(): number {
    return this.levelTargets.length - 1;
  }

  /** The level targets, largest first. */
  get targets(): readonly WebGLRenderTarget[] {
    return this.levelTargets;
  }

  /** The settings in force. */
  get bloomSettings(): BloomSettings {
    return this.settings;
  }

  /**
   * Take a preset's settings: more levels make (and size) the new ones, fewer free the extra.
   * Outside the frame; the kept levels keep their targets.
   */
  configure(settings: BloomSettings): void {
    if (settings.levels === this.settings.levels) return;
    this.settings = settings;
    this.syncLevels();
  }

  /** The full frame's size in px; each level's target is resized in place (a no-op at the same size). */
  override setSize(width: number, height: number): void {
    this.frameWidth = width;
    this.frameHeight = height;
    this.resize();
  }

  /**
   * Compile the two programs for the level targets, so no program is made at the first frame,
   * and allocate every target (three allocates a target when it is first bound).
   */
  compile(renderer: WebGLRenderer): void {
    const previous = renderer.getRenderTarget();
    for (let i = this.levelTargets.length - 1; i >= 0; i--) renderer.setRenderTarget(this.levelTargets[i]!);
    renderer.compile(this.downMesh, this.camera);
    renderer.compile(this.upMesh, this.camera);
    renderer.setRenderTarget(previous);
  }

  override render(renderer: WebGLRenderer, _writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    const targets = this.levelTargets;
    const down = this.downMaterial.uniforms;
    const up = this.upMaterial.uniforms;
    const autoClear = renderer.autoClear;
    // Every pixel of a level is drawn (downsample) or added to (upsample): nothing to clear.
    renderer.autoClear = false;
    down.uExposure!.value = renderer.toneMappingExposure;
    // The scene, thresholded, into level 0; then down the chain.
    let source: WebGLRenderTarget = readBuffer;
    for (let i = 0; i < targets.length; i++) {
      down.tSource!.value = source.texture;
      (down.uTexel!.value as Vector2).set(1 / source.width, 1 / source.height);
      down.uPrefilter!.value = i === 0 ? 1 : 0;
      renderer.setRenderTarget(targets[i]!);
      renderer.render(this.downMesh, this.camera);
      source = targets[i]!;
    }
    // Back up to level 1, each level's upsample added onto the one above it.
    for (let i = targets.length - 2; i >= 1; i--) {
      const smaller = targets[i + 1]!;
      up.tSource!.value = smaller.texture;
      (up.uTexel!.value as Vector2).set(1 / smaller.width, 1 / smaller.height);
      renderer.setRenderTarget(targets[i]!);
      renderer.render(this.upMesh, this.camera);
    }
    renderer.autoClear = autoClear;
  }

  override dispose(): void {
    for (const target of this.levelTargets) target.dispose();
    this.levelTargets.length = 0;
    this.downMaterial.dispose();
    this.upMaterial.dispose();
  }

  /** Make or free targets to the settings' levels (at least two, so {@link texture} always has one). */
  private syncLevels(): void {
    const levels = Math.max(2, this.settings.levels);
    while (this.levelTargets.length > levels) this.levelTargets.pop()!.dispose();
    while (this.levelTargets.length < levels) this.levelTargets.push(levelTarget(this.levelTargets.length));
    this.resize();
  }

  private resize(): void {
    this.levelTargets.forEach((target, level) => {
      const { width, height } = bloomLevelSize(this.frameWidth, this.frameHeight, level);
      if (target.width !== width || target.height !== height) target.setSize(width, height);
    });
  }
}

function fullScreenMesh(geometry: BufferGeometry, material: ShaderMaterial): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.name = material.name;
  mesh.frustumCulled = false;
  return mesh;
}
