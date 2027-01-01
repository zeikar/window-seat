import { AUTO_QUALITY_LATE_SHARE, AUTO_QUALITY_STEP_UP_MS } from '../config';
import { REFERENCE_VIEWS, type ReferenceViewName } from '../referenceViews';
import type { AutoQualityStatus } from '../render/autoQuality';
import { isQualityPreset, QUALITY_PRESET_NAMES, type QualityPreset } from '../render/quality';
import type { SampleSpec } from './sampling';

// What a measuring run (`?measure`, #123) does and for how long. Its tunables are here and not in
// config.ts, so that the ordinary page doesn't download them.

/** The passes that can be left out of a frame, in the table's order. */
export const PASSES = ['gtao', 'bloom', 'shafts', 'shadows'] as const;
export type PassName = (typeof PASSES)[number];

/** Where the ride of every preset starts (m): past the first station, through its village at cruise speed. */
export const RIDE_FROM_M = 2440;

/** The presets with every pass. */
export type PassPreset = 'high' | 'ultra';

export interface MeasurePlan {
  /** Too few frames to judge by: only for trying the run out (e2e and dev builds). */
  readonly short: boolean;
  readonly presets: readonly QualityPreset[];
  readonly views: readonly ReferenceViewName[];
  /** Frames timed at each view. */
  readonly view: SampleSpec;
  /** Whose passes are timed, at which views, over how many pairs of blocks (one with the pass, one without) each. */
  readonly passes: readonly { readonly preset: PassPreset; readonly views: readonly ReferenceViewName[]; readonly rounds: number }[];
  /** The frames of one block, with or without a pass. */
  readonly block: SampleSpec;
  /** High is timed with this many levels of bloom in turn, at the paddies; none to leave that out. */
  readonly bloomLevels: readonly number[];
  readonly ride: { readonly warmMs: number; readonly ms: number };
  /** Auto's ride ({@link watchesAuto}): without a switch at least `settleMs` and at most `ms`, else `afterMs` past its last one; null for none. */
  readonly auto: { readonly settleMs: number; readonly ms: number; readonly afterMs: number } | null;
}

export const FULL_PLAN: MeasurePlan = {
  short: false,
  presets: QUALITY_PRESET_NAMES,
  views: Object.keys(REFERENCE_VIEWS) as ReferenceViewName[],
  view: { warmFrames: 12, warmMs: 500, frames: 60, ms: 1500, maxMs: 4000 },
  // High at open paddies, and at the station, which draws the most.
  passes: [
    { preset: 'high', views: ['paddies', 'station'], rounds: 6 },
    { preset: 'ultra', views: ['paddies'], rounds: 4 },
  ],
  // Long enough for the clock to come back up after a pass's programs are made again, which happens on one side only.
  block: { warmFrames: 4, warmMs: 120, frames: 12, ms: 0, maxMs: 1500 },
  // Each level is two render passes. Where the timer drops at one step and the clock doesn't, that
  // many passes are what cuts the frame's command buffer in two (sampling.ts).
  bloomLevels: [5, 4, 3, 2],
  ride: { warmMs: 1500, ms: 7000 },
  // Auto (config.ts, AUTO_QUALITY_*) steps up after 12 s at the soonest, the first 2 its warm-up, and many
  // seconds later where the timer reads about its limit, as on an Apple M4. A preset too heavy it leaves within 4 to 6 s.
  auto: { settleMs: 12_000, ms: 40_000, afterMs: 8000 },
};

/** `?measure=short`: the same steps with a handful of frames, by default at Low alone. */
export const SHORT_PLAN: MeasurePlan = {
  short: true,
  presets: ['low'],
  views: ['paddies', 'interior'],
  view: { warmFrames: 1, warmMs: 0, frames: 3, ms: 0, maxMs: 5000 },
  passes: [
    { preset: 'high', views: ['paddies'], rounds: 2 },
    { preset: 'ultra', views: ['paddies'], rounds: 1 },
  ],
  block: { warmFrames: 1, warmMs: 0, frames: 1, ms: 0, maxMs: 5000 },
  bloomLevels: [5, 2],
  ride: { warmMs: 300, ms: 1000 },
  auto: null,
};

/**
 * The run the URL asks for: the full one, or, where `testable` (e2e and dev builds),
 * `?measure=short`, at the presets `&presets=low,high` names.
 */
export function measurePlan(search: string, testable: boolean): MeasurePlan {
  const params = new URLSearchParams(search);
  if (!testable || params.get('measure') !== 'short') return FULL_PLAN;
  const presets = (params.get('presets') ?? '').split(',').filter(isQualityPreset);
  return presets.length > 0 ? { ...SHORT_PLAN, presets } : SHORT_PLAN;
}

