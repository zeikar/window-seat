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
import { FULL_MOTION, type MotionPrefs } from '../motion';
import { CLEAR_COLOR } from '../palette';
import { Ride } from '../sim/Ride';
import { FrameClock, SKIP } from './frameClock';
import { GpuTimer } from './gpuTimer';

/** Called once per drawn frame, before the draw, with the capped dt in seconds. */
export type UpdateFn = (dt: number) => void;

export interface EngineOptions {
  /** Element the canvas is appended to. The canvas fills the viewport. */
  readonly container: HTMLElement;
  readonly update?: UpdateFn;
  /** Measure frame times (the `?gpu` overlay). */
  readonly measure?: boolean;
  /** Motion preferences read at startup; full motion when omitted. */
  readonly motion?: MotionPrefs;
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
  /** Motion preferences the engine was created with (sway, near-pole density, start speed). */
  readonly motion: MotionPrefs;
  /** The ride simulation, stepped once per drawn frame before the update callback. */
  readonly ride: Ride;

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
  private frameCount = 0;
  /** Matches the current device pixel ratio, so it fires `change` when that ratio changes. */
  private dprQuery: MediaQueryList | null = null;

  constructor(options: EngineOptions) {
    this.update = options.update;
    this.motion = options.motion ?? FULL_MOTION;
    this.ride = new Ride({ targetSpeed: this.motion.initialSpeed });

    this.renderer = new WebGLRenderer({ antialias: true });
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

  /** Freeze the ride, stop the clock and the loop. The last frame stays on screen. */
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

  /** Sets the ride's target speed (m/s); the speed eases towards it. */
  setSpeed(mps: number): void {
    this.ride.setTargetSpeed(mps);
  }

  /** The ride's target speed (m/s). */
  get targetSpeed(): number {
    return this.ride.targetSpeed;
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

  private draw(dt: number): void {
    this.timer?.begin();
    this.ride.update(dt);
    this.update?.(dt);
    this.renderer.render(this.scene, this.camera);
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
