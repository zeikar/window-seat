import {
  AUTO_QUALITY_CRAWL_MS,
  AUTO_QUALITY_GPU_BUDGET_MS,
  AUTO_QUALITY_LATE_CLIP_SLOTS,
  AUTO_QUALITY_LATE_EVEN,
  AUTO_QUALITY_LATE_FRAME,
  AUTO_QUALITY_LATE_FULL_SHARE,
  AUTO_QUALITY_LATE_PARTS,
  AUTO_QUALITY_LATE_PART_SHARE,
  AUTO_QUALITY_LATE_RELIEF,
  AUTO_QUALITY_LATE_SHARE,
  AUTO_QUALITY_MIN_SAMPLES,
  AUTO_QUALITY_OVERLOAD_MS,
  AUTO_QUALITY_QUANTILE,
  AUTO_QUALITY_RAF_CLIP_SLOTS,
  AUTO_QUALITY_RAF_SLOW,
  AUTO_QUALITY_RAF_WINDOW_MS,
  AUTO_QUALITY_REFRESH_FLOOR_MS,
  AUTO_QUALITY_REFRESH_MIN_VALUES,
  AUTO_QUALITY_REFRESH_QUANTILE,
  AUTO_QUALITY_ROOM_LOSS,
  AUTO_QUALITY_STABLE_MS,
  AUTO_QUALITY_STEP_UP_MS,
  AUTO_QUALITY_STRICT,
  AUTO_QUALITY_THROTTLE_MS,
  AUTO_QUALITY_WARMUP_MS,
  AUTO_QUALITY_WINDOW,
  FPS_CAP,
} from '../config';
import type { FrameSampleSource } from './gpuTimer';
import type { QualityPreset } from './quality';

// Auto quality (#49; PLAN §6, "Quality presets and budgets"): picks the preset `auto` resolves
// to from measured frame times. Pure: no DOM, no renderer, no clock of its own (every sample
// carries its timestamp), so tests feed it synthetic series. The frame callback feeds it, so
// sampling and deciding allocate nothing: the window is a preallocated ring, and its p90 is
// selected in place in a preallocated scratch copy.
//
// - Frame times are GPU timer-query samples where the browser has them (and they keep up),
//   else the interval between drawn frames (FrameSampleSource, gpuTimer.ts's FrameTimeFeed).
//   Each source is measured its own way, so a change of source starts the window afresh:
//   - GPU: the p90 of the window against the preset's budget (AUTO_QUALITY_GPU_BUDGET_MS), and,
//     as some timers over-read, a step down needs the frames to come late too (#317;
//     AutoQualityPolicy's steadilyLate and strain): the feed hands their intervals along (interval()).
//   - Intervals: the rate achieved, i.e. the window's mean interval (each clipped at a few
//     slots, over its last AUTO_QUALITY_RAF_WINDOW_MS) against the slot the display allows,
//     max(1000 / FPS_CAP, its refresh period, the refreshes a picture is held for), times
//     AUTO_QUALITY_RAF_SLOW. Not the p90: the cap's grid draws unevenly where the refresh
//     is not a multiple of 60 Hz, but averages its slot. Under a fixed cadence of
//     AUTO_QUALITY_THROTTLE_MS or more, or with the refresh unknown (the feed hands out NaN
//     where it stops showing in the callbacks), the intervals cannot tell a browser's
//     power-saving throttle from a steady overload, so they do not step down; the feed probes
//     the display (one callback left undrawn) and, where it finds a faster refresh, hands that
//     out. A step-down timer already running keeps running meanwhile.
// - The first AUTO_QUALITY_WARMUP_MS after load, a switch or a restart of the loop are
//   ignored, while shaders compile.
// - Step down when the measure stays over budget for AUTO_QUALITY_OVERLOAD_MS; on GPU samples,
//   once the frames of that time were late as well, or, over budget for longer, once late stretches
//   come to as much. Over budget with every frame in time, auto stays; late within it (the CPU's
//   doing), too. On High and Ultra, which auto went up to, a few late frames are enough (AUTO_QUALITY_STRICT).
// - Step up at most once, after AUTO_QUALITY_STABLE_MS in all under the next preset's own limit
//   (AUTO_QUALITY_STEP_UP_MS), time over it taken off (AUTO_QUALITY_ROOM_LOSS, #372: some timers swing),
//   with the frames in time (#326: late ones on a light GPU are the CPU's doing and start the count
//   again, and unknown it waits), and only on GPU samples (the cap hides any headroom from the
//   intervals). Never after a step down, so it never oscillates, and never to the ceiling (the preset
//   auto stepped down from on an earlier visit) or above.

