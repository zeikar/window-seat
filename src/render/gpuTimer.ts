import {
  AUTO_QUALITY_CRAWL_MS,
  AUTO_QUALITY_LATE_EVEN,
  AUTO_QUALITY_LATE_FRAME,
  AUTO_QUALITY_PROBE_INTERVAL_MS,
  AUTO_QUALITY_PROBE_MAX_INTERVAL_MS,
  AUTO_QUALITY_REFRESH_STALE_MS,
  AUTO_QUALITY_THROTTLE_MS,
  AUTO_QUALITY_WARMUP_MS,
  FPS_CAP,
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
   * known, and on GPU time: see {@link interval}). Called from the
   * frame callback, so it must allocate nothing and must not switch presets itself.
   */
  frameTime(ms: number, source: FrameSampleSource, now: number, refreshMs: number): void;
  /**
   * While the frame times are GPU time: the interval (ms) from the last drawn frame to the one at
   * `now`, with the display's refresh period, before that frame's times, and how long each picture is
   * due to be shown for (ms; 0 for unknown, or uneven: FrameClock.dueMs). The same limits hold.
   */
  interval?(ms: number, now: number, refreshMs: number, dueMs: number): void;
  /** While the frame times are GPU time: whether the display's refresh is worth a frame left undrawn ({@link FrameTimeFeed.probe}). */
  readonly asksRefresh?: boolean;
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
  private ext: TimerQueryExt | null;
  private readonly queries: WebGLQuery[] = [];
  private queryPool = 0;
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
      this.queryPool = options.queryPool;
      this.makeQueries(gl);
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

  /** On a new graphics context: the old one's queries went with it, so new ones. The samples taken stay. */
  restore(): void {
    if (!this.gl) return;
    this.ext = this.gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQueryExt | null;
    this.queries.length = 0;
    this.writeIndex = this.readIndex = this.inFlight = this.discard = 0;
    this.active = false;
    this.makeQueries(this.gl);
  }

  private makeQueries(gl: WebGL2RenderingContext): void {
    for (let i = 0; i < this.queryPool; i++) {
      const query = gl.createQuery();
      if (query) this.queries.push(query);
    }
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

/** A refresh period (ms) from this on is a slower display than the fps cap, or no display's at all. */
const SLOW_REFRESH_MS = 1000 / FPS_CAP / AUTO_QUALITY_LATE_EVEN;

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
 * start, a preset switch or a change of source starts one, with a new estimate). That holds
 * while the refresh shows in the callbacks: an interval or a difference under `throttleMs` at
 * least every `staleMs`. Where it stops showing (a steady overload, or a throttle, from the
 * start of the run or from midway), or the estimate is `throttleMs` or more, the refresh is
 * ambiguous: it hands out NaN, or the cadence, and after `warmupMs` the loop asks it whether
 * to probe ({@link probe}). One callback is left undrawn, and the gap to the next is one
 * refresh of the display: under `throttleMs` it is the period (an overload), else the
 * cadence is a throttle's; a gap of `crawlMs` or more is no answer, as the GPU had frames left to
 * draw, and it asks again. An answer holds until the refresh shows again and stops again.
 * When a throttle ends, the sink restarts: intervals drawn at its cadence do not judge the
 * display's. (Not where frames take `crawlMs` or more, which no throttle makes them.)
 *
 * With GPU time it hands the same intervals along by the side (FrameTimeSink.interval), as the
 * timer may over-read, and probes only while the sink asks for the refresh. It then probes a
 * refresh slower than the fps cap once as well: at an even 20 to 25 ms a late frame shows none of
 * the faster display it is late on. And there the refresh shows only while it is about the lowest
 * estimate: a ride goes on over a window dragged to a slower display, whose frames in time would
 * all be late by the faster. The probe's gap then starts a new estimate.
 *
 * Bound once; {@link tick}, {@link probe} and {@link frame} allocate nothing.
 */
