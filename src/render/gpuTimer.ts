import {
  AUTO_QUALITY_PROBE_INTERVAL_MS,
  AUTO_QUALITY_PROBE_MAX_INTERVAL_MS,
  AUTO_QUALITY_THROTTLE_MS,
  AUTO_QUALITY_WARMUP_MS,
} from '../config';
import { RefreshEstimator } from './autoQuality';

/**
 * Frame-time measurement for the `?gpu` overlay and auto quality (#49).
 *
 * With `EXT_disjoint_timer_query_webgl2` each frame's GPU time is read from a small ring of
 * timer queries (results arrive a few frames late). Without it, the CPU time spent in the
 * frame's update and draw calls is used as an estimate. Everything is allocated up front;
 * `begin`/`end` allocate nothing.
 */

export type FrameTimeSource = 'gpu' | 'cpu';

/**
 * Where a frame time auto quality reads comes from: a GPU timer query, or (without timer
 * queries) the interval between drawn frames, which shows the GPU and the CPU not keeping up
 * alike.
 */
export type FrameSampleSource = 'gpu' | 'raf';

/** Takes the frame times {@link FrameTimeFeed} hands out (render/quality.ts, Quality). */
export interface FrameTimeSink {
  /**
   * One frame's time (ms) from `source`, at `now`: the rAF timestamp (ms) of the drawn frame
   * it arrived in; an interval comes with the display's refresh period (ms; NaN when not yet
   * known, and on GPU time). Called from the frame callback, so it must allocate nothing and
   * must not switch presets itself.
   */
  frameTime(ms: number, source: FrameSampleSource, now: number, refreshMs: number): void;
  /** The loop (re)started after a stop (load, pause, a hidden page): the frames before are another run. */
  restart(): void;
}

/** A summary of recent frame times, in milliseconds. */
export interface FrameTimeStats {
  readonly source: FrameTimeSource;
  /** The most recent sample. */
  readonly current: number;
  /** Mean over the rolling window. */
  readonly average: number;
  /** Maximum over the rolling window: the closest-to-worst frame. */
  readonly worst: number;
  /** Samples currently in the window. */
  readonly samples: number;
}

/** Whether the URL query string turns the timer on (`?gpu`, `?gpu=1`; not `?gpu=0`). */
export function isGpuTimerEnabled(search: string, flag: string): boolean {
  const value = new URLSearchParams(search).get(flag);
  return value !== null && value !== '0' && value !== 'false';
}

/** Fixed-size ring of samples with O(1) push; summaries are computed on read. */
export class RollingWindow {
  private readonly values: Float64Array;
  private index = 0;
  private count = 0;
  private latestValue = 0;

  constructor(size: number) {
    if (!(size >= 1)) throw new Error(`RollingWindow size must be at least 1, got ${size}`);
    this.values = new Float64Array(size);
  }

  push(value: number): void {
    this.values[this.index] = value;
    this.index = (this.index + 1) % this.values.length;
    if (this.count < this.values.length) this.count++;
    this.latestValue = value;
  }

  get size(): number {
    return this.count;
  }

  get latest(): number {
    return this.latestValue;
  }

  get average(): number {
    if (this.count === 0) return 0;
    let sum = 0;
    for (let i = 0; i < this.count; i++) sum += this.values[i] ?? 0;
    return sum / this.count;
  }

  get worst(): number {
    let max = 0;
    for (let i = 0; i < this.count; i++) {
      const v = this.values[i] ?? 0;
      if (v > max) max = v;
    }
    return max;
  }
}

type TimerQueryExt = {
  readonly TIME_ELAPSED_EXT: GLenum;
  readonly GPU_DISJOINT_EXT: GLenum;
};

export class GpuTimer {
  readonly source: FrameTimeSource;
  /** Called with each GPU sample (ms) as it is read back; the CPU estimate is not handed out. */
  onSample: ((ms: number) => void) | null = null;
  private readonly samples: RollingWindow;
  private readonly now: () => number;

  // GPU path
  private readonly gl: WebGL2RenderingContext | null;
  private readonly ext: TimerQueryExt | null;
  private readonly queries: WebGLQuery[] = [];
  /** Ring index of the next query to begin. */
  private writeIndex = 0;
  /** Ring index of the oldest query still waiting for its result. */
  private readIndex = 0;
  private inFlight = 0;
  /** Queries in flight whose results a disjoint event made meaningless. */
  private discard = 0;
  private active = false;

  // CPU path
  private cpuStart = 0;

  constructor(
    gl: WebGLRenderingContext | WebGL2RenderingContext,
    options: { windowSize: number; queryPool: number; now?: () => number },
  ) {
    this.samples = new RollingWindow(options.windowSize);
    this.now = options.now ?? (() => performance.now());

    const ext =
      typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext
        ? (gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQueryExt | null)
        : null;
    if (ext && gl instanceof WebGL2RenderingContext) {
      for (let i = 0; i < options.queryPool; i++) {
        const query = gl.createQuery();
        if (query) this.queries.push(query);
      }
    }
    if (ext && this.queries.length > 0) {
      this.gl = gl as WebGL2RenderingContext;
      this.ext = ext;
      this.source = 'gpu';
    } else {
      this.gl = null;
      this.ext = null;
      this.source = 'cpu';
    }
  }