/** The presets auto steps between, lowest first: render/quality.ts's QUALITY_PRESET_NAMES (a test checks). */
export const AUTO_LADDER: readonly QualityPreset[] = ['low', 'medium', 'high', 'ultra'];

/** Where the policy is, for the debug handle and the tests. */
export type AutoQualityPhase =
  /** Ignoring frames after load, a switch or a restart. */
  | 'warmup'
  /** Reading frames: within budget, over it but in time, too few of them yet, or nothing they could decide. */
  | 'measuring'
  /** Over budget; a step down follows if it stays so. */
  | 'overloaded'
  /** With the headroom for the next preset up; a step up follows once it has had it for long enough, its frames in time. */
  | 'headroom'
  /** A switch is decided and waits to be put in force (outside the frame callback). */
  | 'switching';

export interface AutoQualityTuning {
  /** p90 GPU frame-time budget (ms) per preset; a preset with none is never stepped down from. */
  readonly gpuBudgetMs: Readonly<Partial<Record<QualityPreset, number>>>;
  /** The fps cap's slot (ms): the shortest mean frame interval there is. */
  readonly capSlotMs: number;
  /** Over the expected slot, the mean interval ratio that is an overload. */
  readonly rafSlow: number;
  /** The most slots one interval counts for in the mean. */
  readonly rafClipSlots: number;
  /** On GPU samples a step down needs more than this share of the display's slots without a frame, over the last `overloadMs`... */
  readonly lateShare: number;
  /** ...and in each of this many equal parts of it... */
  readonly lateParts: number;
  /** ...more than this. */
  readonly latePartShare: number;
  /** Past that time, late parts are counted: each with more than `lateShare` by its share of this, one at most... */
  readonly lateFullShare: number;
  /** ...and each in time takes this off. The count steps down at `lateParts`. */
  readonly lateRelief: number;
  /** The presets on which any part with a late frame counts in full. */
  readonly strict: readonly string[];
  /** The most slots one frame counts for there. */
  readonly lateClipSlots: number;
  /** Where frames are due every slot: the fewest slots after the last that is late. */
  readonly lateFrame: number;
  /** The refresh period, over the cap's slot, from which frames are due every slot (under it, they come unevenly). */
  readonly lateEven: number;
  /** How far back (ms) the mean interval reaches, within the window and never under `minSamples` frames. */
  readonly rafWindowMs: number;
  /** A refresh period (ms) at or above this is ambiguous (a throttle, or a steady overload): no step down on intervals. */
  readonly throttleMs: number;
  /** Where every recent interval (ms) is this long, it is an overload, whatever the refresh. */
  readonly crawlMs: number;
  /** Frames in the window. */
  readonly window: number;
  /** The fewest frames a decision is read from. */
  readonly minSamples: number;
  readonly quantile: number;
  readonly warmupMs: number;
  readonly overloadMs: number;
  /** The time with room to step up (ms) that a step up takes... */
  readonly stableMs: number;
  /** ...less this much for each ms over the limit. */
  readonly roomLoss: number;
  /** What the p90 GPU frame time (ms) must stay under to step up, by the preset stepped up to; to one with none it never steps up. */
  readonly stepUpMs: Readonly<Partial<Record<QualityPreset, number>>>;
}

/** The tuning config.ts sets. */
export const AUTO_QUALITY_TUNING: AutoQualityTuning = {
  gpuBudgetMs: AUTO_QUALITY_GPU_BUDGET_MS,
  capSlotMs: 1000 / FPS_CAP,
  rafSlow: AUTO_QUALITY_RAF_SLOW,
  rafClipSlots: AUTO_QUALITY_RAF_CLIP_SLOTS,
  lateShare: AUTO_QUALITY_LATE_SHARE,
  lateParts: AUTO_QUALITY_LATE_PARTS,
  latePartShare: AUTO_QUALITY_LATE_PART_SHARE,
  lateFullShare: AUTO_QUALITY_LATE_FULL_SHARE,
  lateRelief: AUTO_QUALITY_LATE_RELIEF,
  strict: AUTO_QUALITY_STRICT,
  lateClipSlots: AUTO_QUALITY_LATE_CLIP_SLOTS,
  lateFrame: AUTO_QUALITY_LATE_FRAME,
  lateEven: AUTO_QUALITY_LATE_EVEN,
  rafWindowMs: AUTO_QUALITY_RAF_WINDOW_MS,
  throttleMs: AUTO_QUALITY_THROTTLE_MS,
  crawlMs: AUTO_QUALITY_CRAWL_MS,
  window: AUTO_QUALITY_WINDOW,
  minSamples: AUTO_QUALITY_MIN_SAMPLES,
  quantile: AUTO_QUALITY_QUANTILE,
  warmupMs: AUTO_QUALITY_WARMUP_MS,
  overloadMs: AUTO_QUALITY_OVERLOAD_MS,
  stableMs: AUTO_QUALITY_STABLE_MS,
  roomLoss: AUTO_QUALITY_ROOM_LOSS,
  stepUpMs: AUTO_QUALITY_STEP_UP_MS,
};