export class FrameTimeFeed {
  private sink: FrameTimeSink | null = null;
  /** rAF timestamp of the last drawn frame of this run; NaN at the start of a run. */
  private last = Number.NaN;
  /** The last interval handed out (ms). */
  private interval = 0;
  /** rAF timestamp of the frame being drawn, which GPU samples read back in it are stamped with. */
  private now = 0;
  /** This run's GPU results starved: intervals instead, until the next run. */
  private starved = false;
  /** Drawn frames of this run since the last GPU sample. */
  private sinceGpu = 0;
  private readonly timer: GpuTimer;
  private readonly starvedFrames: number;
  private readonly throttleMs: number;
  private readonly crawlMs: number;
  private readonly warmupMs: number;
  private readonly probeIntervalMs: number;
  private readonly probeMaxIntervalMs: number;
  private readonly refresh = new RefreshEstimator();
  private readonly staleMs: number;
  /** rAF timestamp of this run's first callback; NaN before it. */
  private runFrom = Number.NaN;
  /** The lowest refresh estimate of this run (Infinity: none yet). */
  private lowest = Number.POSITIVE_INFINITY;
  /** The gap the last probe since the refresh stopped showing found (Infinity: none). */
  private probed = Number.POSITIVE_INFINITY;
  /** rAF timestamp of the last callback that showed the refresh (a value under throttleMs); NaN for none. */
  private shownAt = Number.NaN;
  /** Whether the refresh has stopped showing (see {@link staleMs}); true at the start of an estimate. */
  private hidden = true;
  /** The last probe found a throttle's cadence. */
  private throttled = false;
  /** Callbacks whose values are the probe's gap, not the display's pacing. */
  private quiet = 0;
  /** rAF timestamp of the callback left undrawn for a probe, until the next callback; else NaN. */
  private probeAt = Number.NaN;
  /** rAF timestamp of the estimate's last probe; NaN for none. */
  private lastProbe = Number.NaN;
  /** The earliest rAF timestamp of the estimate's next probe. */
  private nextProbe = 0;
  /** The wait (ms) after a probe; doubled after each that confirms a throttle. */
  private probeWait = 0;

  constructor(
    timer: GpuTimer,
    options: {
      starvedFrames: number;
      throttleMs?: number;
      crawlMs?: number;
      warmupMs?: number;
      staleMs?: number;
      probeIntervalMs?: number;
      probeMaxIntervalMs?: number;
    },
  ) {
    this.timer = timer;
    this.starvedFrames = options.starvedFrames;
    this.throttleMs = options.throttleMs ?? AUTO_QUALITY_THROTTLE_MS;
    this.crawlMs = options.crawlMs ?? AUTO_QUALITY_CRAWL_MS;
    this.warmupMs = options.warmupMs ?? AUTO_QUALITY_WARMUP_MS;
    this.staleMs = options.staleMs ?? AUTO_QUALITY_REFRESH_STALE_MS;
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
    const smallest = this.refresh.tick(now);
    if (Number.isNaN(this.runFrom)) this.runFrom = now;
    if (!Number.isNaN(this.probeAt)) {
      // Nothing was drawn since the probe's callback: this gap is one refresh of the display, unless the GPU was
      // still busy with the frames before.
      const gap = now - this.probeAt;
      this.probeAt = Number.NaN;
      this.probed = gap < this.crawlMs ? gap : Number.POSITIVE_INFINITY;
      this.throttled = gap >= this.throttleMs && gap < this.crawlMs;
      if (this.source === 'gpu' && gap < this.throttleMs && gap > AUTO_QUALITY_LATE_FRAME * this.lowest) {
        // A slower display than the estimate's.
        this.refresh.reset();
        this.lowest = gap;
      }
      // A throttle's cadence: probe it less and less often.
      if (this.throttled) this.probeWait = Math.min(this.probeWait * 2, this.probeMaxIntervalMs);
      this.nextProbe = now + this.probeWait;
      // This callback's values and the next's are the gap's, not the pacing's; and with frames
      // queued ahead, so are the one or two more that come at once as the queue fills again.
      this.quiet = 4;
    }
    if (this.quiet > 0) this.quiet--;
    else if (smallest < this.shownUnder) this.shownAt = now;
    const hidden = !(now - this.shownAt <= this.staleMs);
    if (hidden !== this.hidden) {
      this.hidden = hidden;
      if (hidden) {
        // The refresh stopped showing (an overload, or a throttle that just started): ask
        // again, as soon as the probe interval allows. Not where a probe has answered since it showed.
        if (!(this.lastProbe > this.shownAt)) this.probed = Number.POSITIVE_INFINITY;
        this.probeWait = this.probeIntervalMs;
        // (On GPU samples at once: the timer has long told of an overload, which waits for this alone.)
        this.nextProbe = Number.isNaN(this.lastProbe) || this.source === 'gpu' ? 0 : this.lastProbe + this.probeIntervalMs;
      } else if (this.throttled) {
        // It shows again: the throttle is over, and the intervals drawn at its cadence do not
        // judge the display's.
        this.throttled = false;
        if (this.interval < this.crawlMs) this.sink?.restart();
      }
    }
    const period = this.refresh.periodMs;
    if (period < this.lowest) this.lowest = period;
  }

