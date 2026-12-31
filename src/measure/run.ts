import { CRUISE_SPEED, FPS_CAP } from '../config';
import { lookAtInterior } from '../render/Carriage';
import type { Engine } from '../render/Engine';
import type { SkyLight } from '../render/light/ibl';
import type { Sun } from '../render/light/Sun';
import { AUTO_PRESET, PRESETS, Quality, type QualityPreset } from '../render/quality';
import type { World } from '../render/World';
import { REFERENCE_VIEWS, type ReferenceView, type ReferenceViewName } from '../referenceViews';
import { MeasurePanel } from './panel';
import { aboutTime, measurePlan, planSteps, remainingMs, RIDE_FROM_M, type MeasurePlan, type PassName, type PassPreset, type Step } from './plan';
import { formatReport, PASS_LABELS, PRESET_LABELS, type AutoReading, type AutoResult, type MeasureReport } from './report';
import { FrameTimer, pairedCosts, sampleFrames, summarize, summarizeCosts, summarizePace, type FrameSource } from './sampling';

// `?measure` (#123): the page times every preset at the reference views, High's and Ultra's passes and a short
// ride per preset, and ends with one table to copy. Loaded only for that flag. Nothing is stored
// and nothing leaves the page.
//
// Standing views are drawn here, with the engine paused, one frame after another as fast as the
// GPU takes them (sampling.ts). The rides are the engine's own loop, cap and timer.

/** What the run needs of the page (main.ts). */
export interface MeasureTarget {
  readonly engine: Engine;
  readonly world: World;
  readonly sun: Sun;
  readonly skyLight: SkyLight;
  /** Put a preset in force everywhere, storing nothing. */
  readonly setPreset: (preset: QualityPreset) => void;
}

declare const __BUILD_COMMIT__: string;

/** A query without a result after this long (ms) is given up. */
const QUERY_TIMEOUT_MS = 5000;
/** How often (ms) a ride is looked in on. */
const RIDE_POLL_MS = 100;
const NO_SHADOWS = { cascades: 0, mapSize: 0, distanceM: 0, softPcf: false } as const;

/** Thrown out of a step when the tab was hidden during it: it starts again. */
class Hidden extends Error {}

/** Run the plan the URL asks for, and show its table. Resolves when the table is up. */
export async function startMeasuring(target: MeasureTarget): Promise<void> {
  const testable = import.meta.env.MODE === 'e2e' || import.meta.env.DEV;
  const plan = measurePlan(window.location.search, testable);
  const steps = planSteps(plan);
  const panel = new MeasurePanel(aboutTime(remainingMs(steps, 0, 0)));
  const run = new Run(target, plan);
  let failed: string | null = null;
  try {
    await run.all(steps, panel);
  } catch (error) {
    console.error('window-seat: measuring stopped', error);
    failed = error instanceof Error ? error.message : String(error);
  }
  target.engine.pause();
  panel.finish(formatReport(run.report(failed)), failed !== null);
}

class Run {
  private readonly target: MeasureTarget;
  private readonly plan: MeasurePlan;
  private readonly timer: FrameTimer;
  private readonly frames: FrameSource;
  private readonly hasTimer: boolean;
  private readonly started = new Date();
  private readonly startedAt = performance.now();
  private readonly window = viewport();
  /** The camera out of the window, to turn it back from the interior view. */
  private readonly outside: { readonly rotation: Engine['camera']['rotation']; readonly fov: number };
  /** The tab was hidden since the step began. */
  private wasHidden = false;
  private hidden = 0;
  private resized = false;
  private auto: AutoResult | null = null;
  private readonly drawn = new Map<QualityPreset, MeasureReport['drawn'][number]>();
  private readonly views: MeasureReport['views'][number][] = [];
  private readonly passes: MeasureReport['passes'][number][] = [];
  private readonly bloom: MeasureReport['bloom'][number][] = [];
  private readonly rides: MeasureReport['rides'][number][] = [];