/** The room auto has had to step up from the preset in force; all 0 where it can't. */
export interface AutoQualityRoom {
  /** The time counted (ms) towards AUTO_QUALITY_STABLE_MS; under 0 where more was taken off. */
  readonly ms: number;
  /** The most it came to on this preset... */
  readonly bestMs: number;
  /** ...and what has taken from it since: the highest measure at or over the limit (ms; 0 for none)... */
  readonly overMs: number;
  /** ...and whether frames came late. */
  readonly late: boolean;
}

/** A snapshot of the policy (allocated on read: for the debug handle, never per frame). */
export interface AutoQualityStatus {
  /** The preset auto resolves to. */
  readonly preset: QualityPreset;
  readonly phase: AutoQualityPhase;
  /** The decided switch waiting to be put in force, or null. */
  readonly pending: QualityPreset | null;
  /** Where the last frame time came from; null before the first. */
  readonly source: FrameSampleSource | null;
  /** The last measure (ms): the p90 GPU time, or the clipped mean interval; 0 before a decision could be read. */
  readonly measured: number;
  /** The budget it was held to (ms); Infinity where it cannot step down. */
  readonly budget: number;
  /**
   * On GPU time, how late the frames come: the share of the display's slots without one over the
   * last AUTO_QUALITY_OVERLOAD_MS. NaN when unknown, or on intervals.
   */
  readonly late: number;
  readonly room: AutoQualityRoom;
  /** The display's refresh period (ms) the last interval came with; NaN when unknown. */
  readonly refreshMs: number;
  /** Frames in the window. */
  readonly samples: number;
  readonly steppedDown: boolean;
  readonly steppedUp: boolean;
  /** Auto never steps up to this preset or above (it stepped down from it on an earlier visit); null for none. */
  readonly ceiling: QualityPreset | null;
}

/**
 * The `q` quantile (nearest rank) of the first `n` values of `a`, found by quickselect: it
 * reorders those values in place and allocates nothing. `n` must be at least 1.
 */
export function selectQuantile(a: Float64Array, n: number, q: number): number {
  const k = Math.min(n - 1, Math.max(0, Math.ceil(q * n) - 1));
  let lo = 0;
  let hi = n - 1;
  while (hi > lo) {
    // Median-of-three pivot, so sorted and constant windows stay linear.
    const mid = (lo + hi) >>> 1;
    if (at(a, mid) < at(a, lo)) swap(a, lo, mid);
    if (at(a, hi) < at(a, lo)) swap(a, lo, hi);
    if (at(a, hi) < at(a, mid)) swap(a, mid, hi);
    const pivot = at(a, mid);
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (at(a, i) < pivot) i++;
      while (at(a, j) > pivot) j--;
      if (i <= j) {
        swap(a, i, j);
        i++;
        j--;
      }
    }
    // [lo, j] ≤ pivot ≤ [i, hi], and anything between equals the pivot.
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else return at(a, k);
  }
  return at(a, k);
}

function at(a: Float64Array, i: number): number {
  return a[i] as number;
}

function swap(a: Float64Array, i: number, j: number): void {
  const t = at(a, i);
  a[i] = at(a, j);
  a[j] = t;
}

/**
 * The display's refresh period, estimated from rAF callback timestamps (every callback, the
 * refreshes the fps cap skips included). Timestamps fall on refreshes, so the period is about
 * the shortest callback interval, and, where frames run late by whole refreshes, the
 * difference between two consecutive intervals. It is a low quantile of both (values under a
 * jitter floor dropped), so one stray value does not move it. A fixed cadence (a 30 fps
 * throttle) gives intervals all alike and no differences: its period is the cadence. Pure and
 * preallocated; {@link tick} allocates nothing.
 */