  /** Call right before the frame's work. */
  begin(): void {
    const { gl, ext } = this;
    if (gl && ext) {
      // All queries still pending: leave this frame unmeasured rather than allocate.
      if (this.inFlight >= this.queries.length) return;
      const query = this.queries[this.writeIndex];
      if (!query) return;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      this.active = true;
    } else {
      this.cpuStart = this.now();
    }
  }

  /** Call right after the frame's work. */
  end(): void {
    const { gl, ext } = this;
    if (gl && ext) {
      if (this.active) {
        gl.endQuery(ext.TIME_ELAPSED_EXT);
        this.active = false;
        this.writeIndex = (this.writeIndex + 1) % this.queries.length;
        this.inFlight++;
      }
      this.collect(gl, ext);
    } else {
      this.samples.push(this.now() - this.cpuStart);
    }
  }

  /** The latest, rolling-average and rolling-worst frame time, in ms. */
  stats(): FrameTimeStats {
    return {
      source: this.source,
      current: this.samples.latest,
      average: this.samples.average,
      worst: this.samples.worst,
      samples: this.samples.size,
    };
  }

  /** Drop the results of the queries still in flight: they timed frames before a new run. */
  discardPending(): void {
    this.discard = this.inFlight;
  }

  dispose(): void {
    if (this.gl) for (const query of this.queries) this.gl.deleteQuery(query);
    this.queries.length = 0;
    this.inFlight = 0;
  }

  private collect(gl: WebGL2RenderingContext, ext: TimerQueryExt): void {
    // A disjoint event (clock change, power state) invalidates every pending result.
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) this.discard = this.inFlight;

    while (this.inFlight > 0) {
      const query = this.queries[this.readIndex];
      if (!query || !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
      const ns = gl.getQueryParameter(query, gl.QUERY_RESULT) as number;
      this.readIndex = (this.readIndex + 1) % this.queries.length;
      this.inFlight--;
      if (this.discard > 0) this.discard--;
      else {
        const ms = ns / 1e6;
        this.samples.push(ms);
        this.onSample?.(ms);
      }
    }
  }
}

/**
 * Hands auto quality one frame time per drawn frame: the timer's GPU samples where it has
 * timer queries, else the interval between drawn frames of the loop (rAF timestamps), with the
 * display's refresh period estimated from every rAF callback ({@link tick}, skipped refreshes
 * included; RefreshEstimator).
 *
 * Where timer queries exist but their results stop coming back (`starvedFrames` drawn frames
 * without one, as under SwiftShader, whose queries both slow the frames and starve), the
 * GPU is not keeping up: for the rest of the run it hands out the frame interval instead and
 * stops asking for GPU timing ({@link timed}). The next run (a preset switch, a restart of
 * the loop) tries the queries again. On a real GPU results come back one to three frames
 * late, and the browser's backpressure keeps the GPU from falling further behind.
 *
 * The refresh period it hands out with an interval is the lowest estimate of the run (a loop
 * start, a preset switch or a change of source starts one). Where that is ambiguous (a
 * cadence of `throttleMs` or more: a throttle, or a steady overload) or still unknown after
 * `warmupMs`, the loop asks it whether to probe ({@link probe}): one callback left undrawn,
 * the gap to the next is one refresh of the display, which settles the question for the run.
 *
 * Bound once; {@link tick}, {@link probe} and {@link frame} allocate nothing.
 */
export class FrameTimeFeed {
  private sink: FrameTimeSink | null = null;
  /** rAF timestamp of the last drawn frame of this run; NaN at the start of a run. */
  private last = Number.NaN;
  /** rAF timestamp of the frame being drawn, which GPU samples read back in it are stamped with. */
  private now = 0;
  /** This run's GPU results starved: intervals instead, until the next run. */
  private starved = false;
  /** Drawn frames of this run since the last GPU sample. */
  private sinceGpu = 0;
  private readonly timer: GpuTimer;
  private readonly starvedFrames: number;
  private readonly throttleMs: number;
  private readonly warmupMs: number;
  private readonly probeIntervalMs: number;
  private readonly probeMaxIntervalMs: number;
  private readonly refresh = new RefreshEstimator();
  /** rAF timestamp of this run's first callback; NaN before it. */
  private runFrom = Number.NaN;
  /** The lowest refresh estimate of this run (Infinity: none yet). */
  private lowest = Number.POSITIVE_INFINITY;
  /** The refresh period a probe of this run found (Infinity: none). */
  private probed = Number.POSITIVE_INFINITY;
  /** rAF timestamp of the callback left undrawn for a probe, until the next callback; else NaN. */
  private probeAt = Number.NaN;
  /** The earliest rAF timestamp of the run's next probe. */
  private nextProbe = 0;
  /** The wait (ms) after a probe; doubled after each that confirms a throttle. */
  private probeWait = 0;

