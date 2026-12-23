import {
  DepthTexture,
  HalfFloatType,
  type Camera,
  type Color,
  type PerspectiveCamera,
  type Scene,
  type Texture,
  type Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { BloomPass, type BloomSettings, hasBloom } from './bloom';
import { FinalPass, fullScreenTriangle, type LensSettings, NO_LENS } from './FinalPass';
import { type AoSettings, GtaoPass, hasAo } from './gtao';
import { hasShafts, type ShaftSettings, ShaftsPass } from './shafts';

// The linear HDR pipeline (PLAN §6, "Post chain"): the scene is drawn into a half-float target
// with MSAA and a depth texture (the later passes read depth), then one final pass takes it to
// the screen. Every pass between them (GTAO, shafts, bloom) slots in before the final pass.
// GTAO (#57, post/gtao.ts) reads that depth into its own two targets, and the final pass
// composites it. The sun shafts (#58, post/shafts.ts) read the depth and the scene into their
// two, and bloom (#58, post/bloom.ts) the scene into its chain of levels; the final pass adds
// both, and applies the grade's LUT (#59, post/lut.ts) and the lens (vignette, grain, chromatic
// aberration). The depth edges (#56,
// post/edges.ts) are the final pass's too: they read the scene's depth, and what to ink from its
// alpha. Targets are made here (or
// at a preset change: setAo, setShafts, setBloom) and resized in place by setSize: never per
// frame.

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
  /** Ambient occlusion: the preset's settings (none where its resolution is 0), or null for none. */
  readonly ao?: AoSettings | null;
  /** The palette's AO tint (sRGB hex) and strength; required for AO to draw. */
  readonly aoLook?: AoLook;
  /** Bloom: the preset's levels (none at 0), or null for none. */
  readonly bloom?: BloomSettings | null;
  /** The palette's bloom strength; required for bloom to draw. */
  readonly bloomStrength?: number;
  /** Sun shafts: the preset's settings (none where its resolution is 0), or null for none. */
  readonly shafts?: ShaftSettings | null;
  /**
   * The palette's shaft strength and the direction towards the sun in the world (the look's
   * `uSunDir`, read every frame); both required for shafts to draw.
   */
  readonly shaftLook?: ShaftLook;
  /** Whether the depth edges are inked (render/post/edges.ts), if a tint is given; default false. */
  readonly edges?: boolean;
  /** The shadow tint that colours their ink, by reference (the look's `uShadowTint`). */
  readonly edgeShadowTint?: Color;
  /** The lens effects in force; none by default. */
  readonly lens?: LensSettings;
  /** The grade's LUT (post/lut.ts), which the engine bakes and keeps; none by default. */
  readonly grade?: Texture | null;
}

/** The palette's shaft strength (palette.ts, `shaftStrength`) and the sun's direction (the look's `uSunDir`), read every frame. */
export interface ShaftLook {
  readonly strength: number;
  readonly sunDirection: Readonly<Vector3>;
}

/** The palette's AO tint (sRGB hex) and strength (palette.ts, `aoTint` and `aoStrength`), read every frame. */
export interface AoLook {
  readonly tint: number;
  readonly strength: number;
}

export class PostChain {
  readonly composer: EffectComposer;
  readonly finalPass: FinalPass;
  private readonly scenePass: ScenePass;
  private readonly renderer: WebGLRenderer;
  private readonly scene: Scene;
  private readonly camera: PerspectiveCamera;
  /** The AO pass, while the preset has AO; null otherwise. */
  private aoPass: GtaoPass | null = null;
  private readonly aoLook: AoLook | null;
  /** The bloom pass, while the preset has bloom; null otherwise. */
  private bloomPass: BloomPass | null = null;
  private bloomStrength: number | null;
  /** The shafts pass, while the preset has shafts; null otherwise. */
  private shaftsPass: ShaftsPass | null = null;
  private readonly shaftLook: ShaftLook | null;
  private readonly edgeShadowTint: Color | null;
  /** The full-screen triangle the AO pass compiles its programs on (never drawn, never uploaded). */
  private readonly compileGeometry = fullScreenTriangle();

