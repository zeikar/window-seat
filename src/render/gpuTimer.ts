/**
 * Frame-time measurement for the `?gpu` overlay.
 *
 * With `EXT_disjoint_timer_query_webgl2` each frame's GPU time is read from a small ring of
 * timer queries (results arrive a few frames late). Without it, the CPU time spent in the
 * frame's update and draw calls is used as an estimate. Everything is allocated up front;
 * `begin`/`end` allocate nothing.
 */

export type FrameTimeSource = 'gpu' | 'cpu';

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
      else this.samples.push(ns / 1e6);
    }
  }
}