export class RefreshEstimator {
  private readonly values: Float64Array;
  private readonly scratch: Float64Array;
  private index = 0;
  private count = 0;
  private last = Number.NaN;
  private lastInterval = Number.NaN;
  private readonly floorMs: number;
  private readonly minValues: number;
  private readonly quantile: number;

  constructor(
    options: { size?: number; floorMs?: number; minValues?: number; quantile?: number } = {},
  ) {
    const size = options.size ?? AUTO_QUALITY_WINDOW;
    this.values = new Float64Array(size);
    this.scratch = new Float64Array(size);
    this.floorMs = options.floorMs ?? AUTO_QUALITY_REFRESH_FLOOR_MS;
    this.minValues = options.minValues ?? AUTO_QUALITY_REFRESH_MIN_VALUES;
    this.quantile = options.quantile ?? AUTO_QUALITY_REFRESH_QUANTILE;
  }

  /**
   * One rAF callback's timestamp (ms). Returns the smallest value it took in (an interval or
   * a difference; Infinity for none): a hint of the refresh period from this callback alone.
   */
  tick(now: number): number {
    let smallest = Number.POSITIVE_INFINITY;
    if (!Number.isNaN(this.last)) {
      const interval = now - this.last;
      if (interval >= this.floorMs) {
        this.push(interval);
        smallest = interval;
      }
      if (!Number.isNaN(this.lastInterval)) {
        const step = Math.abs(interval - this.lastInterval);
        if (step >= this.floorMs) {
          this.push(step);
          if (step < smallest) smallest = step;
        }
      }
      this.lastInterval = interval;
    }
    this.last = now;
    return smallest;
  }

  /** The callbacks stopped (pause, a hidden page): the next interval would span the stop. */
  gap(): void {
    this.last = Number.NaN;
    this.lastInterval = Number.NaN;
  }

  /** Forget every value: a new estimate from the next callbacks on. */
  reset(): void {
    this.gap();
    this.index = 0;
    this.count = 0;
  }

  /** The refresh period (ms), or NaN with too few callbacks yet. Allocates nothing. */
  get periodMs(): number {
    if (this.count < this.minValues) return Number.NaN;
    this.scratch.set(this.values);
    return selectQuantile(this.scratch, this.count, this.quantile);
  }

  private push(value: number): void {
    this.values[this.index] = value;
    this.index = (this.index + 1) % this.values.length;
    if (this.count < this.values.length) this.count++;
  }
}

/**
 * The auto-quality policy: feed it every frame time ({@link sample}); when it returns a preset,
 * put that preset in force outside the frame callback and then call {@link commit} (or
 * {@link cancel} if auto was turned off meanwhile). It starts on the preset given, under the
 * ceiling given, and keeps its step-up and step-down history for its whole life: one session.
 */
export class AutoQualityPolicy {
  private readonly tuning: AutoQualityTuning;
  /** The last `window` frame times, a ring. */
  private readonly ring: Float64Array;
  /** The ring copied for the in-place p90 selection. */
  private readonly scratch: Float64Array;
  /** On GPU samples: the last `window` intervals between drawn frames, a ring. */
  private readonly pace: Float64Array;
  private paceIndex = 0;
  private paceCount = 0;
  private index = 0;
  private count = 0;
  private current: QualityPreset;
  private readonly ceilingPreset: QualityPreset | null;
  private target: QualityPreset | null = null;
  /** The source the pending switch was decided on. */
  private targetSource: FrameSampleSource | null = null;
  /** Timestamp the warm-up started at; NaN starts it at the next frame. */
  private warmupFrom = Number.NaN;
  /** Since when the measure has been over budget (NaN: it is not). */
  private overSince = Number.NaN;
  /** The GPU's measure has been over budget with frames not steadily late: the strain decides from then on. */
  private settled = false;
  /** The late parts counted while the GPU's measure was over budget, less the relief of those in time (AUTO_QUALITY_LATE_FULL_SHARE). */
  private strain = 0;
  /** The parts with a late frame, by how long a picture is due to be shown for, less the same relief; at most `lateParts`. */
  private stutter = 0;
  /** The part being counted: its time (ms), its frames, those late for {@link stutter}, the slots its late ones left empty and its time in slots. */
  private partMs = 0;
  private partFrames = 0;
  private partLate = 0;
  private partMissed = 0;
  private partSlots = 0;
  /** The last known refresh period (ms) the parts were judged by; NaN before one. */
  private strainRefresh = Number.NaN;
  /** Whether each part {@link lateness} last read was late. */
  private steadilyLate = false;
  /** The time (ms) with room to step up, less what the time without it took off (countRoom); when it was last counted; and, for {@link status}, its best and what came after. */
  private room = 0;
  private roomAt = Number.NaN;
  private roomBest = 0;
  private roomOver = 0;
  private roomLate = false;
  private down = false;
  private up = false;
  private lastSource: FrameSampleSource | null = null;
  private lastMeasured = 0;
  /** The shortest of the intervals last measured (ms). */
  private shortest = 0;
  private lastBudget = Number.POSITIVE_INFINITY;
  private lastRefresh = Number.NaN;
  private state: AutoQualityPhase = 'warmup';