  constructor(target: MeasureTarget, plan: MeasurePlan) {
    this.target = target;
    this.plan = plan;
    const { engine, skyLight, world } = target;
    const gl = engine.renderer.getContext() as WebGL2RenderingContext;
    this.timer = new FrameTimer(gl, { now, nextTask: taskQueue(), check: this.check, timeoutMs: QUERY_TIMEOUT_MS });
    this.hasTimer = this.timer.source === 'gpu';
    this.frames = {
      now,
      time: () => this.timer.time(this.draw),
      programs: () => engine.renderer.info.programs?.length ?? 0,
      busy: () => skyLight.stats.pending,
    };
    this.outside = { rotation: engine.camera.rotation.clone(), fov: engine.camera.fov };
    // The reference views are those of full motion, whatever this visitor prefers.
    engine.setSway(1);
    world.setPoleDensity(1);
    engine.pause();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.wasHidden = true;
    });
  }

  async all(steps: readonly Step[], panel: MeasurePanel): Promise<void> {
    await visible();
    this.wasHidden = false;
    let probed = false;
    for (const [i, step] of steps.entries()) {
      panel.progress(describe(step), i, steps.length, aboutTime(remainingMs(steps, i, now() - this.startedAt)));
      for (;;) {
        try {
          // The panel's text on screen first: putting a preset in force can hold the page up.
          await sleep(0);
          if (!probed) await this.timer.probe(this.draw);
          probed = true;
          await this.step(step);
          break;
        } catch (error) {
          if (!(error instanceof Hidden)) throw error;
          this.hidden++;
          await visible();
          this.wasHidden = false;
        }
      }
      const size = viewport();
      if (size.width !== this.window.width || size.height !== this.window.height || size.ratio !== this.window.ratio) this.resized = true;
    }
  }

  report(failed: string | null): MeasureReport {
    return {
      gpu: gpuName(this.target.engine.renderer.getContext()),
      browser: browserName(),
      commit: __BUILD_COMMIT__,
      started: this.started,
      tookMs: now() - this.startedAt,
      source: this.timer.source,
      hasTimer: this.hasTimer,
      window: this.window,
      drawn: [...this.drawn.values()],
      display: this.target.engine.clock.pacing,
      short: this.plan.short,
      resized: this.resized,
      hidden: this.hidden,
      failed,
      auto: this.auto,
      views: this.views,
      passes: this.passes,
      bloom: this.bloom,
      rides: this.rides,
    };
  }

  private async step(step: Step): Promise<void> {
    if (step.kind === 'auto') {
      this.auto = await this.rideOnAuto();
      return;
    }
    const { preset } = step;
    this.setPreset(preset);
    if (step.kind === 'ride') {
      this.rides.push({ preset, ...(await this.ride()) });
      return;
    }
    if (step.kind === 'bloom') {
      this.bloom.push(...(await this.bloomLevels()));
      return;
    }
    const { view } = step;
    this.goTo(REFERENCE_VIEWS[view]);
    if (step.kind === 'view') {
      const { times, walls } = await sampleFrames(this.frames, this.plan.view);
      this.views.push({ preset, view, time: summarize(times), wall: summarize(walls) });
      const { domElement: canvas } = this.target.engine.renderer;
      this.drawn.set(preset, { preset, width: canvas.width, height: canvas.height, ratio: this.target.engine.renderer.getPixelRatio() });
      return;
    }
    const { pass, rounds } = step;
    const set = this.passSwitch(step.preset, pass);
    const costs = set ? await pairedCosts(this.frames, this.plan.block, rounds, set) : null;
    this.passes.push({ preset: step.preset, pass, view, cost: costs && summarizeCosts(costs.times), wall: costs && summarizeCosts(costs.walls) });
  }

  /** High at the paddies with fewer and fewer levels of bloom, and its own again after; nothing where this GPU has no post. */
  private async bloomLevels(): Promise<MeasureReport['bloom'][number][]> {
    const { engine } = this.target;
    const { post } = engine;
    if (!post) return [];
    this.goTo(REFERENCE_VIEWS.paddies);
    const rows: MeasureReport['bloom'][number][] = [];
    const set = (levels: number): void => {
      post.setBloom({ levels });
      engine.compile();
    };
    try {
      for (const levels of this.plan.bloomLevels) {
        set(levels);
        const { times, walls } = await sampleFrames(this.frames, this.plan.view);
        rows.push({ levels, time: summarize(times), wall: summarize(walls) });
      }
    } finally {
      set(PRESETS.high.bloom.levels);
    }
    return rows;
  }

  /** A frame as the engine's loop draws it, standing still: every update, then the draw. */
  private readonly draw = (): void => {
    this.target.engine.advance(0);
    this.target.engine.renderFrame();
  };

  private readonly check = (): void => {
    if (this.wasHidden) throw new Hidden();
    if (this.target.engine.renderer.getContext().isContextLost()) throw new Error('the browser took the GPU away (a lost WebGL context)');
  };

  private setPreset(preset: QualityPreset): void {
    if (this.target.engine.quality !== preset) this.target.setPreset(preset);
  }

  /** Put the train and the camera at a view, at cruise speed as `?freeze=` does, with everything in sight built. */
  private goTo({ freeze, view }: ReferenceView): void {
    const { engine, sun, world } = this.target;
    const { camera, ride } = engine;
    ride.distance = freeze;
    ride.speed = CRUISE_SPEED;
    ride.setTargetSpeed(CRUISE_SPEED);
    ride.resetStops();
    world.prime(freeze);
    if (view === 'interior') lookAtInterior(camera);
    else {
      camera.rotation.copy(this.outside.rotation);
      camera.fov = this.outside.fov;
      camera.updateProjectionMatrix();
    }
    sun.fit(camera);
  }

  /** Takes one of a preset's passes out of the frame and puts it back; null where this GPU doesn't draw it. */
  private passSwitch(preset: PassPreset, pass: PassName): ((on: boolean) => void) | null {
    const { engine, sun } = this.target;
    const { gtao, bloom, shafts, shadows } = PRESETS[preset];
    const { post } = engine;
    if (pass === 'shadows') {
      return (on) => {
        sun.setQuality(on ? shadows : NO_SHADOWS, engine.renderer);
        engine.compile();
      };
    }
    if (!post) return null;
    return (on) => {
      if (pass === 'gtao') post.setAo(on ? gtao : null);
      else if (pass === 'bloom') post.setBloom(on ? bloom : null);
      else post.setShafts(on ? shafts : null);
      engine.compile();
    };
  }

  /** Ride the village stretch as a rider does, under the fps cap: the GPU's times and the frames' pace. */
  private async ride(): Promise<Pick<MeasureReport['rides'][number], 'gpu' | 'pace'>> {
    const { engine } = this.target;
    const { warmMs, ms } = this.plan.ride;
    const times: number[] = [];
    const intervals: number[] = [];
    let counting = false;
    let last = Number.NaN;
    let frames = engine.frames;
    const watch = (at: number): void => {
      handle = requestAnimationFrame(watch);
      if (engine.frames === frames) return;
      frames = engine.frames;
      if (counting && !Number.isNaN(last)) intervals.push(at - last);
      last = at;
    };
    this.goTo({ freeze: RIDE_FROM_M });
    // The engine's feed drops the queries of the frames before, and those a disjoint event spoils.
    if (this.timer.source === 'gpu') {
      engine.measureFrames({
        frameTime: (time, source) => {
          if (counting && source === 'gpu') times.push(time);
        },
        restart: () => {},
      });
    }
    engine.resume();
    let handle = requestAnimationFrame(watch);
    try {
      await this.wait(warmMs);
      counting = true;
      await this.wait(ms);
    } finally {
      cancelAnimationFrame(handle);
      engine.measureFrames(null);
      engine.pause();
    }
    const { heldMs, pacing } = engine.clock;
    // Frames are due once a hold, else at the cap's rate, or the display's where that is slower.
    const slotMs = heldMs || 1000 / (pacing.hz < FPS_CAP ? pacing.hz : FPS_CAP);
    return { gpu: summarize(times), pace: summarizePace(intervals, slotMs) };
  }

  /** Let the page's own auto quality choose, as on a first visit; nothing is stored. */
  private async rideOnAuto(): Promise<AutoResult> {
    const { engine } = this.target;
    const { settleMs, ms, afterMs } = this.plan.auto ?? { settleMs: 0, ms: 0, afterMs: 0 };
    this.setPreset(AUTO_PRESET);
    this.goTo({ freeze: RIDE_FROM_M });
    const start = now();
    const moves: { to: QualityPreset; atS: number; read: AutoReading }[] = [];
    const quality = new Quality({
      choice: 'auto',
      storage: null,
      apply: (to) => {
        // Before the switch, while auto still holds what it decided on.
        moves.push({ to, atS: (now() - start) / 1000, read: quality.auto });
        this.target.setPreset(to);
      },
      measure: (sink) => engine.measureFrames(sink),
    });
    engine.resume();
    let last: AutoReading;
    try {
      for (let end = ms; now() - start < end; ) {
        await this.wait(RIDE_POLL_MS);
        const lastMove = moves.at(-1);
        // After a switch, long enough to see it switch back, or stay.
        if (lastMove) end = lastMove.atS * 1000 + afterMs;
        // Neither overloaded nor with room for the next preset: it has nothing left to decide.
        else if (now() - start >= settleMs && quality.auto.phase === 'measuring') break;
      }
      last = quality.auto;
    } finally {
      engine.measureFrames(null);
      engine.pause();
    }
    return { from: AUTO_PRESET, to: quality.preset, moves, last, seconds: (now() - start) / 1000 };
  }

  /** Let the ride run for `ms`, or until the tab is hidden. */
  private async wait(ms: number): Promise<void> {
    for (const end = now() + ms; now() < end; ) {
      await sleep(Math.min(RIDE_POLL_MS, end - now()));
      this.check();
    }
  }
}