  /**
   * Whether to leave the callback at `now` undrawn, to probe the display's refresh (call it
   * after {@link tick}; on yes, skip the frame's clock and draw). Only on the interval source, or
   * where the sink asks for it, after the run's warm-up, where the refresh is ambiguous or
   * unknown, and at most once per probe interval (on GPU samples, each time it stops showing).
   * Never while the engine is frozen: the caller keeps those frames.
   */
  probe(now: number): boolean {
    if (this.sink === null || !Number.isNaN(this.probeAt)) return false;
    const gpu = this.source === 'gpu';
    if (gpu && this.sink.asksRefresh !== true) return false;
    if (!(now - this.runFrom >= this.warmupMs) || now < this.nextProbe) return false;
    const unasked = gpu && this.probed === Number.POSITIVE_INFINITY;
    if (this.refreshMs < (unasked ? SLOW_REFRESH_MS : this.throttleMs)) return false;
    this.probeAt = now;
    this.lastProbe = now;
    // The next drawn frame's interval would span the undrawn callback.
    this.last = Number.NaN;
    return true;
  }

  /**
   * The display's refresh period (ms) for this run: its lowest estimate, or a probe's, while
   * the refresh shows; once it stops, NaN until a probe answers, then the period that probe
   * found, or the throttle's cadence. NaN while unknown.
   */
  get refreshMs(): number {
    if (this.hidden) {
      if (this.probed === Number.POSITIVE_INFINITY) return Number.NaN;
      if (this.throttled) return this.probed;
    }
    const period = this.probed < this.lowest ? this.probed : this.lowest;
    return period === Number.POSITIVE_INFINITY ? Number.NaN : period;
  }

  /**
   * A frame of the loop is drawn now (call it before the draw, with the frame's rAF
   * timestamp). It hands out the interval since the last drawn frame, as the frame's time on the
   * interval source, else beside the GPU's. Where pictures are held for whole refreshes,
   * `heldMs`, that is the period to judge it by. `dueMs` is handed on beside the GPU's.
   */
  frame(now: number, heldMs = 0, dueMs = 0): void {
    this.now = now;
    if (this.sink && this.source === 'gpu' && ++this.sinceGpu > this.starvedFrames) {
      this.starved = true;
      // A change of source: the refresh estimate starts over with the intervals.
      this.newEstimate();
    }
    if (!Number.isNaN(this.last)) {
      this.interval = now - this.last;
      const refreshMs = Math.max(this.refreshMs, heldMs);
      if (this.source === 'raf') this.sink?.frameTime(this.interval, 'raf', now, refreshMs);
      else this.sink?.interval?.(this.interval, now, refreshMs, dueMs);
    }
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

  /** The value (ms) a callback must stay under to show the display's refresh. */
  private get shownUnder(): number {
    if (this.source !== 'gpu') return this.throttleMs;
    return Math.min(this.throttleMs, this.throttled ? this.probed / AUTO_QUALITY_LATE_FRAME : this.lowest * AUTO_QUALITY_LATE_FRAME);
  }

  private newRun(): void {
    this.last = Number.NaN;
    this.runFrom = Number.NaN;
    this.probeAt = Number.NaN;
    this.newEstimate();
    this.starved = false;
    this.sinceGpu = 0;
    this.timer.discardPending();
  }

  /** A new refresh estimate: from the next callbacks only (another preset, source or run paces them). */
  private newEstimate(): void {
    this.refresh.reset();
    this.lowest = Number.POSITIVE_INFINITY;
    this.probed = Number.POSITIVE_INFINITY;
    this.shownAt = Number.NaN;
    this.hidden = true;
    this.throttled = false;
    this.quiet = 0;
    this.lastProbe = Number.NaN;
    this.nextProbe = 0;
    this.probeWait = this.probeIntervalMs;
  }

  private readonly onGpuSample = (ms: number): void => {
    if (this.starved) return;
    this.sinceGpu = 0;
    this.sink?.frameTime(ms, 'gpu', this.now, Number.NaN);
  };
}