  constructor(start: QualityPreset, options: { tuning?: AutoQualityTuning; ceiling?: QualityPreset | null } = {}) {
    const tuning = options.tuning ?? AUTO_QUALITY_TUNING;
    if (!(tuning.window >= 1) || !(tuning.minSamples >= 1)) throw new RangeError('auto quality needs a window of at least one frame');
    this.tuning = tuning;
    this.current = start;
    this.ceilingPreset = options.ceiling ?? null;
    this.ring = new Float64Array(tuning.window);
    this.scratch = new Float64Array(tuning.window);
    this.pace = new Float64Array(tuning.window);
  }

  /** The preset auto resolves to (until a pending switch is committed). */
  get preset(): QualityPreset {
    return this.current;
  }

  /** The decided switch waiting to be put in force, or null. */
  get pending(): QualityPreset | null {
    return this.target;
  }

  /** The source the pending switch was decided on, or null. */
  get pendingSource(): FrameSampleSource | null {
    return this.targetSource;
  }

  /** Auto never steps up to this preset or above; null for no ceiling. */
  get ceiling(): QualityPreset | null {
    return this.ceilingPreset;
  }

  get phase(): AutoQualityPhase {
    return this.state;
  }

  /** Whether auto has stepped down this session (step-ups are locked out from then on). */
  get steppedDown(): boolean {
    return this.down;
  }

  /** Whether auto has used its one step up this session. */
  get steppedUp(): boolean {
    return this.up;
  }

  /**
   * Whether the display's refresh decides something on GPU samples: the timer is over its budget, or
   * has had the room to step up for half its time (sooner, a page that stutters would give frames up
   * again and again), and only the refresh tells whether the frames come late (FrameTimeFeed probes for
   * it then).
   */
  get asksRefresh(): boolean {
    return this.lastSource === 'gpu' && (!Number.isNaN(this.overSince) || this.room >= this.tuning.stableMs / 2);
  }

  /**
   * On GPU samples, the interval (ms) from the last drawn frame to the one at `now`, with the
   * display's refresh period as in {@link sample} and how long a picture is due to be shown for (ms; 0
   * for unknown, or uneven): whether the frames come late. Call it before that frame's samples. It
   * decides nothing itself, and allocates nothing.
   */
  interval(ms: number, now: number, refreshMs: number, dueMs = 0): void {
    // Not while a switch waits: its reading stands. The warm-up is the samples'.
    if (this.target !== null || !(ms >= 0) || !(now - this.warmupFrom >= this.tuning.warmupMs)) return;
    this.lastRefresh = refreshMs;
    this.pace[this.paceIndex] = ms;
    this.paceIndex = (this.paceIndex + 1) % this.pace.length;
    if (this.paceCount < this.pace.length) this.paceCount++;
    this.addStrain(ms, refreshMs, dueMs);
  }