function describe(step: Step): string {
  if (step.kind === 'auto') return 'letting auto quality choose, riding';
  const preset = PRESET_LABELS[step.preset];
  if (step.kind === 'ride') return `${preset}, riding`;
  if (step.kind === 'view') return `${preset}, ${VIEW_LABELS[step.view]}`;
  if (step.kind === 'bloom') return `${preset} with fewer levels of bloom, ${VIEW_LABELS.paddies}`;
  return `${preset} with and without ${PASS_LABELS[step.pass]}, ${VIEW_LABELS[step.view]}`;
}

const VIEW_LABELS: Readonly<Record<ReferenceViewName, string>> = {
  paddies: 'at the paddies',
  village: 'at the village',
  station: 'at the station',
  coast: 'at the coast',
  portal: 'at the tunnel',
  interior: 'inside the carriage',
  facing: 'before the platform across the loop',
};

const now = (): number => performance.now();
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const viewport = (): MeasureReport['window'] => ({ width: window.innerWidth, height: window.innerHeight, ratio: window.devicePixelRatio });

/** Resolves once the tab is shown (at once if it is). */
function visible(): Promise<void> {
  return new Promise((resolve) => {
    const look = (): void => {
      if (document.visibilityState === 'hidden') return;
      document.removeEventListener('visibilitychange', look);
      resolve();
    };
    document.addEventListener('visibilitychange', look);
    look();
  });
}

/** A wait for the next task by message, which has none of a nested timer's 4 ms, so the GPU hardly idles. */
function taskQueue(): () => Promise<void> {
  const { port1, port2 } = new MessageChannel();
  let wake = (): void => {};
  port1.onmessage = () => wake();
  return () =>
    new Promise((resolve) => {
      wake = resolve;
      port2.postMessage(null);
    });
}

function gpuName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

/** Chromium's own name, version and system where it gives them (its user agent string misstates the system), else the user agent. */
function browserName(): string {
  const data = (navigator as { userAgentData?: { brands: { brand: string; version: string }[]; platform: string } }).userAgentData;
  // The list holds a made-up brand and the engine's beside the browser's own.
  const own = data?.brands.filter((b) => !/not.*brand/i.test(b.brand)).sort((a, b) => Number(a.brand === 'Chromium') - Number(b.brand === 'Chromium'))[0];
  return data && own ? `${own.brand} ${own.version} on ${data.platform}` : navigator.userAgent;
}
