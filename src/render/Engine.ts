import { PerspectiveCamera, Scene, WebGLRenderer, type Color, type Object3D, type Texture, type Vector3 } from 'three';
import {
  AUTO_QUALITY_GPU_STARVED_FRAMES,
  CAMERA_FAR_M,
  CAMERA_FOV_DEG,
  CAMERA_NEAR_M,
  DPR_CAP,
  MAX_DRAWN_PIXELS,
  FPS_CAP,
  FRAME_EARLY_TOLERANCE_MS,
  FRAME_RESYNC_MS,
  GPU_TIMER_QUERY_POOL,
  GPU_TIMER_WINDOW,
  MAX_DT_S,
  TONE_MAPPING,
  VIEW_WIDEST,
} from '../config';
import type { Palette } from '../palette';
import { Ride, type RideState } from '../sim/Ride';
import { FrameClock, SKIP } from './frameClock';
import type { Sun } from './light/Sun';
import { FrameTimeFeed, GpuTimer, type FrameTimeSink } from './gpuTimer';
import { createGradeUniforms, type GradeParams, type GradeUniforms, IDENTITY_GRADE, installDirectGrade, shareGradeUniforms, type PaneTint, writeGrade, writeThroughPane } from './post/grade';
import { GradeLut } from './post/lut';
import type { EdgeSun } from './post/FinalPass';
import { type AoLook, PostChain, type RenderPath, type ShaftLook } from './post/PostChain';
import { threeToneMapping, type ToneMappingName } from './post/toneMapping';
import { AUTO_PRESET, PRESETS, type QualityPreset } from './quality';
import type { DrawnOnce } from './drawnOnce';

/**
 * Called once per drawn frame, before the draw, with the capped dt in seconds (0 while the
 * engine is frozen), and once per {@link Engine.advance} step (0 while paused). The ride has
 * already advanced by dt.
 */
export type UpdateFn = (dt: number) => void;

export interface EngineOptions {
  /** Element the canvas is appended to. The canvas fills the viewport. */
  readonly container: HTMLElement;
  readonly update?: UpdateFn;
  /** Measure frame times for the `?gpu` overlay. Auto quality turns measuring on by itself ({@link Engine.measureFrames}). */
  readonly measure?: boolean;
  /** The ride to drive; a new one cruising from distance 0 by default. */
  readonly ride?: Ride;
  /**
   * Carriage sway and bump: 1 for the full motion, 0 to turn it off (reduced motion), or
   * anything between. Default 1.
   */
  readonly sway?: number;
  /**
   * Start frozen (see {@link Engine.freeze}): every frame still draws, but with dt = 0, so the
   * ride and everything driven by dt hold still and every frame is the same.
   */
  readonly frozen?: boolean;
  /**
   * The quality preset to start on (see {@link Engine.setQuality}); default AUTO_PRESET. It
   * sets the render path, the pixel ratio cap and the HDR target's MSAA samples.
   */
  readonly quality?: QualityPreset;
  /**
   * Force a render path on every preset (`?pipeline=`, to measure and compare the paths);
   * by default each preset's own. Without `EXT_color_buffer_float` (no half-float targets)
   * the engine draws `direct` whatever is asked.
   */
  readonly renderPath?: RenderPath;
  /**
   * Called when a preset change moves the frames to the other path, before the programs
   * compile, so a material that depends on the path (the sky's own dither) is compiled for it.
   */
  readonly onRenderPathChange?: (path: RenderPath) => void;
  /**
   * The textures the preset in force draws that are made at a switch rather than at startup
   * (the surfaces' baked maps): uploaded as the programs compile, so nothing is made at the
   * next frame.
   */
  readonly uploads?: () => readonly Texture[];
  /** The hour it starts at: its exposure before tone mapping, its grade, and the post chain's strengths and tints ({@link Engine.setHour}). */
  readonly palette: Palette;
  /** The tone-mapping operator; default TONE_MAPPING. */
  readonly toneMapping?: ToneMappingName;
  /**
   * The colour grade (#59): the palette's by default; `false` leaves the tone-mapped image as it
   * is (`?grade=0`, to compare and measure).
   */
  readonly grade?: false;
  /** The baked screen-space dither the final pass adds; required by the `hdr` path. */
  readonly dither?: Texture;
  /**
   * Ambient occlusion on the presets that have it (#57), in the palette's tint and strength; `false`
   * turns it off on every preset (`?ao=0`, to compare and measure).
   */
  readonly ao?: false;
  /**
   * Bloom on the presets that have it (#58), at the palette's strength by default; `false` turns
   * it off on every preset (`?bloom=0`, to compare and measure).
   */
  readonly bloom?: false;
  /**
   * The depth-edge lines on the presets that have them (#56): the shadow tint that colours the
   * ink (the look's `uShadowTint` by reference, so a palette change reaches it). Without it,
   * none (`?edges=0`, to compare and measure).
   */
  readonly edgeShadowTint?: Color;
  /** The low sun that lights the edges turned to it (render/post/FinalPass.ts); none where left out. */
  readonly edgeSun?: EdgeSun;
  /**
   * Called when a preset change turns the depth-edge lines on or off (and at construction where
   * the first preset has them), before anything is drawn: the large objects' hulls give way to
   * them (render/surface.ts, setDepthEdges).
   */
  readonly onDepthEdgesChange?: (on: boolean) => void;
  /** Called with the viewport's size (CSS px) and pixel ratio at construction and at every resize. */
  readonly onResize?: (width: number, height: number, pixelRatio: number) => void;
  /**
   * The direction towards the sun in the world (the look's `uSunDir`, which the atmosphere owns
   * and moves; read every frame): the sun shafts (#58) march towards its place on screen, on the
   * presets that have them. Without it, no shafts.
   */
  readonly sunDirection?: Readonly<Vector3>;
  /**
   * The sun's shadows (render/light/Sun.ts): added to the scene, put in force with each preset
   * (its cascades' maps allocated and freed at the switch), fitted to the camera at every
   * resize, and locked to the ride's distance every frame. None by default.
   */
  readonly sun?: Sun;
  /**
   * Called when a page that was out of sight is seen again, before anything is drawn: what drew nothing
   * meanwhile ({@link Engine.hidden}) comes up to now.
   */
  readonly onSeen?: () => void;
}

