import {
  type BufferGeometry,
  type Camera,
  DataTexture,
  type DepthTexture,
  Mesh,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  type Texture,
  UnsignedByteType,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { SimplexNoise } from 'three/addons/math/SimplexNoise.js';
import { AO_MAX_DISTANCE_M, AO_PARAM, GTAO } from '../../config';
import { createRandom } from '../../sim/random';

// Ground-truth ambient occlusion (#57; PLAN §6, "Post chain"), on Medium and up: three's
// GTAOPass over the HDR target's own depth texture (setGBuffer(depth), no normal texture, so
// normals are reconstructed from depth), then its Poisson denoise, into the pass's own two
// targets at the preset's resolution. Nothing is drawn into the frame here: the final pass
// multiplies the denoised AO in, towards the palette's AO tint (FinalPass, setAo).
//
// There is no override-material scene re-render (GTAOPass's own G-buffer pass): it would draw
// billboards, the tunnel hill and the wind-moved vegetation without their own vertex shaders,
// and double the draw calls. The depth the scene already drew is the truth here. three resolves
// a multisampled target's depth into its DepthTexture when the scene pass ends
// (WebGLTextures.updateMultisampleRenderTarget blits it with the colour, as the target's
// `resolveDepthBuffer` is on by default), so the depth texture this pass reads is the resolved
// one on every preset's MSAA.

/** A preset's AO (config.ts, QUALITY_PRESETS' `gtao`): resolution as a fraction of the frame, and three's `samples`. */
export interface AoSettings {
  readonly resolution: number;
  readonly directions: number;
}

/** Whether a preset has AO at all. */
export function hasAo(settings: AoSettings): boolean {
  return settings.resolution > 0 && settings.directions > 0;
}

/** False when the URL turns AO off (`?ao=0`, dev and e2e builds), else null. */
export function aoParam(search: string): false | null {
  const value = new URLSearchParams(search).get(AO_PARAM);
  return value === '0' || value === 'off' || value === 'false' ? false : null;
}

/** The AO target's size for a frame of `width` × `height` px at a resolution fraction. */
export function aoSize(width: number, height: number, resolution: number): { width: number; height: number } {
  return { width: Math.max(1, Math.ceil(width * resolution)), height: Math.max(1, Math.ceil(height * resolution)) };
}

/**
 * three's GTAO and denoise fragment shaders, adapted:
 * - Every depth read is snapped to a depth texel centre. three's shaders read the
 *   (nearest-filtered) depth at a UV, then rebuild the view-space point at that same UV; but the
 *   texel read has its centre up to half a texel away, so on a surface the view sees at a slant
 *   the rebuilt point sits off the surface, by the depth's slope over that half texel. The
 *   horizon search keeps the highest horizon it finds, so that error never averages out: flat
 *   ground and walls seen obliquely grey over, worst at half resolution, where every AO pixel
 *   centre falls on a depth texel corner. Snapped, every point (the pixel's, its samples' and
 *   the normal reconstruction's) is one the scene drew.
 * - A horizon sample that snaps back onto the pixel's own texel (a far surface, where the
 *   radius is under a texel) is skipped: its direction would be normalize(0), NaN. It is known by
 *   its texel, never by a distance of exactly 0: Metal's fast math rounds the same point two ways where it
 *   is worked out twice, and the direction between the two is any at all. On a Mac that mottled the far
 *   houses on Ultra, whose first steps are the shortest (#71).
 * - The denoise weighs a neighbour by its distance from the pixel's plane and its luma, not by
 *   its own normal too: rebuilding that from depth (nine depth reads per neighbour) was a large
 *   share of its cost on SwiftShader, for edges the plane distance already keeps.
 * - A pixel at or beyond AO_MAX_DISTANCE (the sky among them) is written unoccluded at once:
 *   the final pass never composites AO there, so neither shader spends anything on it.
 */
export function adaptGtaoShader(fragmentShader: string, kind: 'gtao' | 'denoise'): string {
  const declaration = /uniform (?:highp )?sampler2D tDepth;/g;
  // Each anchor of three's shader, how many times it must appear, and what it becomes. Any
  // anchor found another number of times (a three.js update) throws: never a silent miss.
  const edits: readonly (readonly [anchor: string | RegExp, count: number, replacement: string | ((line: string) => string)])[] = [
    [
      declaration,
      1,
      (line) => `${line}
vec2 snapToDepthTexel(const in vec2 uv) {
  vec2 size = vec2(textureSize(tDepth, 0));
  return (floor(uv * size) + 0.5) / size;
}
ivec2 depthTexel(const in vec2 uv) { return ivec2(uv * vec2(textureSize(tDepth, 0))); }`,
    ],
    ['void main() {', 1, 'void main() {\n  vec2 aoUv = snapToDepthTexel(vUv);'],
    // Beyond AO_MAX_DISTANCE the final pass never composites it: unoccluded, at once. The sky
    // (at the far plane) leaves here too, as it did by its discard.
    [
      'float depth = getDepth(vUv.xy);',
      1,
      'float depth = getDepth(vUv.xy);\n  if (-getViewPosition(vUv, depth).z >= AO_MAX_DISTANCE) { gl_FragColor = vec4(1.0); return; }',
    ],
    ...(kind === 'gtao'
      ? ([
          // The horizon samples.
          ['vec2 sampleUv = sampleClipPos.xy / sampleClipPos.w * 0.5 + 0.5;', 1, 'vec2 sampleUv = snapToDepthTexel(sampleClipPos.xy / sampleClipPos.w * 0.5 + 0.5);'],
          ['if (abs(viewDelta.z) < thickness) {', 2, 'if (abs(viewDelta.z) < thickness && depthTexel(sampleSceneUvDepth.xy) != depthTexel(aoUv)) {'],
        ] as const)
      : ([
          // The neighbours, and their normal.
          ['vec2 sampleUv = vUv + offset;', 1, 'vec2 sampleUv = snapToDepthTexel(vUv + offset);'],
          ['vec3 sampleNormal = getViewNormal(sampleUv);', 1, 'vec3 sampleNormal = viewNormal;'],
        ] as const)),
  ];
  let adapted = fragmentShader;
  for (const [anchor, count, replacement] of edits) {
    const pattern = typeof anchor === 'string' ? new RegExp(anchor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') : anchor;
    const found = adapted.match(pattern)?.length ?? 0;
    if (found !== count) {
      throw new Error(`gtao: three.js's ${kind} shader changed (${String(anchor)} found ${found} times, not ${count}); review adaptGtaoShader`);
    }
    adapted = adapted.replace(pattern, typeof replacement === 'string' ? () => replacement : replacement);
  }
  // The pixel itself, everywhere main reads it: the snapped UV.
  const [head, body] = adapted.split('vec2 aoUv = snapToDepthTexel(vUv);') as [string, string];
  return `${head}vec2 aoUv = snapToDepthTexel(vUv);${body.replace(/\bvUv\b/g, 'aoUv')}`;
}

/** The seed of the denoise's rotation noise, so every load draws the same AO. */
const DENOISE_NOISE_SEED = 57;
const DENOISE_NOISE_SIZE = 64;

/**
 * The denoise's per-pixel rotation noise: three's (simplex, 64 × 64, four channels), but from a
 * seeded generator rather than Math.random, so the AO is the same on every load. It is fixed,
 * so a frozen frame draws the same AO every frame.
 */
function denoiseNoise(): DataTexture {
  const simplex = new SimplexNoise({ random: createRandom(DENOISE_NOISE_SEED).next });
  const size = DENOISE_NOISE_SIZE;
  const data = new Uint8Array(size * size * 4);
  const byte = (v: number): number => (v * 0.5 + 0.5) * 255;
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) {
      const o = (i * size + j) * 4;
      data[o] = byte(simplex.noise(i, j));
      data[o + 1] = byte(simplex.noise(i + size, j));
      data[o + 2] = byte(simplex.noise(i, j + size));
      data[o + 3] = byte(simplex.noise(i + size, j + size));
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  texture.name = 'gtao-denoise-noise';
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/**
 * The AO pass: GTAO then its denoise, each into its own target at the preset's resolution.
 * It draws nothing into the frame's buffers (no swap); {@link texture} is the result the final
 * pass reads. Its targets are made here and resized in place by setSize, never per frame.
 */
export class GtaoPass extends Pass {
  readonly gtao: GTAOPass;
  private settings: AoSettings;
  /** The full frame's size in px (the pass's share of it is `resolution`). */
  private frameWidth = 1;
  private frameHeight = 1;
  /** One mesh per material, to compile its program for the AO targets (never drawn). */
  private readonly compileMeshes: readonly Mesh[];

  /**
   * `depth` is the HDR target's depth texture; `geometry` the full-screen triangle the compile
   * meshes share (owned by the caller).
   */
  constructor(camera: Camera, depth: DepthTexture, settings: AoSettings, geometry: BufferGeometry) {
    super();
    this.needsSwap = false;
    this.settings = settings;
    // The scene is GTAOPass's only for its G-buffer re-render, which setGBuffer turns off: an
    // empty one, so nothing could ever draw the real scene twice.
    this.gtao = new GTAOPass(new Scene(), camera, 1, 1, { depthTexture: depth });
    this.gtao.output = GTAOPass.OUTPUT.Off;
    this.gtao.gtaoRenderTarget.texture.name = 'gtao';
    this.gtao.pdRenderTarget.texture.name = 'gtao-denoised';
    this.gtao.gtaoNoiseTexture.name = 'gtao-noise';
    // A deterministic noise for the denoise (three's own is from Math.random).
    this.gtao.pdNoiseTexture.dispose();
    this.gtao.pdNoiseTexture = denoiseNoise();
    this.gtao.pdMaterial.uniforms.tNoise!.value = this.gtao.pdNoiseTexture;
    this.gtao.updateGtaoMaterial({
      radius: GTAO.radiusM,
      thickness: GTAO.thicknessM,
      distanceExponent: GTAO.distanceExponent,
      distanceFallOff: GTAO.distanceFallOff,
      scale: GTAO.scale,
      samples: settings.directions,
    });
    this.gtao.updatePdMaterial(GTAO.denoise);
    this.gtao.gtaoMaterial.fragmentShader = adaptGtaoShader(this.gtao.gtaoMaterial.fragmentShader, 'gtao');
    this.gtao.pdMaterial.fragmentShader = adaptGtaoShader(this.gtao.pdMaterial.fragmentShader, 'denoise');
    for (const material of [this.gtao.gtaoMaterial, this.gtao.pdMaterial]) {
      material.defines.AO_MAX_DISTANCE = AO_MAX_DISTANCE_M.toFixed(1);
    }
    this.gtao.gtaoMaterial.name = 'gtao';
    this.gtao.pdMaterial.name = 'gtao-denoise';
    this.compileMeshes = [this.gtao.gtaoMaterial, this.gtao.pdMaterial].map((material) => {
      const mesh = new Mesh(geometry, material);
      mesh.name = material.name;
      mesh.frustumCulled = false;
      return mesh;
    });
  }

  /** The denoised AO (1 unoccluded, 0 fully occluded, in red), at the pass's resolution. */
  get texture(): Texture {
    return this.gtao.gtaoMap;
  }

  /** The two targets the pass draws into: the raw AO and the denoised. */
  get targets(): readonly WebGLRenderTarget[] {
    return [this.gtao.gtaoRenderTarget, this.gtao.pdRenderTarget];
  }

  /** The settings in force. */
  get aoSettings(): AoSettings {
    return this.settings;
  }

  /**
   * Take a preset's settings: a new resolution resizes the targets in place, new samples
   * rebuild the GTAO shader (compile it with {@link compile}). Outside the frame.
   */
  configure(settings: AoSettings): void {
    if (settings.resolution !== this.settings.resolution || settings.directions !== this.settings.directions) {
      this.settings = settings;
      this.gtao.updateGtaoMaterial({ samples: settings.directions });
      this.resize();
    }
  }

  /** The full frame's size in px; the targets are `resolution` of it. A no-op at the same size. */
  override setSize(width: number, height: number): void {
    this.frameWidth = width;
    this.frameHeight = height;
    this.resize();
  }

  private resize(): void {
    const { width, height } = aoSize(this.frameWidth, this.frameHeight, this.settings.resolution);
    if (width === this.gtao.width && height === this.gtao.height) return;
    this.gtao.setSize(width, height);
  }

  /**
   * Compile the GTAO and denoise programs for the AO targets, so no program is made at the
   * first frame, allocate both targets (three allocates a target when it is first bound) and upload
   * their noises.
   */
  compile(renderer: WebGLRenderer, camera: Camera): void {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.gtao.pdRenderTarget);
    renderer.setRenderTarget(this.gtao.gtaoRenderTarget);
    for (const mesh of this.compileMeshes) renderer.compile(mesh, camera);
    renderer.initTexture(this.gtao.gtaoNoiseTexture);
    renderer.initTexture(this.gtao.pdNoiseTexture);
    renderer.setRenderTarget(previous);
  }

  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    this.gtao.render(renderer, writeBuffer, readBuffer, 0, false);
  }

  override dispose(): void {
    this.gtao.dispose();
    // GTAOPass.dispose leaves these two materials: the GTAO one is drawn every frame, so its
    // program would outlive the pass.
    this.gtao.gtaoMaterial.dispose();
    this.gtao.blendMaterial.dispose();
  }
}