  /** Sizes are CSS pixels; the targets are `pixelRatio` times that. */
  constructor(
    renderer: WebGLRenderer,
    scene: Scene,
    camera: PerspectiveCamera,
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
    this.aoLook = options.aoLook ?? null;
    this.bloomStrength = options.bloomStrength ?? null;
    this.shaftLook = options.shaftLook ?? null;
    this.edgeShadowTint = options.edgeShadowTint ?? null;
    this.setSize(width, height, pixelRatio);
    this.setAo(options.ao ?? null);
    this.setShafts(options.shafts ?? null);
    this.setBloom(options.bloom ?? null);
    this.setEdges(options.edges ?? false);
    this.setLens(options.lens ?? NO_LENS);
    this.setGrade(options.grade ?? null);
  }

  /** The AO pass, while the preset has AO; null otherwise. */
  get ao(): GtaoPass | null {
    return this.aoPass;
  }

  /**
   * Put a preset's AO in force: made (its targets sized and allocated at its first draw), kept
   * and reconfigured in place, or disposed when the preset has none (or `settings` is null).
   * Outside the frame: compile afterwards ({@link compile}), as a preset change does.
   */
  setAo(settings: AoSettings | null): void {
    const on = settings !== null && hasAo(settings) && this.aoLook !== null;
    if (!on) {
      if (!this.aoPass) return;
      this.composer.removePass(this.aoPass);
      this.aoPass.dispose();
      this.aoPass = null;
      this.finalPass.setAo(null);
      return;
    }
    if (this.aoPass) {
      this.aoPass.configure(settings);
      return;
    }
    const depth = this.sceneTarget.depthTexture;
    if (!depth || !this.aoLook) return;
    this.aoPass = new GtaoPass(this.camera, depth, settings, this.compileGeometry);
    // After the scene, before the final pass (insertPass sizes it to the frame).
    this.composer.insertPass(this.aoPass, this.composer.passes.indexOf(this.finalPass));
    this.finalPass.setAo({
      ao: this.aoPass.texture,
      depth,
      camera: this.camera,
      look: this.aoLook,
    });
  }

  /**
   * Ink the depth edges in the final pass, or not. They read the scene target's own depth, so
   * nothing is made or freed; the variant compiles at the next frame.
   */
  setEdges(on: boolean): void {
    const depth = this.sceneTarget.depthTexture;
    this.finalPass.setEdges(on && this.edgeShadowTint && depth ? { depth, camera: this.camera, shadowTint: this.edgeShadowTint } : null);
  }

  /** The bloom pass, while the preset has bloom; null otherwise. */
  get bloom(): BloomPass | null {
    return this.bloomPass;
  }

  /**
   * Put a preset's bloom in force: made (its level targets sized, and allocated at compile), kept
   * and reconfigured in place (levels added or freed), or disposed when the preset has none (or
   * `settings` is null). Outside the frame: compile afterwards ({@link compile}).
   */
  setBloom(settings: BloomSettings | null): void {
    const strength = this.bloomStrength;
    if (settings === null || !hasBloom(settings) || strength === null) {
      if (!this.bloomPass) return;
      this.composer.removePass(this.bloomPass);
      this.bloomPass.dispose();
      this.bloomPass = null;
      this.finalPass.setBloom(null);
      return;
    }
    if (this.bloomPass) this.bloomPass.configure(settings);
    else {
      this.bloomPass = new BloomPass(settings, this.compileGeometry);
      this.composer.insertPass(this.bloomPass, this.composer.passes.indexOf(this.finalPass));
    }
    // Level 1 holds the blur of every level from it down: the palette's strength over those
    // levels, so each preset blooms as brightly.
    this.finalPass.setBloom({ texture: this.bloomPass.texture, strength: strength / this.bloomPass.blurLevels });
  }

