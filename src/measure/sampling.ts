import { AUTO_QUALITY_LATE_FRAME } from '../config';
import { selectQuantile } from '../render/autoQuality';

// Timing frames one at a time, and the statistics over them. No Three.js and no DOM: the tests
// feed it made-up timers.
//
// A frame is drawn, waited for, and only then the next is drawn. That keeps the GPU busy, so a
// laptop's stays at its working clock, and never has two frames overlapping on it: on a tiled GPU
// (Apple's) the next frame's vertices run beside this one's pixels, and each would count the other.
//
// Within one frame that can still happen: Chrome's Metal backend (ANGLE) adds up the times of the
// command buffers a frame was cut into, overlaps and all, so a heavy frame's query can read higher
// than the whole frame took (#263). So each held frame is timed by the clock too, from its start
// until its result was in: the GPU never needed longer than that.

/** Where held frames' times come from: the GPU's timer queries, or the CPU's clock up to a read-back. */
export type HeldSource = 'gpu' | 'cpu';

/** How many frames to leave out, and how many to time. */
export interface SampleSpec {
  /** Leave out at least this many frames and this long (ms) after a change, counted from the last program made. */
  readonly warmFrames: number;
  readonly warmMs: number;
  /** Then time at least this many frames for at least this long (ms), but stop after `maxMs`. */
  readonly frames: number;
  readonly ms: number;
  readonly maxMs: number;
}

/**
 * Says which frames count after a switch: none until `warmFrames` frames and `warmMs` have passed
 * since the last frame that made a program or was otherwise `busy`.
 */
export class Settling {
  private readonly spec: Pick<SampleSpec, 'warmFrames' | 'warmMs'>;
  private frames = 0;
  private from: number;
  private programs = Number.NaN;

  constructor(spec: Pick<SampleSpec, 'warmFrames' | 'warmMs'>, now: number) {
    this.spec = spec;
    this.from = now;
  }

  /** A frame was drawn by `now`, with this many programs live after it: whether it counts. */
  frame(now: number, programs: number, busy = false): boolean {
    const settled = this.frames >= this.spec.warmFrames && now - this.from >= this.spec.warmMs;
    if (busy || programs !== this.programs) {
      this.programs = programs;
      this.frames = 0;
      this.from = now;
      return false;
    }
    this.frames++;
    return settled;
  }
}

/** The browser's timer-query extension (EXT_disjoint_timer_query_webgl2). */
interface TimerQueryExt {
  readonly TIME_ELAPSED_EXT: GLenum;
  readonly GPU_DISJOINT_EXT: GLenum;
}

export interface FrameTimerOptions {
  readonly now: () => number;
  /** Resolves in a new task: a query's result never arrives within the task that drew the frame. */
  readonly nextTask: () => Promise<void>;
  /** Called after every task: throws where the step was interrupted. */
  readonly check: () => void;
  /** Give a query up after this long (ms). */
  readonly timeoutMs: number;
}

/** Times one frame at a time, by a timer query where the browser has them. */
export class FrameTimer {
  private readonly gl: WebGL2RenderingContext;
  private readonly options: FrameTimerOptions;
  private ext: TimerQueryExt | null;
  private query: WebGLQuery | null = null;
  private readonly pixel = new Uint8Array(4);

  constructor(gl: WebGL2RenderingContext, options: FrameTimerOptions) {
    this.gl = gl;
    this.options = options;
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQueryExt | null;
  }

  get source(): HeldSource {
    return this.ext ? 'gpu' : 'cpu';
  }

  /** Try the queries on a few frames; without one good result, measure by the CPU from now on. */
  async probe(draw: () => void, tries = 4): Promise<HeldSource> {
    for (let i = 0; i < tries && this.ext; i++) if ((await this.time(draw)) !== null) return 'gpu';
    this.ext = null;
    return 'cpu';
  }

  /**
   * Draw a frame and wait for it: its time (ms), or null when it can't be trusted (a disjoint
   * event, no result in time, or an empty one).
   */
  async time(draw: () => void): Promise<number | null> {
    const { gl, ext, options } = this;
    const start = options.now();
    if (!ext) {
      draw();
      // Reading one pixel back waits for the whole frame.
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pixel);
      const ms = options.now() - start;
      await options.nextTask();
      options.check();
      return ms;
    }
    const query = (this.query ??= gl.createQuery());
    // Reading the flag clears it: a disjoint event before this frame is not its concern.
    gl.getParameter(ext.GPU_DISJOINT_EXT);
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
    draw();
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    gl.flush();
    let arrived = false;
    try {
      while (!arrived && options.now() - start < options.timeoutMs) {
        await options.nextTask();
        options.check();
        arrived = gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE) as boolean;
      }
    } finally {
      // An unread query would hand its late result to a later frame: start with a new one.
      if (!arrived) {
        gl.deleteQuery(query);
        this.query = null;
      }
    }
    if (!arrived || gl.getParameter(ext.GPU_DISJOINT_EXT)) return null;
    const ms = (gl.getQueryParameter(query, gl.QUERY_RESULT) as number) / 1e6;
    return ms > 0 ? ms : null;
  }
}