  /**
   * One frame time (ms) from `source`, at `now` (ms, any monotonic clock); for an interval,
   * with the display's refresh period (ms; NaN when unknown, see {@link RefreshEstimator}).
   * Returns the preset to switch to when this frame decides a switch, else null. Allocates
   * nothing.
   */
  sample(ms: number, source: FrameSampleSource, now: number, refreshMs = Number.NaN): QualityPreset | null {
    if (this.target !== null) return null;
    if (!(ms >= 0) || !Number.isFinite(ms)) return null;
    if (source !== this.lastSource) {
      // GPU time and frame intervals are measured differently: a window holds only one of them.
      if (this.lastSource !== null) this.clearWindow();
      this.lastSource = source;
    }
    if (source === 'raf') this.lastRefresh = refreshMs;
    if (Number.isNaN(this.warmupFrom)) this.warmupFrom = now;
    if (now - this.warmupFrom < this.tuning.warmupMs) {
      this.state = 'warmup';
      return null;
    }

    this.ring[this.index] = ms;
    this.index = (this.index + 1) % this.ring.length;
    if (this.count < this.ring.length) this.count++;
    if (this.count < this.tuning.minSamples) {
      this.state = 'measuring';
      return null;
    }
    const measured = this.measure(source, refreshMs);
    this.lastMeasured = measured;

    const rung = AUTO_LADDER.indexOf(this.current);
    const lower = rung > 0 ? AUTO_LADDER[rung - 1] : undefined;
    const budget = lower === undefined ? Number.POSITIVE_INFINITY : this.budget(this.current, source, refreshMs);
    this.lastBudget = budget;

    const higher = AUTO_LADDER[rung + 1];
    const upLimit = this.stepUpLimit(higher, source);
    const upLate = upLimit > 0 ? this.lateness() : Number.NaN;
    // The GPU has room and the frames come late all the same: the CPU's doing, which a step up would not better.
    const inTime = !(upLate > this.tuning.lateShare) && this.stutter < this.tuning.lateParts / 2;
    if (upLimit > 0) this.countRoom(measured, upLimit, inTime, now);

    if (measured > budget && lower !== undefined) {
      if (Number.isNaN(this.overSince)) {
        this.overSince = now;
        this.settled = false;
        // (Late within budget was the CPU's doing. Elsewhere the count only holds back a step up, and stays.)
        if (this.tuning.strict.includes(this.current)) {
          this.stutter = 0;
          this.room = Math.min(0, this.room);
        }
      }
      if (now - this.overSince < this.tuning.overloadMs) {
        this.state = 'overloaded';
        return null;
      }
      if (source === 'gpu') {
        // The timer may over-read: only frames that come late too tell of an overload. Unknown,
        // it waits, as intervals do (the feed probes the display meanwhile).
        const late = this.lateness();
        if (Number.isNaN(late)) {
          this.state = 'overloaded';
          return null;
        }
        // Late right through since the timer read over budget: it steps down now. A timer over it
        // for a whole ride leaves the frames alone to decide, and enough stray ones would meet some
        // day: once not steadily late, only the strain tells.
        if (!this.steadilyLate || late <= this.tuning.lateShare) this.settled = true;
        const strain = this.tuning.strict.includes(this.current) ? Math.max(this.strain, this.stutter) : this.strain;
        if (this.settled && strain < this.tuning.lateParts) {
          this.state = strain > 0 ? 'overloaded' : 'measuring';
          return null;
        }
      }
      return this.decide(lower, source);
    }
    if (lower !== undefined && this.ambiguous(source, refreshMs)) {
      // No budget only for want of a clear refresh period (a throttle, or an overload the
      // feed's probe has yet to tell from one): this judges nothing, so a step-down timer
      // already running keeps running through it.
      this.state = Number.isNaN(this.overSince) ? 'measuring' : 'overloaded';
      return null;
    }
    this.overSince = Number.NaN;

    if (higher === undefined || !(measured < upLimit) || !inTime) {
      this.state = 'measuring';
      return null;
    }
    // Unknown how late, it waits: the feed probes the display meanwhile.
    if (this.room < this.tuning.stableMs || Number.isNaN(upLate)) {
      this.state = 'headroom';
      return null;
    }
    return this.decide(higher, source);
  }

  /** The pending switch is in force: auto is on it now, and its frames start a new warm-up. */
  commit(): void {
    const target = this.target;
    if (target === null) return;
    if (AUTO_LADDER.indexOf(target) < AUTO_LADDER.indexOf(this.current)) this.down = true;
    else this.up = true;
    this.current = target;
    this.roomBest = this.roomOver = 0;
    this.roomLate = false;
    this.target = null;
    this.targetSource = null;
    this.restart();
  }

  /** Drop the pending switch (auto was turned off before it was put in force). */
  cancel(): void {
    this.target = null;
    this.targetSource = null;
    this.restart();
  }

  /** Start over from a warm-up with an empty window: after a switch, or the loop restarting. */
  restart(): void {
    this.clearWindow();
    this.warmupFrom = Number.NaN;
    if (this.target === null) this.state = 'warmup';
  }