/** Up to this many times the limit for a step up, the timer may yet come to read under it. */
const NEAR_LIMIT = 1.25;

/**
 * Whether auto's ride is watched on after `elapsedMs`, with its last switch at `movedMs` (null for none): after one, long
 * enough to see it switch back, or stay; without one, while auto is about to decide something, or may still go up: it has
 * had room for it, or the p90 is near the limit. That can lie over it for a moment, or for the first seconds.
 */
export function watchesAuto(
  { settleMs, ms, afterMs }: NonNullable<MeasurePlan['auto']>,
  elapsedMs: number,
  movedMs: number | null,
  auto: Pick<AutoQualityStatus, 'preset' | 'phase' | 'source' | 'measured' | 'late' | 'room'>,
): boolean {
  if (movedMs !== null) return elapsedMs < movedMs + afterMs;
  if (elapsedMs < settleMs) return true;
  if (elapsedMs >= ms) return false;
  const next = QUALITY_PRESET_NAMES[QUALITY_PRESET_NAMES.indexOf(auto.preset) + 1];
  const limit = (AUTO_QUALITY_STEP_UP_MS as Partial<Record<QualityPreset, number>>)[next ?? 'low'] ?? 0;
  const mayGoUp = auto.source === 'gpu' && (auto.room.bestMs > 0 || auto.measured < NEAR_LIMIT * limit) && !(auto.late > AUTO_QUALITY_LATE_SHARE);
  return auto.phase !== 'measuring' || mayGoUp;
}

/** One step of the run: the least that is measured again when it is interrupted. */
export type Step = { readonly ms: number } & (
  | { readonly kind: 'auto' }
  | { readonly kind: 'view'; readonly preset: QualityPreset; readonly view: ReferenceViewName }
  | { readonly kind: 'pass'; readonly preset: PassPreset; readonly rounds: number; readonly pass: PassName; readonly view: ReferenceViewName }
  | { readonly kind: 'bloom'; readonly preset: 'high' }
  | { readonly kind: 'ride'; readonly preset: QualityPreset }
);

/** What putting another preset in force takes (ms): its programs and targets. */
const SWITCH_MS = 2000;
/** A frame's length (ms) the estimates assume, the time between two included. */
const FRAME_MS = { high: 14, ultra: 30 } as const;

/** The run's steps, each with an estimate of its length (ms). Auto first, on a GPU as cool as a visit's. */
export function planSteps(plan: MeasurePlan): Step[] {
  const steps: Step[] = [];
  // (The usual ride: a step up as soon as may be, or none; `ms` is for the few that take longer.)
  if (plan.auto) steps.push({ kind: 'auto', ms: SWITCH_MS + plan.auto.settleMs + plan.auto.afterMs });
  for (const preset of plan.presets) {
    plan.views.forEach((view, i) => {
      steps.push({ kind: 'view', preset, view, ms: plan.view.warmMs + plan.view.ms + (i === 0 ? SWITCH_MS : 0) });
    });
    for (const { preset: of, views, rounds } of plan.passes) {
      if (of !== preset) continue;
      const block = Math.max(plan.block.warmMs, plan.block.warmFrames * FRAME_MS[of]) + plan.block.frames * FRAME_MS[of];
      for (const view of views) {
        for (const pass of PASSES) steps.push({ kind: 'pass', preset: of, pass, view, rounds, ms: 2 * rounds * block });
      }
    }
    if (preset === 'high' && plan.bloomLevels.length > 0) {
      steps.push({ kind: 'bloom', preset, ms: plan.bloomLevels.length * (plan.view.warmMs + plan.view.ms) });
    }
    steps.push({ kind: 'ride', preset, ms: plan.ride.warmMs + plan.ride.ms });
  }
  return steps;
}

/**
 * The time left (ms) with the first `done` steps behind after `elapsedMs`: the estimates of the
 * rest, scaled by how this machine has kept to them so far.
 */
export function remainingMs(steps: readonly Step[], done: number, elapsedMs: number): number {
  const sum = (part: readonly Step[]): number => part.reduce((total, step) => total + step.ms, 0);
  const behind = sum(steps.slice(0, done));
  const pace = behind > 0 ? Math.max(elapsedMs / behind, 0.5) : 1;
  return sum(steps.slice(done)) * pace;
}

/** A length of time in words, to 10 s (never "0 s"): "about 2 min 20 s". */
export function aboutTime(ms: number): string {
  const s = Math.max(1, Math.round(ms / 10_000)) * 10;
  if (s < 60) return `about ${s} s`;
  return s % 60 === 0 ? `about ${s / 60} min` : `about ${Math.floor(s / 60)} min ${s % 60} s`;
}
