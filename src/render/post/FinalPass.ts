import {
  AgXToneMapping,
  BufferGeometry,
  Color,
  type DepthTexture,
  Float32BufferAttribute,
  LinearToneMapping,
  Mesh,
  NeutralToneMapping,
  OrthographicCamera,
  ShaderMaterial,
  type Texture,
  type ToneMapping,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { AO_FADE_M, AO_MAX_DISTANCE_M } from '../../config';

// The one final pass: the linear HDR image to the screen. Ambient occlusion first, where the
// preset has it (#57): the image multiplied towards the palette's AO tint by the occlusion,
// nearer than AO_MAX_DISTANCE_M only, so the sky and the far band are drawn exactly as without
// it. Then exposure and tone mapping (the renderer's `toneMappingExposure` and `toneMapping`),
// sRGB output, then the baked dither in output space, so smooth gradients do not band in 8
// bits. Later children add the grading LUT and lens effects here (PLAN §6, "Post chain").

const VERTEX = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  // One triangle over the whole view, in clip space.
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
#include <tonemapping_pars_fragment>
uniform sampler2D tDiffuse;
uniform sampler2D uDither;
varying vec2 vUv;
#ifdef USE_AO
  #include <packing>
  uniform sampler2D tAo;
  uniform highp sampler2D tDepth;
  uniform vec3 uAoTint;
  uniform float uAoStrength;
  uniform float cameraNear;
  uniform float cameraFar;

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
  vec3 color = texture2D(tDiffuse, vUv).rgb;
  #ifdef USE_AO
    // View distance from the depth the scene drew: the sky (never written, at the far plane)
    // and everything beyond AO_MAX_DISTANCE skip it, and keep their exact bytes.
    float viewDistance = viewDistanceAt(ivec2(vUv * vec2(textureSize(tDepth, 0))));
    if (viewDistance < AO_MAX_DISTANCE) {
      float occlusion = (1.0 - upsampledAo(viewDistance)) * uAoStrength;
      occlusion *= 1.0 - smoothstep(AO_MAX_DISTANCE - AO_FADE, AO_MAX_DISTANCE, viewDistance);
      // Towards the tint, not black: corners and creases take the shadows' blue-violet.
      color *= mix(vec3(1.0), uAoTint, occlusion);
    }
  #endif
  #if defined(LINEAR_TONE_MAPPING)
    color = LinearToneMapping(color);
  #elif defined(NEUTRAL_TONE_MAPPING)
    color = NeutralToneMapping(color);
  #elif defined(AGX_TONE_MAPPING)
    color = AgXToneMapping(color);
  #endif
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
  // Dither in output space: half an 8-bit step either way.
  float n = texture2D(uDither, gl_FragCoord.xy / DITHER_SIZE).r;
  gl_FragColor.rgb += (n - 0.5) / 255.0;
}
`;

/** The define that picks an operator in the shader (none for an unknown one). */
function toneMappingDefine(toneMapping: ToneMapping): string | null {
  if (toneMapping === LinearToneMapping) return 'LINEAR_TONE_MAPPING';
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
  /** The palette's AO tint (sRGB hex) and strength. */
  readonly tint: number;
  readonly strength: number;
}

export class FinalPass extends Pass {
  readonly material: ShaderMaterial;
  /** The full-screen triangle and its camera, drawn to the screen (or the write buffer). */
  readonly mesh: Mesh;
  readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private toneMapping: ToneMapping | null = null;
  private ao: AoComposite | null = null;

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
        cameraNear: { value: 0.1 },
        cameraFar: { value: 1 },
      },
      defines: {
        DITHER_SIZE: size.toFixed(1),
        AO_MAX_DISTANCE: AO_MAX_DISTANCE_M.toFixed(1),
        AO_FADE: AO_FADE_M.toFixed(1),
      },
      vertexShader: VERTEX,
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
    for (const name of ['LINEAR_TONE_MAPPING', 'NEUTRAL_TONE_MAPPING', 'AGX_TONE_MAPPING']) delete this.material.defines[name];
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
    if (ao) {
      (uniforms.uAoTint?.value as Color).set(ao.tint);
      if (uniforms.uAoStrength) uniforms.uAoStrength.value = ao.strength;
    }
    if (was === (ao !== null)) return;
    if (ao) this.material.defines.USE_AO = '';
    else delete this.material.defines.USE_AO;
    this.material.needsUpdate = true;
  }

  /** Whether the pass composites AO. */
  get aoOn(): boolean {
    return this.ao !== null;
  }

  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    this.sync(renderer);
    const uniforms = this.material.uniforms;
    if (uniforms.tDiffuse) uniforms.tDiffuse.value = readBuffer.texture;
    if (uniforms.toneMappingExposure) uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
    if (this.ao) {
      if (uniforms.cameraNear) uniforms.cameraNear.value = this.ao.camera.near;
      if (uniforms.cameraFar) uniforms.cameraFar.value = this.ao.camera.far;
    }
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
