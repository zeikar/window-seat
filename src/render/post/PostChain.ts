import {
  DepthTexture,
  HalfFloatType,
  type Camera,
  type Scene,
  type Texture,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { FinalPass } from './FinalPass';

// The linear HDR pipeline (PLAN §6, "Post chain"): the scene is drawn into a half-float target
// with MSAA and a depth texture (the later passes read depth), then one final pass takes it to
// the screen. Every pass between them (GTAO, shafts, bloom) slots in before the final pass.
// Targets are made here and resized in place by setSize: never per frame.

/** How a frame reaches the screen. */
export const RENDER_PATHS = ['hdr', 'direct'] as const;
/**
 * `hdr`: the scene into the linear half-float target, then the final pass to the canvas.
 * `direct`: straight to the canvas with its own MSAA and no post; each material tone maps
 * and encodes sRGB itself.
 */
export type RenderPath = (typeof RENDER_PATHS)[number];

/** The dev and e2e URL parameter that forces a path (`?pipeline=direct`), to measure both. */
export const RENDER_PATH_PARAM = 'pipeline';

/** The path `?pipeline=` names, or null when absent or not one of {@link RENDER_PATHS}. */
export function renderPathParam(search: string): RenderPath | null {
  const value = new URLSearchParams(search).get(RENDER_PATH_PARAM);
  return (RENDER_PATHS as readonly string[]).includes(value ?? '') ? (value as RenderPath) : null;
}

/** The scene, drawn into the composer's read buffer (the HDR target). */
class ScenePass extends Pass {
  private readonly scene: Scene;
  private readonly camera: Camera;

  constructor(scene: Scene, camera: Camera) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.needsSwap = false;
  }

  override render(renderer: WebGLRenderer, _writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    renderer.setRenderTarget(readBuffer);
    renderer.render(this.scene, this.camera);
  }
}

export interface PostChainOptions {
  /** MSAA samples of the HDR target (0 for none; the renderer caps it at the device's). */
  readonly samples: number;
  /** The baked screen-space dither the final pass adds. */
  readonly dither: Texture;
}

export class PostChain {
  readonly composer: EffectComposer;
  readonly finalPass: FinalPass;
  private readonly scenePass: ScenePass;
  private readonly renderer: WebGLRenderer;
  private readonly scene: Scene;
  private readonly camera: Camera;

  /** Sizes are CSS pixels; the targets are `pixelRatio` times that. */
  constructor(
    renderer: WebGLRenderer,
    scene: Scene,
    camera: Camera,
    width: number,
    height: number,
    pixelRatio: number,
    options: PostChainOptions,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    const w = Math.max(1, Math.floor(width * pixelRatio));
    const h = Math.max(1, Math.floor(height * pixelRatio));
    const target = new WebGLRenderTarget(w, h, {
      type: HalfFloatType,
      samples: options.samples,
      depthTexture: new DepthTexture(w, h),
    });
    target.texture.name = 'hdr-scene';
    this.composer = new EffectComposer(renderer, target);
    this.scenePass = new ScenePass(scene, camera);
    this.finalPass = new FinalPass(options.dither);
    this.composer.addPass(this.scenePass);
    this.composer.addPass(this.finalPass);
    this.setSize(width, height, pixelRatio);
  }

  /**
   * The HDR target the scene is drawn into. Bind it while compiling the scene's materials, so
   * they compile for the target (linear output, no tone mapping) and not for the canvas.
   */
  get sceneTarget(): WebGLRenderTarget {
    return this.composer.readBuffer;
  }

  /** MSAA samples of the HDR target. */
  get samples(): number {
    return this.sceneTarget.samples;
  }

  /**
   * Compile the scene's materials for the HDR target (linear output, no tone mapping) and the
   * final pass for the screen, with the renderer's operator, so no program is made at the
   * first frame.
   */
  compile(): void {
    const renderer = this.renderer;
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.sceneTarget);
    renderer.compile(this.scene, this.camera);
    renderer.setRenderTarget(null);
    this.finalPass.sync(renderer);
    renderer.compile(this.finalPass.mesh, this.finalPass.camera);
    renderer.setRenderTarget(previous);
  }

  /** Resize every target in place (CSS pixels × pixel ratio); a no-op at the same size. */
  setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
  }

  /** Draw one frame: the scene into the HDR target, then the final pass to the screen. */
  render(): void {
    this.composer.render(0);
  }

  dispose(): void {
    this.composer.dispose();
    this.scenePass.dispose();
    this.finalPass.dispose();
  }
}