/**
 * Renderer, resize, frame loop, dt, visibility and fps cap. Knows nothing about the DOM UI:
 * it owns its canvas and listens only to window resize, device pixel ratio changes and
 * document visibility.
 */
export class Engine {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly webgl2: boolean;
  /**
   * The ride simulation, advanced every drawn frame (and by {@link advance}); it starts riding
   * with the loop.
   */
  readonly ride: Ride;

  /** Says which callbacks draw, and what it knows of the display (`?measure` reports it). */
  readonly clock = new FrameClock({
    fpsCap: FPS_CAP,
    maxDt: MAX_DT_S,
    earlyToleranceMs: FRAME_EARLY_TOLERANCE_MS,
    resyncMs: FRAME_RESYNC_MS,
  });
  private readonly update: UpdateFn | undefined;
  private rafId = 0;
  private started = false;
  private isPaused = false;
  private swayAmount: number;
  private isFrozen: boolean;
  private isHidden = false;
  /** The canvas shows no picture, as a new size empties it, or one the ride has left behind out of sight: to be drawn before it is next seen. */
  private stale = false;
  private readonly onSeen: (() => void) | undefined;
  private frameCount = 0;
  /** Matches the current device pixel ratio, so it fires `change` when that ratio changes. */
  private dprQuery: MediaQueryList | null = null;
  /** The size of the screen the window is on; a turned phone's stays. */
  private screenPixels = window.screen.width * window.screen.height;
  /** The HDR target and the final pass, on the `hdr` path; null on `direct`. */
  private chain: PostChain | null = null;
  private preset: QualityPreset;
  /** The preset's render scale: the pixel ratio is the device's, capped at this and DPR_CAP. */
  private dprCap = 1;
  /** Whether the `hdr` path can draw here: half-float colour targets and the dither. */
  private readonly hdrSupported: boolean;
  private readonly forcedPath: RenderPath | null;
  private readonly dither: Texture | null;
  /** AO's tint and strength on the `hdr` path; null with AO off. */
  private readonly aoLook: Writable<AoLook> | null;
  /** Bloom's strength on the `hdr` path; null with bloom off. */
  private bloomStrength: number | null;
  /** The shafts' strength and the sun's direction; null without the sun. */
  private readonly shaftLook: Writable<ShaftLook> | null;
  /** Whether the hour's grade is drawn (not `?grade=0`). */
  private readonly graded: boolean;
  /**
   * The grade in force: what the LUT is baked from, and what every material reads on the `direct`
   * path.
   */
  private readonly gradeUniforms: GradeUniforms;
  /** The window ({@link setWindow}), and on the `direct` path the grade of all that is seen through it. */
  private pane: { readonly room: Object3D; readonly glass: PaneTint } | null = null;
  private readonly outsideUniforms: GradeUniforms = createGradeUniforms();
  /** The grade's LUT, baked when a preset first draws through the final pass (Low never does). */
  private lut: GradeLut | null = null;
  private readonly onRenderPathChange: ((path: RenderPath) => void) | undefined;
  private readonly edgeShadowTint: Color | undefined;
  private readonly edgeSun: EdgeSun | undefined;
  private readonly onDepthEdgesChange: ((on: boolean) => void) | undefined;
  private readonly onViewport: ((width: number, height: number, pixelRatio: number) => void) | undefined;
  private depthEdgesOn = false;
  private readonly uploads: (() => readonly Texture[]) | undefined;
  /** Frame-time measurement: made with `measure: true`, or when auto quality first asks for it. */
  private gpuTimer: GpuTimer | null = null;
  /** Hands frame times to auto quality; made with its first sink. */
  private feed: FrameTimeFeed | null = null;
  /** Time frames for the `?gpu` overlay. */
  private readonly measure: boolean;
  private readonly sun: Sun | null;
  /**
   * The cascade counts whose shadow pass a frame has drawn (bit n for n cascades). The pass's
   * depth programs are keyed by the scene's lights (three keys every program by the light and
   * shadow counts), so each count compiles its own once; three keeps them, so a switch to a
   * count already drawn needs no extra frame.
   */
  private shadowPassesDrawn = 0;
  /** The hour's clear colour, which three.js forgets with the graphics context. */
  private clearColour = 0;
  /** What a new graphics context wants drawn again, in order ({@link redrawsWhenRestored}). */
  private drawnOnce: readonly DrawnOnce[] = [];