  /** A snapshot for the debug handle (allocates). */
  status(): AutoQualityStatus {
    return {
      preset: this.current,
      phase: this.state,
      pending: this.target,
      source: this.lastSource,
      measured: this.lastMeasured,
      budget: this.lastBudget,
      late: this.lastSource === 'gpu' ? this.lateness() : Number.NaN,
      room: { ms: this.room, bestMs: this.roomBest, overMs: this.roomOver, late: this.roomLate },
      refreshMs: this.lastRefresh,
      samples: this.count,
      steppedDown: this.down,
      steppedUp: this.up,
      ceiling: this.ceilingPreset,
    };
  }

  private clearWindow(): void {
    this.index = 0;
    this.count = 0;
    this.paceIndex = 0;
    this.paceCount = 0;
    this.settled = false;
    this.clearStrain();
    this.strainRefresh = Number.NaN;
    this.overSince = Number.NaN;
    this.room = 0;
    this.roomAt = Number.NaN;
    this.lastMeasured = 0;
    this.lastRefresh = Number.NaN;
  }

  /**
   * What the GPU's measure must stay under for a step up to `higher`; 0 where there is none: one a
   * session, never after a step down, never to the ceiling or above, and only on GPU samples (see above).
   */
  private stepUpLimit(higher: QualityPreset | undefined, source: FrameSampleSource): number {
    if (this.up || this.down || higher === undefined || source !== 'gpu') return 0;
    if (this.ceilingPreset !== null && AUTO_LADDER.indexOf(higher) >= AUTO_LADDER.indexOf(this.ceilingPreset)) return 0;
    return this.tuning.stepUpMs[higher] ?? 0;
  }

  /** The time since the last sample into the room: more of it under `limit`, less over it, and none left once frames come late. Allocates nothing. */
  private countRoom(measured: number, limit: number, inTime: boolean, now: number): void {
    const ms = Number.isNaN(this.roomAt) ? 0 : now - this.roomAt;
    this.roomAt = now;
    if (measured < limit && inTime) {
      this.room = Math.min(this.tuning.stableMs, this.room + ms);
      if (this.room < this.roomBest) return;
      this.roomBest = this.room;
      this.roomOver = 0;
      this.roomLate = false;
      return;
    }
    // (Below 0 too: a measure about the limit would else soon come to a step up by chance.)
    this.room = inTime ? Math.max(-this.tuning.stableMs / 2, this.room - this.tuning.roomLoss * ms) : Math.min(0, this.room);
    if (measured >= limit && measured > this.roomOver) this.roomOver = measured;
    if (!inTime) this.roomLate = true;
  }

  /**
   * How late the frames came on GPU samples: the share of the slots the display allows that went
   * by without one over the last `overloadMs`; and whether they came steadily late, in each part
   * of it (one of `lateParts`) more than `latePartShare` ({@link steadilyLate}). NaN with too few
   * frames for that, or the refresh unknown (but for frames so slow that they are late on any
   * display).
   */
  private lateness(): number {
    const { tuning, pace } = this;
    const refreshMs = this.lastRefresh;
    const partMs = tuning.overloadMs / tuning.lateParts;
    this.steadilyLate = true;
    let allFrames = 0;
    let allEmpty = 0;
    let shortest = Number.POSITIVE_INFINITY;
    let n = 0;
    // From the newest back.
    for (let part = 0; part < tuning.lateParts; part++) {
      let spanMs = 0;
      let frames = 0;
      let missed = 0;
      let slots = 0;
      while (spanMs < partMs) {
        // A full ring that spans less holds frames quicker than the slot.
        if (n === this.paceCount) {
          this.steadilyLate = false;
          return n === pace.length ? 0 : Number.NaN;
        }
        n++;
        const v = at(pace, (this.paceIndex - n + pace.length) % pace.length);
        spanMs += v;
        frames++;
        if (v < shortest) shortest = v;
        missed += this.missed(v, refreshMs);
        slots += this.slots(v, refreshMs);
      }
      const empty = Math.min(missed, slots - frames);
      if (empty / (frames + empty) <= tuning.latePartShare) this.steadilyLate = false;
      allFrames += frames;
      allEmpty += empty;
    }
    if (Number.isNaN(refreshMs) && shortest < tuning.crawlMs) return Number.NaN;
    return allEmpty / (allFrames + allEmpty);
  }

  /** An interval (ms) in the slots the display allows, a stall clipped. */
  private slots(ms: number, refreshMs: number): number {
    const slots = ms / this.slot(refreshMs);
    return slots < this.tuning.lateClipSlots ? slots : this.tuning.lateClipSlots;
  }

