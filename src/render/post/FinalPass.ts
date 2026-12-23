import {
  AgXToneMapping,
  BufferGeometry,
  Color,
  CustomToneMapping,
  type DepthTexture,
  Float32BufferAttribute,
  LinearToneMapping,
  Mesh,
  NeutralToneMapping,
  OrthographicCamera,
  type PerspectiveCamera,
  ShaderMaterial,
  type Texture,
  type ToneMapping,
  Vector3,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { AO_FADE_M, AO_MAX_DISTANCE_M, LENS, OUTLINE_DARKEN } from '../../config';
import { EDGES_GLSL, inkLens } from './edges';
import { SOFT_TONE_MAPPING_GLSL } from './toneMapping';

// The one final pass: the linear HDR image to the screen. On Ultra the image is read with a very
// small chromatic aberration towards the corners (#58). Ambient occlusion next, where the preset
// has it (#57): the image multiplied towards the palette's AO tint by the occlusion, nearer than
// AO_MAX_DISTANCE_M only, so the sky and the far band are drawn exactly as without it. The depth
// edges' ink lines darken that (#56, Medium and up; post/edges.ts). Then the sun shafts and the
// bloom are added (#58; post/shafts.ts, post/bloom.ts), each in the linear image, over the lines.
// Then exposure and tone mapping (the renderer's `toneMappingExposure` and `toneMapping`), the
// vignette, sRGB output, the palette's grade from its LUT (#59: post/lut.ts), the film grain (#58:
// seeded, and moved on only by the engine's dt, so a frozen frame keeps it), and the baked dither
// in output space, last, so neither smooth gradients nor the LUT band in 8 bits.

/** The vertex shader of every full-screen pass: one triangle over the whole view, its UVs 0–1. */
export const FULL_SCREEN_VERTEX = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  // One triangle over the whole view, in clip space.
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
#include <tonemapping_pars_fragment>
${SOFT_TONE_MAPPING_GLSL}
uniform sampler2D tDiffuse;
uniform sampler2D uDither;
varying vec2 vUv;
#ifdef USE_BLOOM
  uniform sampler2D tBloom;
  uniform float uBloomStrength;
#endif
#ifdef USE_SHAFTS
  uniform sampler2D tShafts;
  uniform float uShaftStrength;
#endif
#ifdef GRADE_LUT
  uniform sampler3D tGrade;
#endif
#ifdef GRAIN
  uniform float uGrainFrame;

  // A 3D integer hash (Jarzynski and Olano's PCG3D): the same bits on every GPU.
  uvec3 pcg3d(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    return v;
  }
#endif
#if defined(USE_AO) || defined(USE_EDGES)
  uniform highp sampler2D tDepth;
  uniform float cameraNear;
  uniform float cameraFar;
#endif
${EDGES_GLSL}
#ifdef USE_AO
  #include <packing>
  uniform sampler2D tAo;
  uniform vec3 uAoTint;
  uniform float uAoStrength;

  float viewDistanceAt(const in ivec2 texel) {
    return -perspectiveDepthToViewZ(texelFetch(tDepth, texel, 0).r, cameraNear, cameraFar);
  }

  // A tap of the AO more than this share of the pixel's distance nearer or farther (another
  // surface: the window frame against the view beyond it) barely counts.
  const float AO_UPSAMPLE_TOLERANCE = 0.1;

  // The AO at this pixel, from the AO target (half the frame's resolution on Medium and High):
  // its four nearest texels, as a bilinear filter weighs them, but each also by how near the
  // depth it was drawn at (the depth texel gtao.ts snapped it to) is to this pixel's. So a
  // surface takes only its own AO, never a nearer or farther one's: no halo of the frame's
  // creases on the view, nor of the view on the frame. Where no tap is on this pixel's surface
  // (a feature thinner than an AO texel), the nearest in depth.
  float upsampledAo(const in float viewDistance) {
    ivec2 aoSize = textureSize(tAo, 0);
    vec2 depthSize = vec2(textureSize(tDepth, 0));
    vec2 position = vUv * vec2(aoSize) - 0.5;
    ivec2 base = ivec2(floor(position));
    vec2 f = position - vec2(base);
    float ao = 0.0;
    float total = 0.0;
    float nearestAo = 1.0;
    float nearestGap = 1e30;
    for (int k = 0; k < 4; k++) {
      ivec2 offset = ivec2(k & 1, k >> 1);
      ivec2 texel = clamp(base + offset, ivec2(0), aoSize - 1);
      float tapAo = texelFetch(tAo, texel, 0).r;
      vec2 tapUv = (vec2(texel) + 0.5) / vec2(aoSize);
      float gap = abs(viewDistanceAt(ivec2(floor(tapUv * depthSize))) - viewDistance);
      vec2 bilinear = mix(1.0 - f, f, vec2(offset));
      float weight = bilinear.x * bilinear.y * max(1.0 - gap / (AO_UPSAMPLE_TOLERANCE * viewDistance), 0.0);
      ao += weight * tapAo;
      total += weight;
      if (gap < nearestGap) {
        nearestGap = gap;
        nearestAo = tapAo;
      }
    }
    return total > 1e-4 ? ao / total : nearestAo;
  }
#endif

void main() {
  vec4 scene = texture2D(tDiffuse, vUv);
  vec3 color = scene.rgb;
  #ifdef CHROMATIC_ABERRATION
    // Red a little outward and blue a little inward, growing with the square of the distance from
    // the centre to ABERRATION_PX at the corners; nothing at the centre.
    vec2 size = vec2(textureSize(tDiffuse, 0));
    vec2 fromCentre = vUv - 0.5;
    vec2 halfSize = 0.5 * size;
    vec2 shift = fromCentre * (ABERRATION_PX * length(fromCentre * size) / dot(halfSize, halfSize));
    color.r = texture2D(tDiffuse, vUv + shift).r;
    color.b = texture2D(tDiffuse, vUv - shift).b;
  #endif
  #ifdef USE_AO
    // View distance from the depth the scene drew: the sky (never written, at the far plane)
    // and everything beyond AO_MAX_DISTANCE skip it, and keep their exact bytes.
    float viewDistance = viewDistanceAt(ivec2(vUv * vec2(textureSize(tDepth, 0))));
    if (viewDistance < AO_MAX_DISTANCE) {
      float occlusion = (1.0 - upsampledAo(viewDistance)) * uAoStrength;
      occlusion *= 1.0 - smoothstep(AO_MAX_DISTANCE - AO_FADE, AO_MAX_DISTANCE, viewDistance);
      // Towards the tint, not black: corners and creases take the shadows’ cool blue.
      color *= mix(vec3(1.0), uAoTint, occlusion);
    }
  #endif
  #ifdef USE_EDGES
    // Ink darkens the colour it lies on, as the hulls do (surface.ts): never black. Under the shafts and
    // the bloom, whose light lies over the lines.
    if (scene.a < 0.999) color *= mix(vec3(1.0), INK_DARKEN * (0.5 + 0.5 * uInkShadowTint), inkLine(1.0 - scene.a));
  #endif
  #ifdef USE_SHAFTS
    if (uShaftStrength > 0.0) color += texture2D(tShafts, vUv).rgb * uShaftStrength;
  #endif
  #ifdef USE_BLOOM
    color += texture2D(tBloom, vUv).rgb * uBloomStrength;
  #endif
  #if defined(LINEAR_TONE_MAPPING)
    color = LinearToneMapping(color);
  #elif defined(SOFT_TONE_MAPPING)
    color = softToneMapping(color);
  #elif defined(NEUTRAL_TONE_MAPPING)
    color = NeutralToneMapping(color);
  #elif defined(AGX_TONE_MAPPING)
    color = AgXToneMapping(color);
  #endif
  #ifdef VIGNETTE
    // The corners darken by VIGNETTE_STRENGTH, from VIGNETTE_START of the way out (a share of the
    // half-diagonal), round whatever the frame's aspect.
    vec2 frame = vec2(textureSize(tDiffuse, 0));
    float outward = length((vUv - 0.5) * frame) / length(0.5 * frame);
    color *= 1.0 - VIGNETTE_STRENGTH * smoothstep(VIGNETTE_START, 1.0, outward);
  #endif
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
  #ifdef GRADE_LUT
    // From the first texel's centre to the last's.
    vec3 lutSize = vec3(textureSize(tGrade, 0));
    gl_FragColor.rgb = texture(tGrade, (clamp(gl_FragColor.rgb, 0.0, 1.0) * (lutSize - 1.0) + 0.5) / lutSize).rgb;
  #endif
  #ifdef GRAIN
    // Film grain in output space, one value for all three channels, strongest at mid-grey; its
    // pattern is the pixel's and the frame number's (FinalPass.advance).
    float grain = float(pcg3d(uvec3(uvec2(gl_FragCoord.xy), uint(uGrainFrame))).x) * (1.0 / 4294967296.0);
    float luma = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722)); // palette-guard: not a colour
    gl_FragColor.rgb += (grain - 0.5) * GRAIN_AMOUNT * (0.25 + 3.0 * luma * (1.0 - luma));
  #endif
  // Dither in output space: half an 8-bit step either way.
  float n = texture2D(uDither, gl_FragCoord.xy / DITHER_SIZE).r;
  gl_FragColor.rgb += (n - 0.5) / 255.0;
}
`;

/** The define that picks an operator in the shader (none for an unknown one). */
function toneMappingDefine(toneMapping: ToneMapping): string | null {
  if (toneMapping === LinearToneMapping) return 'LINEAR_TONE_MAPPING';
  if (toneMapping === CustomToneMapping) return 'SOFT_TONE_MAPPING';
  if (toneMapping === NeutralToneMapping) return 'NEUTRAL_TONE_MAPPING';
  if (toneMapping === AgXToneMapping) return 'AGX_TONE_MAPPING';
  return null;
}

/** One triangle covering clip space, its UVs 0–1 over the view. */
export function fullScreenTriangle(): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
  geometry.setAttribute('uv', new Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2));
  return geometry;
}

/** What the final pass composites AO from (see {@link FinalPass.setAo}). */
export interface AoComposite {
  /** The denoised AO (red: 1 unoccluded). */
  readonly ao: Texture;
  /** The HDR target's depth texture. */
  readonly depth: DepthTexture;
  /** The camera the depth was drawn with (its near and far planes). */
  readonly camera: { readonly near: number; readonly far: number };
  /** The palette's AO tint (sRGB hex) and strength, read every frame. */
  readonly look: { readonly tint: number; readonly strength: number };
}

/** What the final pass inks the depth edges from (see {@link FinalPass.setEdges}). */
export interface EdgeComposite {
  /** The scene target's depth, resolved. */
  readonly depth: DepthTexture;
  /** The scene's camera: its near and far planes and its lens. */
  readonly camera: PerspectiveCamera;
  /** The shadow tint that colours the ink, by reference (the look's `uShadowTint`). */
  readonly shadowTint: Color;
}

/** What the final pass adds the sun shafts from (see {@link FinalPass.setShafts}). */
export interface ShaftComposite {
  /** The blurred shafts. */
  readonly texture: Texture;
  /** This frame's weight (0–1; 0 when the shafts drew nothing), read every frame. */
  readonly weight: number;
  /** The palette's shaft strength, read every frame. */
  readonly strength: number;
}

/** The lens effects in force (a preset's `grade`, config.ts, but its LUT: see {@link FinalPass.setGrade}). */
export interface LensSettings {
  readonly vignette: boolean;
  readonly grain: boolean;
  readonly chromaticAberration: boolean;
}

/** No lens effect. */
export const NO_LENS: LensSettings = { vignette: false, grain: false, chromaticAberration: false };

/** The define of each lens effect (see {@link LensSettings}). */
const LENS_DEFINES = { vignette: 'VIGNETTE', grain: 'GRAIN', chromaticAberration: 'CHROMATIC_ABERRATION' } as const;

/** The grain's frames run on, the same pattern every load, then wrap (a 32-bit integer in the shader). */
const GRAIN_FRAMES = 1 << 20;

export class FinalPass extends Pass {
  readonly material: ShaderMaterial;
  /** The full-screen triangle and its camera, drawn to the screen (or the write buffer). */
  readonly mesh: Mesh;
  readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private toneMapping: ToneMapping | null = null;
  private ao: AoComposite | null = null;
  private edges: EdgeComposite | null = null;
  private shafts: ShaftComposite | null = null;
  private lensSettings: LensSettings = NO_LENS;
  /** Time (s) the grain has run, by the engine's dt only (see {@link advance}). */
  private grainTime = 0;

  /** `dither` is the baked screen-space dither (a square, repeating, nearest-filtered tile). */
  constructor(dither: Texture) {
    super();
    // It writes to the screen (or the write buffer), so the composer keeps its read buffer:
    // no swap, and the second target is never drawn to (or allocated).
    this.needsSwap = false;
    const size = (dither.image as { width?: number } | null)?.width ?? 64;
    this.material = new ShaderMaterial({
      name: 'final-pass',
      uniforms: {
        tDiffuse: { value: null },
        uDither: { value: dither },
        // The renderer's exposure, copied in every frame (as three's OutputPass does).
        toneMappingExposure: { value: 1 },
        // Ambient occlusion, with USE_AO (setAo).
        tAo: { value: null },
        tDepth: { value: null },
        uAoTint: { value: new Color() },
        uAoStrength: { value: 0 },
        uInkShadowTint: { value: new Color() },
        uInkLens: { value: new Vector3() },
        cameraNear: { value: 0.1 },
        cameraFar: { value: 1 },
        // Bloom, with USE_BLOOM (setBloom); the shafts, with USE_SHAFTS (setShafts).
        tBloom: { value: null },
        uBloomStrength: { value: 0 },
        tShafts: { value: null },
        uShaftStrength: { value: 0 },
        // The grade's LUT, with GRADE_LUT (setGrade).
        tGrade: { value: null },
        // The grain's frame, with GRAIN (advance).
        uGrainFrame: { value: 0 },
      },
      defines: {
        DITHER_SIZE: size.toFixed(1),
        AO_MAX_DISTANCE: AO_MAX_DISTANCE_M.toFixed(1),
        AO_FADE: AO_FADE_M.toFixed(1),
        INK_DARKEN: OUTLINE_DARKEN.toFixed(4),
        VIGNETTE_STRENGTH: LENS.vignette.strength.toFixed(4),
        VIGNETTE_START: LENS.vignette.start.toFixed(4),
        GRAIN_AMOUNT: LENS.grain.amount.toFixed(4),
        ABERRATION_PX: LENS.aberration.px.toFixed(4),
      },
      vertexShader: FULL_SCREEN_VERTEX,
      fragmentShader: FRAGMENT,
      depthTest: false,
      depthWrite: false,
    });
    // The pass applies the renderer's operator itself, so three.js must not add its own.
    this.material.toneMapped = false;
    this.mesh = new Mesh(fullScreenTriangle(), this.material);
    this.mesh.frustumCulled = false;
  }

  /**
   * Pick up the renderer's operator: only a change of operator rebuilds the shader (outside
   * the frame, as a preset or flag change); the exposure is a uniform.
   */
  sync(renderer: WebGLRenderer): void {
    if (this.toneMapping === renderer.toneMapping) return;
    this.toneMapping = renderer.toneMapping;
    for (const name of ['LINEAR_TONE_MAPPING', 'SOFT_TONE_MAPPING', 'NEUTRAL_TONE_MAPPING', 'AGX_TONE_MAPPING']) delete this.material.defines[name];
    const define = toneMappingDefine(renderer.toneMapping);
    if (define) this.material.defines[define] = '';
    this.material.needsUpdate = true;
  }

  /**
   * Composite ambient occlusion (the USE_AO variant), or stop (null). Only turning it on or off
   * rebuilds the shader, outside the frame (a preset change); the camera's planes are read
   * every frame.
   */
  setAo(ao: AoComposite | null): void {
    const was = this.ao !== null;
    this.ao = ao;
    const uniforms = this.material.uniforms;
    if (uniforms.tAo) uniforms.tAo.value = ao?.ao ?? null;
    if (uniforms.tDepth) uniforms.tDepth.value = ao?.depth ?? null;
    if (ao) this.followAo(ao);
    if (was === (ao !== null)) return;
    if (ao) this.material.defines.USE_AO = '';
    else delete this.material.defines.USE_AO;
    this.material.needsUpdate = true;
  }

  /**
   * Ink the depth edges found in `edges.depth` (render/post/edges.ts), or none with null (which
   * compiles the edge code out). A no-op for the edges already set.
   */
  setEdges(edges: EdgeComposite | null): void {
    if (edges === null && this.edges === null) return;
    this.edges = edges;
    this.material.uniforms.uInkShadowTint!.value = edges?.shadowTint ?? new Color();
    // The depth is the chain's: let go of it, unless the AO reads it too.
    if (!edges && !this.ao) this.material.uniforms.tDepth!.value = null;
    this.toggle('USE_EDGES', edges !== null);
  }

  /** Whether the pass inks the depth edges. */
  get edgesOn(): boolean {
    return this.edges !== null;
  }

  /** Whether the pass composites AO. */
  get aoOn(): boolean {
    return this.ao !== null;
  }

  /**
   * Add bloom (the USE_BLOOM variant): its texture, at `strength` (the palette's over the
   * chain's levels, so every preset blooms alike), or stop (null). Only turning it on or off
   * rebuilds the shader, outside the frame (a preset change).
   */
  setBloom(bloom: { readonly texture: Texture; readonly strength: number } | null): void {
    const uniforms = this.material.uniforms;
    uniforms.tBloom!.value = bloom?.texture ?? null;
    uniforms.uBloomStrength!.value = bloom?.strength ?? 0;
    this.toggle('USE_BLOOM', bloom !== null);
  }

  /** Another strength for the bloom it adds. */
  setBloomStrength(strength: number): void {
    this.material.uniforms.uBloomStrength!.value = strength;
  }

  /** Whether the pass adds bloom. */
  get bloomOn(): boolean {
    return 'USE_BLOOM' in this.material.defines;
  }

  /**
   * Add the sun shafts (the USE_SHAFTS variant), at their weight each frame times the palette's
   * strength, or stop (null). Only turning them on or off rebuilds the shader, outside the frame;
   * a frame whose shafts drew nothing (weight 0) reads nothing of them.
   */
  setShafts(shafts: ShaftComposite | null): void {
    this.shafts = shafts;
    const uniforms = this.material.uniforms;
    uniforms.tShafts!.value = shafts?.texture ?? null;
    uniforms.uShaftStrength!.value = 0;
    this.toggle('USE_SHAFTS', shafts !== null);
  }

  /** Whether the pass adds the sun shafts. */
  get shaftsOn(): boolean {
    return this.shafts !== null;
  }

  /**
   * Grade the tone-mapped image by a LUT (the GRADE_LUT variant; post/lut.ts), or stop (null).
   * Only turning it on or off rebuilds the shader, outside the frame (a preset change).
   */
  setGrade(lut: Texture | null): void {
    this.material.uniforms.tGrade!.value = lut;
    this.toggle('GRADE_LUT', lut !== null);
  }

  /** The LUT the pass grades by, or null. */
  get grade(): Texture | null {
    return this.material.uniforms.tGrade!.value as Texture | null;
  }

  /** Put a preset's lens effects in force. Each one turned on or off rebuilds the shader, outside the frame. */
  setLens(lens: LensSettings): void {
    this.lensSettings = { vignette: lens.vignette, grain: lens.grain, chromaticAberration: lens.chromaticAberration };
    for (const key of Object.keys(LENS_DEFINES) as (keyof LensSettings)[]) this.toggle(LENS_DEFINES[key], lens[key]);
  }

  /** The lens effects in force. */
  get lens(): LensSettings {
    return this.lensSettings;
  }

  /**
   * Move the grain on by the engine's dt (s): its pattern changes LENS.grain.fps times a second
   * of it, from the same seeded start on every load, so a frozen frame (dt 0) keeps its grain.
   * Allocates nothing.
   */
  advance(dt: number): void {
    if (!(dt > 0)) return;
    this.grainTime = (this.grainTime + dt) % (GRAIN_FRAMES / LENS.grain.fps);
  }

  /** The grain's frame number (see {@link advance}): the seed's, plus the frames run. */
  get grainFrame(): number {
    return (LENS.grain.seed * 7919 + Math.floor(this.grainTime * LENS.grain.fps)) % GRAIN_FRAMES;
  }

  private followAo({ look }: AoComposite): void {
    (this.material.uniforms.uAoTint!.value as Color).set(look.tint);
    this.material.uniforms.uAoStrength!.value = look.strength;
  }

  /** Set or remove a define; a change rebuilds the shader. */
  private toggle(define: string, on: boolean): void {
    if (on === (define in this.material.defines)) return;
    if (on) this.material.defines[define] = '';
    else delete this.material.defines[define];
    this.material.needsUpdate = true;
  }

  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    this.sync(renderer);
    const uniforms = this.material.uniforms;
    if (uniforms.tDiffuse) uniforms.tDiffuse.value = readBuffer.texture;
    if (uniforms.toneMappingExposure) uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
    if (this.ao) {
      this.followAo(this.ao);
      if (uniforms.cameraNear) uniforms.cameraNear.value = this.ao.camera.near;
      if (uniforms.cameraFar) uniforms.cameraFar.value = this.ao.camera.far;
    }
    if (this.edges) {
      uniforms.tDepth!.value = this.edges.depth;
      uniforms.cameraNear!.value = this.edges.camera.near;
      uniforms.cameraFar!.value = this.edges.camera.far;
      (uniforms.uInkLens!.value as Vector3).set(...inkLens(this.edges.camera, readBuffer.width, readBuffer.height));
    }
    if (this.shafts) uniforms.uShaftStrength!.value = this.shafts.weight * this.shafts.strength;
    if (this.lensSettings.grain) uniforms.uGrainFrame!.value = this.grainFrame;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    // The triangle covers every pixel: nothing to clear.
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.mesh, this.camera);
    renderer.autoClear = autoClear;
  }

  override dispose(): void {
    this.material.dispose();
    this.mesh.geometry.dispose();
  }
}
