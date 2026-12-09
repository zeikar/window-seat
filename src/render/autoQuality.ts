import {
  AUTO_QUALITY_GPU_BUDGET_MS,
  AUTO_QUALITY_HEADROOM,
  AUTO_QUALITY_MIN_SAMPLES,
  AUTO_QUALITY_OVERLOAD_MS,
  AUTO_QUALITY_QUANTILE,
  AUTO_QUALITY_RAF_BUDGET_MS,
  AUTO_QUALITY_STABLE_MS,
  AUTO_QUALITY_WARMUP_MS,
  AUTO_QUALITY_WINDOW,
} from '../config';
import type { FrameSampleSource } from './gpuTimer';
import type { QualityPreset } from './quality';

// Auto quality (#49; PLAN §6, "Quality presets and budgets"): picks the preset `auto` resolves
// to from measured frame times. Pure: no DOM, no renderer, no clock of its own (every sample
// carries its timestamp), so tests feed it synthetic series. The frame callback feeds it, so
// sampling and deciding allocate nothing: the window is a preallocated ring and the p90 is
// selected in place in a preallocated scratch copy.
//
// - Frame times are GPU timer-query samples where the browser has them (and they keep up),
//   else the interval between drawn frames (FrameSampleSource, gpuTimer.ts's FrameTimeFeed).
//   Each source has its own budgets, so a change of source starts the window afresh.
// - The first AUTO_QUALITY_WARMUP_MS after load, a switch or a restart of the loop are
//   ignored, while shaders compile.
// - Step down when the p90 over the last AUTO_QUALITY_WINDOW frames stays over the preset's
//   budget for AUTO_QUALITY_OVERLOAD_MS.
// - Step up at most once, after AUTO_QUALITY_STABLE_MS with the p90 under AUTO_QUALITY_HEADROOM
//   of the next preset's budget. Never after a step down, so it never oscillates. Only GPU
//   samples can show that headroom: under the 60 fps cap the frame interval never drops much
//   below 16.7 ms, however light the frame, so the interval fallback only ever steps down.

/** The presets auto steps between, lowest first: render/quality.ts's QUALITY_PRESET_NAMES (a test checks). */
export const AUTO_LADDER: readonly QualityPreset[] = ['low', 'medium', 'high', 'ultra'];

/** Where the policy is, for the debug handle and the tests. */
export type AutoQualityPhase =
  /** Ignoring frames after load, a switch or a restart. */
  | 'warmup'
  /** Reading frames: within budget, or not enough of them yet for a p90. */
  | 'measuring'
  /** The p90 is over budget; a step down follows if it stays so. */
  | 'overloaded'
  /** The p90 has the headroom for the next preset up; a step up follows if it keeps it. */
  | 'headroom'
  /** A switch is decided and waits to be put in force (outside the frame callback). */
  | 'switching';

export interface AutoQualityTuning {
  /** p90 GPU frame-time budget (ms) per preset; a preset with none is never stepped down from. */
  readonly gpuBudgetMs: Readonly<Partial<Record<QualityPreset, number>>>;
  /** p90 frame-interval budget (ms) of every preset, without timer queries. */
  readonly rafBudgetMs: number;
  /** Frames in the p90 window. */
  readonly window: number;
  /** The fewest frames a p90 is read from. */
  readonly minSamples: number;
  readonly quantile: number;
  readonly warmupMs: number;
  readonly overloadMs: number;
  readonly stableMs: number;
  /** Fraction of the next preset's budget the p90 must stay under to step up. */
  readonly headroom: number;
}

/** The tuning config.ts sets. */
export const AUTO_QUALITY_TUNING: AutoQualityTuning = {
  gpuBudgetMs: AUTO_QUALITY_GPU_BUDGET_MS,
  rafBudgetMs: AUTO_QUALITY_RAF_BUDGET_MS,
  window: AUTO_QUALITY_WINDOW,
  minSamples: AUTO_QUALITY_MIN_SAMPLES,
  quantile: AUTO_QUALITY_QUANTILE,
  warmupMs: AUTO_QUALITY_WARMUP_MS,
  overloadMs: AUTO_QUALITY_OVERLOAD_MS,
  stableMs: AUTO_QUALITY_STABLE_MS,
  headroom: AUTO_QUALITY_HEADROOM,
};