/** Where frames come from: a timer, and what tells whether the renderer has settled. */
export interface FrameSource {
  /** Draw and time a frame: ms, or null when it can't be trusted. */
  time(): Promise<number | null>;
  /** Programs live after the last frame. */
  programs(): number;
  /** Whether work that isn't part of a steady frame is under way (the sky light's capture). */
  busy(): boolean;
  now(): number;
}

/** What was timed: each frame's time by the timer and by the clock (ms), in step. */
export interface Samples {
  readonly times: readonly number[];
  readonly walls: readonly number[];
}

/** Time frames as `spec` says: the settled ones. */
export async function sampleFrames(frames: FrameSource, spec: SampleSpec): Promise<Samples> {
  const settling = new Settling(spec, frames.now());
  const times: number[] = [];
  const walls: number[] = [];
  let from = Number.NaN;
  for (;;) {
    const before = frames.now();
    const ms = await frames.time();
    const now = frames.now();
    if (settling.frame(now, frames.programs(), frames.busy())) {
      if (Number.isNaN(from)) from = before;
      if (ms !== null) {
        times.push(ms);
        walls.push(now - before);
      }
    }
    const taken = now - from;
    if ((times.length >= spec.frames && taken >= spec.ms) || taken >= spec.maxMs) return { times, walls };
  }
}

/**
 * The cost (ms) of something that can be switched off: over `rounds` pairs of blocks of frames,
 * each pair's median with it less its median without. The pairs run with, without, without, with,
 * and so on, so that a clock that drifts one way favours neither side. `set` switches it, and it
 * ends on. A round that timed nothing on a side is left out. By the timer and by the clock.
 */
export async function pairedCosts(
  frames: FrameSource,
  spec: SampleSpec,
  rounds: number,
  set: (on: boolean) => void,
): Promise<Samples> {
  const times: number[] = [];
  const walls: number[] = [];
  let state = true;
  const block = async (on: boolean): Promise<{ time: number; wall: number }> => {
    if (on !== state) {
      state = on;
      set(on);
    }
    const samples = await sampleFrames(frames, spec);
    return { time: quantile(samples.times, 0.5), wall: quantile(samples.walls, 0.5) };
  };
  try {
    for (let round = 0; round < rounds; round++) {
      const first = round % 2 === 0;
      const a = await block(first);
      const b = await block(!first);
      const [on, off] = first ? [a, b] : [b, a];
      if (Number.isNaN(on.time - off.time)) continue;
      times.push(on.time - off.time);
      walls.push(on.wall - off.wall);
    }
  } finally {
    if (!state) set(true);
  }
  return { times, walls };
}

/** The `q` quantile (nearest rank), or NaN of nothing. */
export function quantile(values: readonly number[], q: number): number {
  return values.length === 0 ? Number.NaN : selectQuantile(Float64Array.from(values), values.length, q);
}

export interface Summary {
  readonly p50: number;
  readonly p90: number;
  readonly samples: number;
}

export function summarize(values: readonly number[]): Summary {
  return { p50: quantile(values, 0.5), p90: quantile(values, 0.9), samples: values.length };
}

/** A pass's cost: the median of its rounds, with the lowest and highest. */
export interface Cost {
  readonly median: number;
  readonly low: number;
  readonly high: number;
  readonly rounds: number;
}

export function summarizeCosts(costs: readonly number[]): Cost {
  return { median: quantile(costs, 0.5), low: quantile(costs, 0), high: quantile(costs, 1), rounds: costs.length };
}

/** How evenly a ride's frames came: from the intervals (ms) between drawn frames. */
export interface Pace {
  readonly fps: number;
  readonly frames: number;
  /** Frames that came late: over AUTO_QUALITY_LATE_FRAME slots after the last, as auto takes it. */
  readonly late: number;
  readonly longest: number;
  /** Times a late frame followed one on time, or the other way round: an even 30 fps has none, an uneven one many. */
  readonly changes: number;
}

export function summarizePace(intervals: readonly number[], slotMs: number): Pace {
  const total = intervals.reduce((sum, ms) => sum + ms, 0);
  const late = intervals.map((ms) => ms > AUTO_QUALITY_LATE_FRAME * slotMs);
  return {
    fps: total > 0 ? (intervals.length * 1000) / total : Number.NaN,
    frames: intervals.length,
    late: late.filter(Boolean).length,
    longest: quantile(intervals, 1),
    changes: late.filter((is, i) => i > 0 && is !== late[i - 1]).length,
  };
}