  constructor(options: EngineOptions) {
    this.update = options.update;
    this.ride = options.ride ?? new Ride();
    this.swayAmount = clampSway(options.sway ?? 1);
    this.isFrozen = options.frozen ?? false;

    // One renderer and canvas for every preset: see createRenderer.
    this.renderer = createRenderer();
    this.hdrSupported = options.dither !== undefined && this.renderer.extensions.has('EXT_color_buffer_float');
    this.dither = options.dither ?? null;
    this.forcedPath = options.renderPath ?? null;
    // What the hour sets here: all of it is written by setHour, below.
    this.aoLook = options.ao === false ? null : { tint: 0, strength: 0 };
    this.bloomStrength = options.bloom === false ? null : 0;
    this.shaftLook = options.sunDirection ? { strength: 0, sunDirection: options.sunDirection } : null;
    this.graded = options.grade !== false;
    installDirectGrade();
    this.gradeUniforms = createGradeUniforms();
    this.setHour(options.palette);
    this.onRenderPathChange = options.onRenderPathChange;
    this.edgeShadowTint = options.edgeShadowTint;
    this.edgeSun = options.edgeSun;
    this.onDepthEdgesChange = options.onDepthEdgesChange;
    this.onViewport = options.onResize;
    this.onSeen = options.onSeen;
    this.uploads = options.uploads;
    this.renderer.toneMapping = threeToneMapping(options.toneMapping ?? TONE_MAPPING);
    // renderer.info counts a whole frame (the scene and every pass): reset by renderFrame.
    this.renderer.info.autoReset = false;
    options.container.appendChild(this.renderer.domElement);
    this.webgl2 = this.renderer.getContext() instanceof WebGL2RenderingContext;

    this.camera = new PerspectiveCamera(CAMERA_FOV_DEG, 1, CAMERA_NEAR_M, CAMERA_FAR_M);
    this.sun = options.sun ?? null;
    if (this.sun) this.scene.add(this.sun.object);
    this.preset = options.quality ?? AUTO_PRESET;
    this.applyQuality();

    this.measure = options.measure ?? false;
    if (this.measure) this.makeTimer();
  }

