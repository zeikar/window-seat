import { PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import {
  CAMERA_FAR_M,
  CAMERA_FOV_DEG,
  CAMERA_NEAR_M,
  DPR_CAP,
  FPS_CAP,
  FRAME_EARLY_TOLERANCE_MS,
  FRAME_RESYNC_MS,
  GPU_TIMER_QUERY_POOL,
  GPU_TIMER_WINDOW,
  MAX_DT_S,
} from '../config';
import { CLEAR_COLOR } from '../palette';
import { Ride, type RideState } from '../sim/Ride';
import { FrameClock, SKIP } from './frameClock';
import { GpuTimer } from './gpuTimer';
import { HIFI } from './hifi/flag';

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
  /** Measure frame times (the `?gpu` overlay). */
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
  /** Frame-time measurement, present when created with `measure: true`. */
  readonly timer: GpuTimer | null;
  readonly webgl2: boolean;
  /**
   * The ride simulation, advanced every drawn frame (and by {@link advance}); it starts riding
   * with the loop.
   */
  readonly ride: Ride;

  /** SPIKE: the hifi look's renderer (post chain), when on. */
  pipeline: { render(): void; setSize(width: number, height: number, pixelRatio: number): void } | null = null;

  private readonly clock = new FrameClock({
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
  private frameCount = 0;
  /** Matches the current device pixel ratio, so it fires `change` when that ratio changes. */
  private dprQuery: MediaQueryList | null = null;

  constructor(options: EngineOptions) {
    this.update = options.update;
    this.ride = options.ride ?? new Ride();
    this.swayAmount = clampSway(options.sway ?? 1);
    this.isFrozen = options.frozen ?? false;

    // SPIKE: the hifi look antialiases in its own post chain.
    this.renderer = new WebGLRenderer({ antialias: !HIFI });
    this.renderer.setClearColor(CLEAR_COLOR);
    options.container.appendChild(this.renderer.domElement);
    this.webgl2 = this.renderer.getContext() instanceof WebGL2RenderingContext;

    this.camera = new PerspectiveCamera(CAMERA_FOV_DEG, 1, CAMERA_NEAR_M, CAMERA_FAR_M);
    this.resize();

    this.timer = options.measure
      ? new GpuTimer(this.renderer.getContext(), {
          windowSize: GPU_TIMER_WINDOW,
          queryPool: GPU_TIMER_QUERY_POOL,
        })
      : null;
  }

  /** Start the frame loop. The clock runs only while visible and not paused. */
  start(): void {
    if (this.started) return;
    this.started = true;
    window.addEventListener('resize', this.onResize);
    this.watchPixelRatio();
    document.addEventListener('visibilitychange', this.onVisibilityChange);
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
   * exactly as a frame does (for debug-driven simulation; the frame loop never calls it). It
   * ignores {@link freeze}, so a frozen view can still be stepped deterministically. While
   * paused, time holds: the ride does not move and the update callback gets dt = 0.
   */
  advance(dt: number): void {
    const step = this.isPaused ? 0 : dt;
    this.ride.update(step);
    this.update?.(step);
  }

  /** Carriage sway amount: 1 full, 0 off (reduced motion). Values clamp to 0–1. */
  setSway(amount: number): void {
    this.swayAmount = clampSway(amount);
  }

  get sway(): number {
    return this.swayAmount;
  }

  /**
   * Show a change made outside the loop (the sway amount, the world) now: while the loop is
   * stopped (paused or hidden) draw one frame without advancing time; a running loop draws
   * it on its next frame anyway.
   */
  redraw(): void {
    if (this.started && this.rafId === 0) this.draw(0);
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
    this.started = false;
    this.timer?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  /** Match the viewport: drawing-buffer size, pixel ratio and camera aspect. */
  private resize(): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, DPR_CAP));
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.pipeline?.setSize(width, height, this.renderer.getPixelRatio());
  }

  /** SPIKE: resize the pipeline after installing it. */
  resizeNow(): void {
    this.resize();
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

  /** Run the loop exactly when started, visible and not paused. */
  private sync(): void {
    const shouldRun = this.started && !this.isPaused && document.visibilityState !== 'hidden';
    if (shouldRun) {
      this.clock.start();
      if (this.rafId === 0) this.rafId = requestAnimationFrame(this.frame);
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
    this.timer?.begin();
    this.ride.update(dt);
    this.update?.(dt);
    this.renderer.info?.reset();
    if (this.pipeline) this.pipeline.render();
    else this.renderer.render(this.scene, this.camera);
    this.timer?.end();
    this.frameCount++;
  }

  // Bound once, so the loop allocates nothing per frame.
  private readonly frame = (now: number): void => {
    this.rafId = requestAnimationFrame(this.frame);
    const dt = this.clock.tick(now);
    if (dt !== SKIP) this.draw(dt);
  };

  private readonly onResize = (): void => {
    this.resize();
    // While stopped nothing redraws, so draw the resized frame now (without advancing time).
    if (this.rafId === 0) this.draw(0);
  };

  private readonly onPixelRatioChange = (): void => {
    this.watchPixelRatio();
    this.onResize();
  };

  private readonly onVisibilityChange = (): void => {
    this.sync();
  };
}

function clampSway(amount: number): number {
  return Number.isFinite(amount) ? Math.min(Math.max(amount, 0), 1) : 0;
}