  constructor(
    timer: GpuTimer,
    options: {
      starvedFrames: number;
      throttleMs?: number;
      warmupMs?: number;
      probeIntervalMs?: number;
      probeMaxIntervalMs?: number;
    },
  ) {
    this.timer = timer;
    this.starvedFrames = options.starvedFrames;
    this.throttleMs = options.throttleMs ?? AUTO_QUALITY_THROTTLE_MS;
    this.warmupMs = options.warmupMs ?? AUTO_QUALITY_WARMUP_MS;
    this.probeIntervalMs = options.probeIntervalMs ?? AUTO_QUALITY_PROBE_INTERVAL_MS;
    this.probeMaxIntervalMs = options.probeMaxIntervalMs ?? AUTO_QUALITY_PROBE_MAX_INTERVAL_MS;
    timer.onSample = this.onGpuSample;
  }

  /** The source frame times come from now: `gpu` with timer queries that keep up, else `raf`. */
  get source(): FrameSampleSource {
    return this.timer.source === 'gpu' && !this.starved ? 'gpu' : 'raf';
  }

  /** Whether the frames need GPU timing (the timer's begin and end) for the sink. */
  get timed(): boolean {
    return this.sink !== null && this.source === 'gpu';
  }

  /** Hand frame times to `sink` from now on, or to nobody (null). Starts a new run. */
  connect(sink: FrameTimeSink | null): void {
    this.sink = sink;
    this.newRun();
  }

  get connected(): boolean {
    return this.sink !== null;
  }

  /** A rAF callback of the loop at `now` (its timestamp), drawn or not (the fps cap, a probe). */
  tick(now: number): void {
    this.refresh.tick(now);
    if (Number.isNaN(this.runFrom)) this.runFrom = now;
    if (!Number.isNaN(this.probeAt)) {
      // Nothing was drawn since the probe's callback: this gap is one refresh of the display.
      const gap = now - this.probeAt;
      this.probeAt = Number.NaN;
      if (gap < this.throttleMs) {
        if (gap < this.probed) this.probed = gap;
      } else {
        // The cadence is the display's: a throttle. Probe it less and less often.
        this.probeWait = Math.min(this.probeWait * 2, this.probeMaxIntervalMs);
      }
      this.nextProbe = now + this.probeWait;
    }
    const period = this.refresh.periodMs;
    if (period < this.lowest) this.lowest = period;
  }

  /**
   * Whether to leave the callback at `now` undrawn, to probe the display's refresh (call it
   * after {@link tick}; on yes, skip the frame's clock and draw). Only on the interval source,
   * after the run's warm-up, where its refresh estimate is ambiguous or unknown, and at most
   * once per probe interval. Never while the engine is frozen: the caller keeps those frames.
   */
  probe(now: number): boolean {
    if (this.sink === null || this.source !== 'raf' || !Number.isNaN(this.probeAt)) return false;
    if (!(now - this.runFrom >= this.warmupMs) || now < this.nextProbe) return false;
    if (this.refreshMs < this.throttleMs) return false;
    this.probeAt = now;
    // The next drawn frame's interval would span the undrawn callback.
    this.last = Number.NaN;
    return true;
  }

  /** The display's refresh period (ms) for this run: its lowest estimate, or a probe's; NaN while unknown. */
  get refreshMs(): number {
    const period = this.probed < this.lowest ? this.probed : this.lowest;
    return period === Number.POSITIVE_INFINITY ? Number.NaN : period;
  }

  /**
   * A frame of the loop is drawn now (call it before the draw, with the frame's rAF
   * timestamp). On the interval source it hands out the interval since the last drawn frame.
   */
  frame(now: number): void {
    this.now = now;
    if (this.sink && this.source === 'gpu' && ++this.sinceGpu > this.starvedFrames) {
      this.starved = true;
      // A change of source: the refresh estimate starts over with the intervals.
      this.newEstimate();
    }
    if (this.sink && this.source === 'raf' && !Number.isNaN(this.last)) this.sink.frameTime(now - this.last, 'raf', now, this.refreshMs);
    this.last = now;
  }

  /**
   * A new run of frames: the loop starts again (the next interval would span the stop), or a
   * new preset draws. The sink restarts too.
   */
  restart(): void {
    this.newRun();
    this.sink?.restart();
  }

  private newRun(): void {
    this.last = Number.NaN;
    this.refresh.gap();
    this.runFrom = Number.NaN;
    this.probeAt = Number.NaN;
    this.newEstimate();
    this.starved = false;
    this.sinceGpu = 0;
    this.timer.discardPending();
  }

  private newEstimate(): void {
    this.lowest = Number.POSITIVE_INFINITY;
    this.probed = Number.POSITIVE_INFINITY;
    this.nextProbe = 0;
    this.probeWait = this.probeIntervalMs;
  }

  private readonly onGpuSample = (ms: number): void => {
    if (this.starved) return;
    this.sinceGpu = 0;
    this.sink?.frameTime(ms, 'gpu', this.now, Number.NaN);
  };
}
