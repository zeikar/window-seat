import {
  AgXToneMapping,
  BufferGeometry,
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

// The one final pass: the linear HDR image to the screen. Exposure and tone mapping (the
// renderer's `toneMappingExposure` and `toneMapping`), sRGB output, then the baked dither in
// output space, so smooth gradients do not band in 8 bits. Later children add the grading LUT
// and lens effects here (PLAN §6, "Post chain").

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

void main() {
  vec3 color = texture2D(tDiffuse, vUv).rgb;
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
function fullScreenTriangle(): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
  geometry.setAttribute('uv', new Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2));
  return geometry;
}

export class FinalPass extends Pass {
  readonly material: ShaderMaterial;
  /** The full-screen triangle and its camera, drawn to the screen (or the write buffer). */
  readonly mesh: Mesh;
  readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private toneMapping: ToneMapping | null = null;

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
      },
      defines: { DITHER_SIZE: size.toFixed(1) },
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

  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    this.sync(renderer);
    const uniforms = this.material.uniforms;
    if (uniforms.tDiffuse) uniforms.tDiffuse.value = readBuffer.texture;
    if (uniforms.toneMappingExposure) uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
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