  /** Frame-time measurement, present when created with `measure: true` or once auto quality measures. */
  get timer(): GpuTimer | null {
    return this.gpuTimer;
  }

  /**
   * Hand frame times to `sink` from now on (auto quality, #49), or stop (null): GPU timer-query
   * samples where the browser has them (and they keep up), else the interval between drawn
   * frames of the loop. The timer's queries run while a sink reads them, even without `?gpu`;
   * they are made at the first call, outside the frame callback. Call it from input, never
   * from the frame callback.
   */
  measureFrames(sink: FrameTimeSink | null): void {
    if (sink && !this.feed) this.feed = new FrameTimeFeed(this.makeTimer(), { starvedFrames: AUTO_QUALITY_GPU_STARVED_FRAMES });
    this.feed?.connect(sink);
  }

  /** The quality preset in force. */
  get quality(): QualityPreset {
    return this.preset;
  }

  /** The path frames take to the screen: the preset's (or the forced one), `direct` where `hdr` is unsupported. */
  get renderPath(): RenderPath {
    return this.chain ? 'hdr' : 'direct';
  }

  /** The HDR target and the final pass, on the `hdr` path; null on `direct`. */
  get post(): PostChain | null {
    return this.chain;
  }

  /** The grade's LUT, once a preset has drawn through the final pass; null before. */
  get gradeLut(): GradeLut | null {
    return this.lut;
  }

  /**
   * Put an hour in force here: the exposure, the clear colour, the occlusion's, the bloom's and the
   * shafts' looks, all at the next draw, and the grade. Low's materials read that at their next draw
   * too; the LUT is baked again some layers a frame ({@link renewGrade}), and until it is whole the old
   * one grades. Allocates nothing. Everything the engine takes from the palette is written here, at the
   * start too, so nothing can be read there and forgotten here. Without `table`, a step of the passing day
   * too small to see, the LUT waits for {@link startGrade}.
   */
  setHour(palette: Palette, table = true): void {
    // Behind the sky dome: the horizon's colour, so a first frame never flashes.
    this.clearColour = palette.skySunward[0];
    this.renderer.setClearColor(this.clearColour);
    this.renderer.toneMappingExposure = palette.exposure;
    if (this.aoLook) {
      this.aoLook.tint = palette.aoTint;
      this.aoLook.strength = palette.aoStrength;
    }
    if (this.bloomStrength !== null) {
      this.bloomStrength = palette.bloomStrength;
      this.chain?.setBloomStrength(palette.bloomStrength);
    }
    if (this.shaftLook) this.shaftLook.strength = palette.shaftStrength;
    this.writeGrades(this.graded ? palette : IDENTITY_GRADE);
    // Without a chain nothing reads the LUT: applyQuality brings it up to the hour when one does.
    if (table) this.startGrade();
  }

  private writeGrades(grade: GradeParams): void {
    writeGrade(this.gradeUniforms, grade);
    if (this.pane) writeThroughPane(this.outsideUniforms, this.gradeUniforms, this.pane.glass);
  }

  /**
   * What stands on this side of the window's glass, and that glass's tint: straight to the canvas the glass
   * is not drawn, and all the rest of the scene carries its tint in its grade. Call before the start.
   */
  setWindow(room: Object3D, glass: PaneTint): void {
    this.pane = { room, glass };
    writeThroughPane(this.outsideUniforms, this.gradeUniforms, glass);
  }

  /** Start baking the LUT for the hour in force, on the presets that draw with it: {@link renewGrade} goes on. */
  startGrade(): void {
    if (this.chain) this.lut?.renew(this.gradeUniforms);
  }

  /** Whether the grade's LUT is still being baked for the hour in force. */
  get gradeBusy(): boolean {
    return this.lut?.busy ?? false;
  }

  /** The next layers of the LUT for the hour in force, if it wants any: once a frame. Allocates nothing. */
  renewGrade(): void {
    this.lut?.step();
  }

  /** Whether the frame loop runs (started, visible and not paused). */
  get looping(): boolean {
    return this.rafId !== 0;
  }

  /** Whether the page is out of sight. Nothing is drawn then, though the ride may go on ({@link rideUnseen}). */
  get hidden(): boolean {
    return this.isHidden;
  }