  /** Another strength for the bloom (another hour), on a chain made with one. Allocates nothing. */
  setBloomStrength(strength: number): void {
    if (this.bloomStrength === null) return;
    this.bloomStrength = strength;
    if (this.bloomPass) this.finalPass.setBloomStrength(strength / this.bloomPass.blurLevels);
  }

  /** The shafts pass, while the preset has shafts; null otherwise. */
  get shafts(): ShaftsPass | null {
    return this.shaftsPass;
  }

  /**
   * Put a preset's sun shafts in force: made, kept and reconfigured in place, or disposed when
   * the preset has none (or `settings` is null). Outside the frame: compile afterwards.
   */
  setShafts(settings: ShaftSettings | null): void {
    const look = this.shaftLook;
    const depth = this.sceneTarget.depthTexture;
    if (settings === null || !hasShafts(settings) || look === null || !depth) {
      if (!this.shaftsPass) return;
      this.composer.removePass(this.shaftsPass);
      this.shaftsPass.dispose();
      this.shaftsPass = null;
      this.finalPass.setShafts(null);
      return;
    }
    if (this.shaftsPass) {
      this.shaftsPass.configure(settings);
      return;
    }
    const pass = new ShaftsPass(this.camera, depth, look.sunDirection, settings, this.compileGeometry);
    this.shaftsPass = pass;
    // After the AO, before the bloom and the final pass (PLAN §6's order).
    const bloom = this.bloomPass ? this.composer.passes.indexOf(this.bloomPass) : -1;
    this.composer.insertPass(pass, bloom >= 0 ? bloom : this.composer.passes.indexOf(this.finalPass));
    this.finalPass.setShafts({
      texture: pass.texture,
      get weight() {
        return pass.weight;
      },
      get strength() {
        return look.strength;
      },
    });
  }

  /** Put a preset's lens effects in force (the final pass's). Outside the frame: compile afterwards. */
  setLens(lens: LensSettings): void {
    this.finalPass.setLens(lens);
  }

  /** Grade by a LUT, or not (the final pass's). Outside the frame: compile afterwards. */
  setGrade(lut: Texture | null): void {
    this.finalPass.setGrade(lut);
  }

  /**
   * Move the time-driven parts of the post on by the engine's dt (s): the grain. A frozen
   * engine's dt is 0, so its frames stay identical. Allocates nothing.
   */
  advance(dt: number): void {
    this.finalPass.advance(dt);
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
   * final pass for the screen, with the renderer's operator, and upload the passes' own textures
   * and the grade's LUT, so nothing is made at the first frame.
   */
  compile(): void {
    const renderer = this.renderer;
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.sceneTarget);
    renderer.compile(this.scene, this.camera);
    this.aoPass?.compile(renderer, this.camera);
    this.shaftsPass?.compile(renderer);
    this.bloomPass?.compile(renderer);
    renderer.setRenderTarget(null);
    this.finalPass.sync(renderer);
    renderer.compile(this.finalPass.mesh, this.finalPass.camera);
    renderer.initTexture(this.finalPass.material.uniforms.uDither!.value as Texture);
    const lut = this.finalPass.grade;
    if (lut) renderer.initTexture(lut);
    renderer.setRenderTarget(previous);
  }

  /** Resize every target in place (CSS pixels × pixel ratio); a no-op at the same size. */
  setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
  }

  /**
   * Draw one frame: the scene into the HDR target, the AO, the shafts and the bloom (where on),
   * then the final pass to the screen.
   */
  render(): void {
    this.composer.render(0);
  }

  dispose(): void {
    this.setAo(null);
    this.setShafts(null);
    this.setBloom(null);
    // The LUT is the engine's: only its GPU copy goes (uploaded again if a chain draws it again).
    this.finalPass.grade?.dispose();
    this.composer.dispose();
    this.scenePass.dispose();
    this.finalPass.dispose();
    this.compileGeometry.dispose();
  }
}