  /**
   * The slots an interval (ms) leaves without a frame. Over some frames no more are empty than the
   * slots their time holds beyond them: the cap's grid draws unevenly where the refresh is shorter
   * and does not divide its slot (at 63 Hz it skips one now and then), and leaves none empty.
   */
  private missed(ms: number, refreshMs: number): number {
    const slots = this.slots(ms, refreshMs);
    return refreshMs < this.tuning.lateEven * this.tuning.capSlotMs || slots >= this.tuning.lateFrame ? slots - 1 : 0;
  }

  /** One interval into the part being counted, and a part that is full into the strain. Allocates nothing. */
  private addStrain(ms: number, refreshMs: number, dueMs: number): void {
    const { tuning } = this;
    if (Number.isNaN(refreshMs)) {
      // Unknown: only a frame late on any display counts.
      if (ms < tuning.crawlMs) return;
    } else {
      // A slower display than the one the parts were held to, or a throttle: they said nothing.
      if (refreshMs > tuning.lateFrame * this.strainRefresh) this.clearStrain();
      this.strainRefresh = refreshMs;
    }
    this.partMs += ms;
    this.partFrames++;
    // (A throttle's cadence, or another display's, is longer than what the clock measured.)
    if (dueMs > 0 && ms > tuning.lateFrame * (refreshMs > dueMs ? refreshMs : dueMs)) this.partLate++;
    this.partMissed += this.missed(ms, refreshMs);
    this.partSlots += this.slots(ms, refreshMs);
    if (this.partMs < tuning.overloadMs / tuning.lateParts) return;
    const empty = Math.min(this.partMissed, this.partSlots - this.partFrames);
    const share = empty / (this.partFrames + empty);
    if (share <= tuning.lateShare) this.strain = Math.max(0, this.strain - tuning.lateRelief);
    // (Late within budget is the CPU's doing.)
    else if (!Number.isNaN(this.overSince)) this.strain += share < tuning.lateFullShare ? share / tuning.lateFullShare : 1;
    this.stutter = this.partLate > 0 ? Math.min(tuning.lateParts, this.stutter + 1) : Math.max(0, this.stutter - tuning.lateRelief);
    this.clearPart();
  }

  private clearStrain(): void {
    this.strain = this.stutter = 0;
    this.clearPart();
  }

  private clearPart(): void {
    this.partMs = this.partFrames = this.partLate = this.partMissed = this.partSlots = 0;
  }

  /** The window's measure: the p90 GPU time, or the mean of the latest intervals with each clipped. */
  private measure(source: FrameSampleSource, refreshMs: number): number {
    if (source === 'gpu') {
      this.scratch.set(this.ring);
      return selectQuantile(this.scratch, this.count, this.tuning.quantile);
    }
    const clip = this.tuning.rafClipSlots * this.slot(refreshMs);
    const size = this.ring.length;
    let sum = 0;
    let spanMs = 0;
    this.shortest = Number.POSITIVE_INFINITY;
    let n = 0;
    // From the newest back.
    while (n < this.count && (n < this.tuning.minSamples || spanMs < this.tuning.rafWindowMs)) {
      n++;
      const v = this.ring[(this.index - n + size) % size] as number;
      spanMs += v;
      if (v < this.shortest) this.shortest = v;
      sum += v < clip ? v : clip;
    }
    return sum / n;
  }

  /** The mean interval the display allows: the cap's slot, or the refresh period where longer. */
  private slot(refreshMs: number): number {
    return refreshMs > this.tuning.capSlotMs ? refreshMs : this.tuning.capSlotMs;
  }

  private budget(preset: QualityPreset, source: FrameSampleSource, refreshMs: number): number {
    if (source === 'gpu') return this.tuning.gpuBudgetMs[preset] ?? Number.POSITIVE_INFINITY;
    // A throttle, or no refresh period yet: nothing the intervals can step down on.
    if (this.ambiguous(source, refreshMs)) return Number.POSITIVE_INFINITY;
    return this.tuning.rafSlow * this.slot(refreshMs);
  }

  /** Whether intervals come without a refresh period to judge them by: unknown, or a cadence of throttleMs or more. Such as no throttle gives need none. */
  private ambiguous(source: FrameSampleSource, refreshMs: number): boolean {
    return source === 'raf' && !(refreshMs < this.tuning.throttleMs) && this.shortest < this.tuning.crawlMs;
  }

  private decide(preset: QualityPreset, source: FrameSampleSource): QualityPreset {
    this.target = preset;
    this.targetSource = source;
    this.state = 'switching';
    return preset;
  }
}