  /**
   * Change the grade alone (the debug hooks): every material reads the new one at its next draw, and the
   * LUT, if there is one, is baked again in place. Allocates nothing; never from the frame callback.
   */
  setGrade(grade: GradeParams): void {
    this.writeGrades(grade);
    this.lut?.bake(this.gradeUniforms);
    this.redraw();
  }

  /**
   * Put a quality preset in force (PLAN §6): its render path, its pixel ratio cap (the render
   * scale), its HDR target's MSAA samples, its sun shadows, its AO, sun shafts, bloom and lens.
   * Targets the preset no longer uses (the HDR chain, shadow maps, the post passes') are disposed
   * and new ones made, sized and allocated here, and every program the new preset draws with is
   * compiled here, so nothing is made at the next frame: at the first switch to each number of
   * shadow cascades, one frame is drawn here as well, which compiles the shadow pass's depth
   * programs for it (three keeps them, so a later switch to that number needs none). Call it
   * from input, never from the frame callback.
   * A paused view shows the change at once, a hidden one as soon as it is seen.
   */
  setQuality(preset: QualityPreset): void {
    if (preset === this.preset) return;
    const path = this.renderPath;
    this.preset = preset;
    this.applyQuality();
    if (this.renderPath !== path) this.onRenderPathChange?.(this.renderPath);
    this.compile();
    // A stall already: the time to look at the display, where what the old preset asked had put its refresh in doubt.
    if (this.rafId !== 0) this.clock.measure();
    // The new preset's frames are a new run for the frame times (and the timer queries get
    // another chance where they starved).
    this.feed?.restart();
    if (this.started && this.rafId === 0) this.redraw();
    else if (this.sun && this.shadowPassNew(PRESETS[preset].shadows.cascades)) {
      this.renderFrame();
      // For its programs alone: what follows the preset after the engine is not in it.
      this.stale = true;
    }
  }

  /** Whether a shadow pass of this many cascades has yet to be drawn (and compiled). */
  private shadowPassNew(cascades: number): boolean {
    return cascades > 0 && (this.shadowPassesDrawn & (1 << cascades)) === 0;
  }

  /**
   * What is drawn on the GPU once, to be drawn again when the browser gives a lost graphics context
   * back (see drawnOnce.ts), each after all it draws from.
   */
  redrawsWhenRestored(drawn: readonly DrawnOnce[]): void {
    this.drawnOnce = drawn;
  }

  /**
   * The browser has given a lost graphics context back, empty. The page is put as it was at its start:
   * the renderer's own state, what is drawn once, the programs and the textures, all before the next
   * frame, which a stopped loop draws here (or, hidden, when the page is seen).
   */
  restoreContext(): void {
    this.renderer.setClearColor(this.clearColour);
    this.shadowPassesDrawn = 0;
    // A table caught half baked would be sent as it is.
    this.lut?.finish();
    for (const drawn of this.drawnOnce) drawn.restore();
    this.compile();
    this.gpuTimer?.restore();
    // These frames are slow for once: a new run for auto quality.
    this.feed?.restart();
    this.stale = true;
    this.redraw();
  }