/** A snapshot of the policy (allocated on read: for the debug handle, never per frame). */
export interface AutoQualityStatus {
  /** The preset auto resolves to. */
  readonly preset: QualityPreset;
  readonly phase: AutoQualityPhase;
  /** The decided switch waiting to be put in force, or null. */
  readonly pending: QualityPreset | null;
  /** Where the last frame time came from; null before the first. */
  readonly source: FrameSampleSource | null;
  /** The last p90 read (ms); 0 before there were enough frames. */
  readonly p90: number;
  /** Frames in the window. */
  readonly samples: number;
  readonly steppedDown: boolean;
  readonly steppedUp: boolean;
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
 * The auto-quality policy: feed it every frame time ({@link sample}); when it returns a preset,
 * put that preset in force outside the frame callback and then call {@link commit} (or
 * {@link cancel} if auto was turned off meanwhile). It starts on the preset given, and keeps
 * its step-up and step-down history for its whole life: one session.
 */
export class AutoQualityPolicy {
  private readonly tuning: AutoQualityTuning;
  /** The last `window` frame times, a ring. */
  private readonly ring: Float64Array;
  /** The ring copied for the in-place p90 selection. */
  private readonly scratch: Float64Array;
  private index = 0;
  private count = 0;
  private current: QualityPreset;
  private target: QualityPreset | null = null;
  /** Timestamp the warm-up started at; NaN starts it at the next frame. */
  private warmupFrom = Number.NaN;
  /** Since when the p90 has been over budget (NaN: it is not). */
  private overSince = Number.NaN;
  /** Since when the p90 has had the headroom to step up (NaN: it has not). */
  private stableSince = Number.NaN;
  private down = false;
  private up = false;
  private lastSource: FrameSampleSource | null = null;
  private lastP90 = 0;
  private state: AutoQualityPhase = 'warmup';

  constructor(start: QualityPreset, tuning: AutoQualityTuning = AUTO_QUALITY_TUNING) {
    if (!(tuning.window >= 1) || !(tuning.minSamples >= 1)) throw new RangeError('auto quality needs a window of at least one frame');
    this.tuning = tuning;
    this.current = start;
    this.ring = new Float64Array(tuning.window);
    this.scratch = new Float64Array(tuning.window);
  }

  /** The preset auto resolves to (until a pending switch is committed). */
  get preset(): QualityPreset {
    return this.current;
  }

  /** The decided switch waiting to be put in force, or null. */
  get pending(): QualityPreset | null {
    return this.target;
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
   * One frame time (ms) from `source`, at `now` (ms, any monotonic clock). Returns the preset
   * to switch to when this frame decides a switch, else null. Allocates nothing.
   */
  sample(ms: number, source: FrameSampleSource, now: number): QualityPreset | null {
    if (this.target !== null) return null;
    if (!(ms >= 0) || !Number.isFinite(ms)) return null;
    if (source !== this.lastSource) {
      // GPU time and frame intervals have their own budgets: a window holds only one of them.
      if (this.lastSource !== null) this.clearWindow();
      this.lastSource = source;
    }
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
    this.scratch.set(this.ring);
    const p90 = selectQuantile(this.scratch, this.count, this.tuning.quantile);
    this.lastP90 = p90;

    const rung = AUTO_LADDER.indexOf(this.current);
    const budget = this.budget(this.current, source);
    if (p90 > budget) {
      this.stableSince = Number.NaN;
      const lower = rung > 0 ? AUTO_LADDER[rung - 1] : undefined;
      if (lower === undefined) {
        this.state = 'measuring';
        return null;
      }
      if (Number.isNaN(this.overSince)) this.overSince = now;
      if (now - this.overSince < this.tuning.overloadMs) {
        this.state = 'overloaded';
        return null;
      }
      return this.decide(lower);
    }
    this.overSince = Number.NaN;

    const higher = AUTO_LADDER[rung + 1];
    // One step up a session, never after a step down, and only on GPU samples (see above).
    if (this.up || this.down || higher === undefined || source !== 'gpu' || !(p90 < this.tuning.headroom * this.budget(higher, source))) {
      this.stableSince = Number.NaN;
      this.state = 'measuring';
      return null;
    }
    if (Number.isNaN(this.stableSince)) this.stableSince = now;
    if (now - this.stableSince < this.tuning.stableMs) {
      this.state = 'headroom';
      return null;
    }
    return this.decide(higher);
  }

  /** The pending switch is in force: auto is on it now, and its frames start a new warm-up. */
  commit(): void {
    const target = this.target;
    if (target === null) return;
    if (AUTO_LADDER.indexOf(target) < AUTO_LADDER.indexOf(this.current)) this.down = true;
    else this.up = true;
    this.current = target;
    this.target = null;
    this.restart();
  }

  /** Drop the pending switch (auto was turned off before it was put in force). */
  cancel(): void {
    this.target = null;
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
      p90: this.lastP90,
      samples: this.count,
      steppedDown: this.down,
      steppedUp: this.up,
    };
  }

  private clearWindow(): void {
    this.index = 0;
    this.count = 0;
    this.overSince = Number.NaN;
    this.stableSince = Number.NaN;
    this.lastP90 = 0;
  }

  private budget(preset: QualityPreset, source: FrameSampleSource): number {
    if (source === 'raf') return this.tuning.rafBudgetMs;
    return this.tuning.gpuBudgetMs[preset] ?? Number.POSITIVE_INFINITY;
  }

  private decide(preset: QualityPreset): QualityPreset {
    this.target = preset;
    this.state = 'switching';
    return preset;
  }
}