  /** Start the frame loop. The clock runs only while visible and not paused; see {@link rideUnseen}. */
  start(): void {
    if (this.started) return;
    this.started = true;
    // Nobody expects a picture yet: the loop looks at the display first.
    this.stale = false;
    window.addEventListener('resize', this.onResize);
    this.watchPixelRatio();
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    // After the renderer's own listener, which makes its state for the new context.
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);
    this.sync();
  }

  /** Stop the ride, the clock and the loop. The last frame stays on screen. */
  pause(): void {
    this.isPaused = true;
    this.ride.pause();
    this.sync();
  }

  /** Restart after {@link pause}, without a jump. */
  resume(): void {
    this.isPaused = false;
    this.ride.resume();
    this.sync();
  }

  get paused(): boolean {
    return this.isPaused;
  }

  /**
   * Freeze time at its source: frames keep drawing, but every dt is 0, so the ride, the sway,
   * the straps, the sky and every other dt consumer hold still (deterministic frames for
   * tests). Unlike {@link pause}, the loop keeps running.
   */
  freeze(): void {
    this.isFrozen = true;
  }

  /** Let time run again after {@link freeze}, without a jump. */
  unfreeze(): void {
    this.isFrozen = false;
  }

  get frozen(): boolean {
    return this.isFrozen;
  }

  /** Sets the ride's target speed (m/s); the speed eases towards it. */
  setSpeed(mps: number): void {
    this.ride.setTargetSpeed(mps);
  }

  /** The ride's target speed (m/s). */
  get targetSpeed(): number {
    return this.ride.targetSpeed;
  }

  /**
   * The ride's state (RUNNING, BRAKING, STOPPED or DEPARTING), read-only: the ride changes it
   * as it runs. A stop is still riding, not a pause: the loop and the Wake Lock carry on.
   */
  get rideState(): RideState {
    return this.ride.state;
  }

  /**
   * Step the simulation by `dt` seconds without drawing: the ride, then the update callback,
   * exactly as a frame does (for {@link rideUnseen} and debug-driven simulation; the frame loop never calls it). It
   * ignores {@link freeze}, so a frozen view can still be stepped deterministically. While
   * paused, time holds: the ride does not move and the update callback gets dt = 0.
   */
  advance(dt: number): void {
    const step = this.isPaused ? 0 : dt;
    this.ride.update(step);
    this.update?.(step);
  }

  /**
   * The ride goes on by `dt` seconds out of sight, undrawn, because it is heard (audio/RideSound.ts). Nothing
   * happens where the loop runs or the ride rests: paused, frozen or not yet started.
   */
  rideUnseen(dt: number): void {
    if (!this.started || this.looping || this.isPaused || this.isFrozen) return;
    this.stale = true;
    this.advance(dt);
  }

  /** Carriage sway amount: 1 full, 0 off (reduced motion). Values clamp to 0–1. */
  setSway(amount: number): void {
    this.swayAmount = clampSway(amount);
  }

  get sway(): number {
    return this.swayAmount;
  }

  /**
   * Show a change made outside the loop (the sway amount, the world) now: while the ride is
   * paused draw one frame without advancing time; a running loop draws it on its next frame
   * anyway, and a hidden page when it is seen again.
   */
  redraw(): void {
    if (!this.started || this.rafId !== 0) return;
    if (this.isHidden) this.stale = true;
    else this.draw(0);
  }

  /**
   * Draw the scene to the screen as it stands, without advancing anything: through the HDR
   * target and the final pass, or straight to the canvas. The frame loop draws with it, and so
   * does anything that reads the screen back (the rider's picture, the e2e debug handle), so a read shows exactly
   * what the screen does. The sun's cascades are locked to the ride's distance first, so the
   * shadows hold still on the world. Allocates nothing.
   */
  renderFrame(): void {
    this.stale = false;
    this.sun?.update(this.ride.distance);
    this.renderer.info.reset();
    if (this.post) this.post.render();
    else this.renderer.render(this.scene, this.camera);
    if (this.sun && this.renderer.shadowMap.enabled) this.shadowPassesDrawn |= 1 << this.sun.shadows.cascades;
  }

  /**
   * Compile every material in the scene for the path's target (on `hdr`, the HDR target:
   * linear output, no tone mapping), and the final pass, and upload the preset's textures
   * (`uploads`), so programs and textures are steady from the first frame on. On `direct` every
   * material grades its own output, so each is given the grade first.
   */
  compile(): void {
    if (this.post) this.post.compile();
    else {
      if (this.pane) {
        shareGradeUniforms(this.scene, this.outsideUniforms);
        shareGradeUniforms(this.pane.room, this.gradeUniforms);
      } else shareGradeUniforms(this.scene, this.gradeUniforms);
      this.renderer.compile(this.scene, this.camera);
    }
    for (const texture of this.uploads?.() ?? []) this.renderer.initTexture(texture);
  }

  /** Frames drawn since construction. */
  get frames(): number {
    return this.frameCount;
  }

  dispose(): void {
    this.stopLoop();
    this.clock.stop();
    window.removeEventListener('resize', this.onResize);
    this.unwatchPixelRatio();
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.started = false;
    this.feed?.connect(null);
    this.gpuTimer?.dispose();
    this.chain?.dispose();
    this.chain = null;
    this.lut?.texture.dispose();
    this.sun?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  /** The frame timer, made once. */
  private makeTimer(): GpuTimer {
    this.gpuTimer ??= new GpuTimer(this.renderer.getContext(), {
      windowSize: GPU_TIMER_WINDOW,
      queryPool: GPU_TIMER_QUERY_POOL,
    });
    return this.gpuTimer;
  }

  /**
   * Set up the preset's path, render scale, samples and post: the HDR chain is kept while its
   * samples hold (and resized in place), else disposed, and made anew where the path needs it;
   * its AO, shafts and bloom passes are made, reconfigured or disposed for the preset
   * (PostChain.setAo, setShafts, setBloom), and its lens and the grade's LUT put in force
   * (setLens, setGrade).
   */
  private applyQuality(): void {
    const settings = PRESETS[this.preset];
    this.sun?.setQuality(settings.shadows, this.renderer);
    const path = this.hdrSupported ? (this.forcedPath ?? settings.renderPath) : 'direct';
    if (this.chain && (path === 'direct' || this.chain.samples !== settings.msaaSamples)) {
      this.chain.dispose();
      this.chain = null;
    }
    this.dprCap = settings.dprCap;
    this.resize();
    if (path === 'hdr' && !this.chain && this.dither) {
      this.chain = new PostChain(this.renderer, this.scene, this.camera, window.innerWidth, window.innerHeight, this.renderer.getPixelRatio(), {
        samples: settings.msaaSamples,
        dither: this.dither,
        aoLook: this.aoLook ?? undefined,
        bloomStrength: this.bloomStrength ?? undefined,
        shaftLook: this.shaftLook ?? undefined,
        edgeShadowTint: this.edgeShadowTint,
        edgeSun: this.edgeSun,
      });
    }
    this.chain?.setAo(this.aoLook ? settings.gtao : null);
    this.chain?.setShafts(this.shaftLook ? settings.shafts : null);
    this.chain?.setBloom(this.bloomStrength !== null ? settings.bloom : null);
    this.chain?.setLens(settings.grade);
    // Low's own path grades in its materials; forced onto this one (`?pipeline=hdr`), it is graded too.
    if (this.chain && (settings.grade.lut || settings.renderPath === 'direct')) {
      if (!this.lut) this.lut = new GradeLut(this.gradeUniforms);
      else {
        // The hour may have moved on while nothing read it.
        this.lut.renew(this.gradeUniforms);
        this.lut.finish();
      }
    }
    this.chain?.setGrade(this.lut?.texture ?? null);
    this.chain?.setEdges(settings.depthEdges);
    const edges = this.chain?.finalPass.edgesOn ?? false;
    if (edges !== this.depthEdgesOn) {
      this.depthEdgesOn = edges;
      this.onDepthEdgesChange?.(edges);
    }
  }

  /**
   * Match the viewport: drawing-buffer size, pixel ratio (the device's, capped by the preset
   * and DPR_CAP, and by MAX_DRAWN_PIXELS in a large window), camera aspect (a window wider
   * than VIEW_WIDEST sees no more to the sides, and less above and below) and the HDR targets
   * (resized in place, so their memory is reallocated only here). It empties the canvas.
   */
  private resize(): void {
    this.stale = true;
    const width = window.innerWidth;
    const height = window.innerHeight;
    const most = Math.max(1, Math.sqrt(MAX_DRAWN_PIXELS / Math.max(1, width * height)));
    const pixelRatio = Math.min(window.devicePixelRatio, this.dprCap, DPR_CAP, most);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.chain?.setSize(width, height, pixelRatio);
    this.onViewport?.(width, height, pixelRatio);
    this.camera.aspect = width / height;
    this.camera.zoom = viewZoom(this.camera.aspect);
    this.camera.updateProjectionMatrix();
    this.sun?.fit(this.camera);
  }

  /**
   * Moving to a monitor with another pixel ratio does not always fire `resize`, so also
   * watch a resolution query for the current ratio, re-armed with each new ratio.
   */
  private watchPixelRatio(): void {
    this.unwatchPixelRatio();
    if (typeof window.matchMedia !== 'function') return;
    this.dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    this.dprQuery.addEventListener('change', this.onPixelRatioChange);
  }

  private unwatchPixelRatio(): void {
    this.dprQuery?.removeEventListener('change', this.onPixelRatioChange);
    this.dprQuery = null;
  }

  private readonly onContextRestored = (): void => this.restoreContext();

  /** Run the loop exactly when started, visible and not paused. */
  private sync(): void {
    this.isHidden = document.visibilityState === 'hidden';
    const shouldRun = this.started && !this.isPaused && !this.isHidden;
    if (shouldRun) {
      this.clock.start();
      if (this.rafId === 0) {
        // A new run of frames: the first interval would span the stop.
        this.feed?.restart();
        // Nothing moves yet: the time to look at the display, if it isn't known.
        this.clock.measure();
        this.rafId = requestAnimationFrame(this.frame);
      }
    } else {
      this.clock.stop();
      this.stopLoop();
    }
  }

  private stopLoop(): void {
    if (this.rafId !== 0) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  private draw(elapsed: number): void {
    const dt = this.isFrozen ? 0 : elapsed;
    // Timed for the overlay, or while auto quality reads GPU time.
    const timer = this.measure || this.feed?.timed ? this.gpuTimer : null;
    timer?.begin();
    this.ride.update(dt);
    this.update?.(dt);
    this.renderFrame();
    timer?.end();
    this.frameCount++;
  }

  // Bound once, so the loop allocates nothing per frame.
  private readonly frame = (now: number): void => {
    // The window may have moved to another screen: no event tells of it.
    const pixels = window.screen.width * window.screen.height;
    if (pixels !== this.screenPixels) this.clock.doubt();
    this.screenPixels = pixels;
    this.onFrame(now);
  };

  /**
   * One rAF callback of the loop, at `now` (its timestamp). One that is left undrawn, by the fps cap or for a look at the
   * display, still draws where the canvas would else be shown empty, without advancing time: the next frame's dt spans it.
   */
  private onFrame(now: number): void {
    this.rafId = requestAnimationFrame(this.frame);
    if (this.clock.measuring && this.clock.listen(now)) {
      if (this.stale) this.draw(0);
      return;
    }
    // Every callback, skipped or drawn: the display's refresh period for auto quality.
    this.feed?.tick(now);
    // Auto quality's probe of an ambiguous refresh: this callback stays undrawn, and the clock
    // never sees it (the next frame's dt spans it). A frozen view draws every frame.
    if (!this.isFrozen && !this.stale && this.feed?.probe(now)) return;
    const dt = this.clock.tick(now);
    if (dt === SKIP) {
      if (this.stale) this.draw(0);
      return;
    }
    // Before the draw: GPU samples read back during it are stamped with this frame's time.
    this.feed?.frame(now, this.clock.heldMs, this.clock.dueMs);
    this.draw(dt);
  }

  private readonly onResize = (): void => this.resized();

  private resized(): void {
    this.resize();
    // A running loop draws it at its next callback, which comes before the browser shows the page.
    this.redraw();
  }

  private readonly onPixelRatioChange = (): void => {
    // Another display, most often.
    this.clock.doubt();
    this.watchPixelRatio();
    this.onResize();
  };

  private readonly onVisibilityChange = (): void => this.lookOut();

  /** The page has gone out of sight, or is seen again. */
  private lookOut(): void {
    if (document.visibilityState === 'hidden') this.clock.doubt();
    this.sync();
    if (this.isHidden) return;
    this.onSeen?.();
    // At once, not after the loop has looked at the display: the picture there is of where the ride was left.
    if (this.stale) this.draw(0);
  }
}

/**
 * The renderer, made once for every preset. Its canvas has MSAA and a depth buffer, exactly as
 * before the HDR pipeline (#46) and the pre-epic baseline: Low draws straight to it (the
 * `direct` path) at exactly its measured cost. Medium and up draw the scene into their own
 * MSAA half-float target and only the final pass's one triangle to the canvas, so its MSAA and
 * depth go unused there; in exchange, a preset change never makes a new WebGL context (which
 * would upload every texture and geometry again and lose the glass reflection's bake).
 */
function createRenderer(): WebGLRenderer {
  return new WebGLRenderer({ antialias: true, depth: true });
}

/** The camera's zoom in a window of an aspect: past VIEW_WIDEST its sides stand still. */
export function viewZoom(aspect: number): number {
  return Math.max(1, aspect / VIEW_WIDEST);
}

/** A look the engine writes over and the post chain reads. */
type Writable<T> = { -readonly [K in keyof T]: T[K] };

function clampSway(amount: number): number {
  return Number.isFinite(amount) ? Math.min(Math.max(amount, 0), 1) : 0;
}
