import { AUTO_QUALITY_LATE_SHARE, AUTO_QUALITY_ROOM_LOSS, AUTO_QUALITY_STABLE_MS, AUTO_QUALITY_STEP_UP_MS, AUTO_QUALITY_STRICT, FPS_CAP, LOW_FRAME_MS, REFRESH_NEAR } from '../config';
import { REFERENCE_VIEWS, type ReferenceViewName } from '../referenceViews';
import type { AutoQualityRoom, AutoQualityStatus } from '../render/autoQuality';
import { pictureMs } from '../render/frameClock';
import type { QualityPreset } from '../render/quality';
import type { PassName, PassPreset } from './plan';
import type { Cost, HeldSource, Pace, Summary } from './sampling';

// What a measuring run found, and its text: Markdown to paste into an issue.

/** What auto read when it moved, or when its ride ended (render/autoQuality.ts). */
export type AutoReading = Pick<AutoQualityStatus, 'source' | 'measured' | 'budget' | 'late'>;

export interface AutoResult {
  /** The preset a first visit starts on, and the one auto was on when the ride ended. */
  readonly from: QualityPreset;
  readonly to: QualityPreset;
  /** Each switch, with the ride's seconds at it and what decided it. */
  readonly moves: readonly { readonly to: QualityPreset; readonly atS: number; readonly read: AutoReading }[];
  /** What it read last, on `to`. */
  readonly last: AutoReading;
  /** The room it has had for a step up from `to`. */
  readonly room: AutoQualityRoom;
  readonly seconds: number;
}

export interface MeasureReport {
  /** The GPU's name as the browser gives it. */
  readonly gpu: string;
  readonly browser: string;
  readonly commit: string;
  /** When the run started, and how long it took. */
  readonly started: Date;
  readonly tookMs: number;
  readonly source: HeldSource;
  /** Whether the browser has timer queries at all (it may, and give no results). */
  readonly hasTimer: boolean;
  /** The window in CSS pixels, and the device's pixel ratio, at the start. */
  readonly window: { readonly width: number; readonly height: number; readonly ratio: number };
  /** The size each preset drew at, in pixels, and its pixel ratio. */
  readonly drawn: readonly { readonly preset: QualityPreset; readonly width: number; readonly height: number; readonly ratio: number }[];
  readonly short: boolean;
  /** The display's refresh rate (Hz; NaN for unknown), and the refreshes each picture of a ride was held for (0 by the cap's grid). */
  readonly display: { readonly hz: number; readonly held: number };
  /** The window changed size on the way. */
  readonly resized: boolean;
  /** Times the tab was hidden during a step, which then started again. */
  readonly hidden: number;
  /** Why the run ended early; null when it finished. */
  readonly failed: string | null;
  readonly auto: AutoResult | null;
  readonly views: readonly { readonly preset: QualityPreset; readonly view: ReferenceViewName; readonly time: Summary; readonly wall: Summary }[];
  /** What passes cost, by the timer and by the clock; null where this GPU doesn't draw the pass. */
  readonly passes: readonly {
    readonly preset: PassPreset;
    readonly pass: PassName;
    readonly view: ReferenceViewName;
    readonly cost: Cost | null;
    readonly wall: Cost | null;
  }[];
  /** High at the paddies, by its levels of bloom. */
  readonly bloom: readonly { readonly levels: number; readonly time: Summary; readonly wall: Summary }[];
  readonly rides: readonly { readonly preset: QualityPreset; readonly gpu: Summary; readonly pace: Pace }[];
}

export const PRESET_LABELS: Readonly<Record<QualityPreset, string>> = { low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra' };
export const PASS_LABELS: Readonly<Record<PassName, string>> = {
  gtao: 'GTAO',
  bloom: 'Bloom',
  shafts: 'Sun shafts',
  shadows: 'Sun shadows',
};

const ms = (value: number): string => (Number.isFinite(value) ? value.toFixed(2) : '–');
/** Text from the browser on one line, with nothing that would break a table or a list. */
const plain = (text: string): string => text.replace(/[\s|`]+/g, ' ').trim() || 'unknown';
/** A Markdown table whose first `names` columns are text and the rest numbers. */
const table = (names: number, head: readonly string[], rows: readonly (readonly (string | number)[])[]): string[] => [
  `| ${head.join(' | ')} |`,
  `|${head.map((_, i) => (i < names ? '---|' : '---:|')).join('')}`,
  ...rows.map((row) => `| ${row.join(' | ')} |`),
];

/** The run's text: Markdown, the same on the page and in the clipboard. */
export function formatReport(r: MeasureReport): string {
  const gpu = r.source === 'gpu';
  const clock = gpu ? 'GPU time' : 'CPU estimate';
  // By the CPU a held frame's time is the clock's already.
  const clockHead = gpu ? ['clock p50', 'clock p90'] : [];
  const clockCells = (wall: Summary): string[] => (gpu ? [ms(wall.p50), ms(wall.p90)] : []);
  const out: string[] = ['### Window Seat: measured frame times', ''];

  if (r.failed !== null) out.push(`**This run is unfinished.** It stopped with: ${plain(r.failed)}`, '');
  if (r.short) out.push('**A shortened run, with too few frames to judge by.**', '');
  if (r.resized) out.push('**The window changed size during the run**, so its rows are not all at one size. Measure again.', '');
  if (!gpu) {
    out.push(
      `**No GPU timer, CPU estimate only.** This browser ${r.hasTimer ? 'has a GPU timer that gave no results' : 'has no GPU timer'}. ` +
        "The times below are the CPU's clock from a frame's start until the GPU had finished it: they hold the CPU's work and the waiting too, and are not GPU times.",
      '',
    );
  }

  out.push(`- Times: ${gpu ? "GPU timer, and the clock from a frame's start until the GPU was done with it" : 'no GPU timer, CPU estimate only'}`);
  out.push(`- GPU: ${plain(r.gpu)}`);
  out.push(`- Browser: ${plain(r.browser)}`);
  out.push(`- Window: ${r.window.width}×${r.window.height} CSS px, device pixel ratio ${trim(r.window.ratio)}`);
  if (r.drawn.length > 0) {
    out.push(`- Drawn size: ${r.drawn.map((d) => `${PRESET_LABELS[d.preset]} ${d.width}×${d.height} px (ratio ${trim(d.ratio)})`).join(', ')}`);
  }
  const { hz, held } = r.display;
  out.push(`- Display: ${Number.isNaN(hz) ? 'refresh unknown' : `about ${Math.round(hz)} Hz`}, ${held === 0 ? `drawn on the ${FPS_CAP} fps grid` : `each picture held for ${held === 1 ? 'one refresh' : `${held} refreshes`}`}`);
  out.push(`- Build: ${plain(r.commit)}`);
  out.push(`- Run: ${r.started.toISOString().slice(0, 16).replace('T', ' ')} UTC, ${Math.round(r.tookMs / 1000)} s`);
  out.push(
    `- Tab hidden: ${r.hidden === 0 ? 'never' : `${r.hidden} ${r.hidden === 1 ? 'time' : 'times'}; each time the step under way was measured again from its start`}`,
  );
  if (r.auto) out.push(`- Auto picks: ${autoText(r.auto)}`, ...autoReadings(r.auto));
  const over = overReads(r);
  if (over.length > 0) {
    out.push(
      `- **The GPU timer reads too high here**: more than the whole frame took by the clock, ${over.join('; ')}. ` +
        'It counts work that overlapped twice. There the clock is the most the GPU can have taken.',
    );
  }
  for (const verdict of [highVerdict(r), lowVerdict(r)]) if (verdict !== null) out.push(`- ${verdict}`);

  if (r.views.length > 0) {
    out.push('', `#### Standing at each view: ${clock} per frame (ms)`, '');
    out.push(`${FPS_CAP} fps cap off: each frame starts as soon as the one before is done, so the GPU stays at its working clock. Low's target is read ${gpu ? 'from the clock' : 'from them'}, and only on an Apple M4; the others' are for information.`, '');
    out.push(
      ...table(
        2,
        ['preset', 'view', 'p50', 'p90', ...clockHead, 'samples'],
        r.views.map(({ preset, view, time, wall }) => [PRESET_LABELS[preset], view, ms(time.p50), ms(time.p90), ...clockCells(wall), time.samples]),
      ),
    );
  }

  if (r.passes.length > 0) {
    out.push('', `#### What the passes cost: ${clock} (ms)`, '');
    out.push(`${FPS_CAP} fps cap off. Blocks of frames with and without the pass take turns; the cost is the median difference over the rounds.`, '');
    out.push(
      ...table(
        3,
        ['preset', 'pass', 'view', 'cost', 'lowest to highest round', ...(gpu ? ['by the clock', 'lowest to highest round'] : []), 'rounds'],
        r.passes.map(({ preset, pass, view, cost, wall }) => {
          const names = [PRESET_LABELS[preset], PASS_LABELS[pass], view];
          return [...names, ...costCells(cost), ...(gpu ? costCells(wall) : []), cost?.rounds ?? 0];
        }),
      ),
    );
  }

  if (r.bloom.length > 0) {
    out.push('', `#### High at the paddies, by its levels of bloom: ${clock} per frame (ms)`, '');
    out.push(`${FPS_CAP} fps cap off. A level is two render passes: a jump in the GPU timer that the clock doesn't show is the timer's.`, '');
    out.push(
      ...table(
        1,
        ['levels', 'p50', 'p90', ...clockHead, 'samples'],
        r.bloom.map(({ levels, time, wall }) => [levels, ms(time.p50), ms(time.p90), ...clockCells(wall), time.samples]),
      ),
    );
  }

  if (r.rides.length > 0) {
    out.push('', '#### Riding through the village', '');
    out.push(
      `${FPS_CAP} fps cap on, as a rider sees it.` +
        (gpu ? ' A laptop GPU slows its clock when the cap leaves it idle, so these GPU times can read higher than the ones above.' : ''),
      '',
    );
    const head = ['preset', 'frames per second', 'late frames', 'changes of pace', 'longest gap (ms)'];
    out.push(
      ...table(
        1,
        gpu ? [...head, 'GPU p50 (ms)', 'GPU p90 (ms)', 'GPU samples'] : head,
        r.rides.map(({ preset, pace, gpu: time }) => {
          const row = [PRESET_LABELS[preset], Number.isFinite(pace.fps) ? pace.fps.toFixed(1) : '–', `${pace.late} of ${pace.frames}`, pace.changes, ms(pace.longest)];
          return gpu ? [...row, ms(time.p50), ms(time.p90), time.samples] : row;
        }),
      ),
    );
  }
  return `${out.join('\n')}\n`;
}

/** A pass's cost and its spread, or that it isn't drawn. */
function costCells(cost: Cost | null): string[] {
  if (cost === null) return ['not drawn here', '–'];
  return [ms(cost.median) + (cost.low > 0 ? '' : ' (not clear of the noise)'), `${ms(cost.low)} to ${ms(cost.high)}`];
}

/** Whether the timer's median frame took longer than the clock's: it can't have. */
const overRead = (time: Summary, wall: Summary): boolean => time.p50 > wall.p50;

/** Where the timer read more than the frames took: the standing views by preset, and the rides by their frames' pace. */
function overReads(r: MeasureReport): string[] {
  if (r.source !== 'gpu') return [];
  const found: string[] = [];
  for (const preset of new Set(r.views.map((v) => v.preset))) {
    const views = r.views.filter((v) => v.preset === preset);
    const over = views.filter((v) => overRead(v.time, v.wall)).map((v) => v.view);
    if (over.length > 0) found.push(`${PRESET_LABELS[preset]} at ${over.length === views.length ? 'every view' : over.join(', ')}`);
  }
  const rides = r.rides.filter(({ gpu, pace }) => gpu.p50 > 1000 / pace.fps).map(({ preset }) => PRESET_LABELS[preset]);
  if (rides.length > 0) found.push(`${rides.join(' and ')} riding`);
  return found;
}

/**
 * High's gate (#71), its target in the text: that it rides at 60 fps with no late frame; null where the run holds no such ride.
 * What a rider sees decides, so it needs no timer. A frame that comes late is only High's fault where the display
 * shows an even 60 fps: a slower one can't show that rate, and at 75 Hz the cap's grid is uneven, or a frame is
 * due sooner than at 60. (62 Hz is no even 60 either: the grid skips a refresh now and then.)
 */
function highVerdict(r: MeasureReport): string | null {
  const pace = r.rides.find(({ preset }) => preset === 'high')?.pace;
  if (r.short || r.failed !== null || pace === undefined || pace.frames === 0) return null;
  const { hz } = r.display;
  // The rate the display shows, drawn on the cap's grid (infinite for unknown, or uneven).
  const shown = 1000 / pictureMs(hz, 0, FPS_CAP);
  const even = Math.abs(shown / FPS_CAP - 1) <= REFRESH_NEAR;
  let verdict = Number.isNaN(hz) ? "can't tell, as the display's refresh is unknown" : `can't tell on a display of about ${Math.round(hz)} Hz`;
  // (59.94 Hz is 60.)
  if (pace.late === 0 && pace.fps >= FPS_CAP - 1) verdict = 'met';
  // (On a fast display a frame can be a refresh short of late, and the rate tells.)
  else if (even && (pace.late > 0 || pace.fps < shown - 1)) verdict = 'not met';
  return `High's target, ${FPS_CAP} fps with no late frame: ${verdict} (${pace.late} of ${pace.frames} late, ${pace.fps.toFixed(1)} fps)`;
}

/**
 * Low's budget (PLAN §6), by the clock's p90 at the slowest view; null where the run hasn't stood at them all on Low, or
 * this is no Apple M4, which the budget is set for (a Pro or a Max is a faster one).
 */
function lowVerdict(r: MeasureReport): string | null {
  const views = r.views.filter(({ preset }) => preset === 'low');
  if (r.short || r.failed !== null || views.length < Object.keys(REFERENCE_VIEWS).length || !/\bApple M4\b(?! (?:Pro|Max)\b)/.test(r.gpu)) return null;
  const slowest = views.reduce((a, b) => (b.wall.p90 > a.wall.p90 ? b : a));
  const { p90 } = slowest.wall;
  return `Low's target, p90 of ${ms(LOW_FRAME_MS)} ms or less by the clock at every view: ${p90 <= LOW_FRAME_MS ? 'met' : 'not met'} (${ms(p90)} ms at the slowest, ${slowest.view})`;
}

function autoText({ from, to, moves, seconds }: AutoResult): string {
  const start = `as on a first visit, it started at ${PRESET_LABELS[from]}`;
  const path = moves.map((m) => `went to ${PRESET_LABELS[m.to]} after ${Math.round(m.atS)} s`);
  return `${PRESET_LABELS[to]} (${start} and ${path.length > 0 ? path.join(', ') : 'stayed there'}; watched for ${Math.round(seconds)} s)`;
}

/** A line for what auto read at each move, and one for the preset it ended on. */
function autoReadings({ from, to, moves, last, room }: AutoResult): string[] {
  const lines = moves.map((m, i) => {
    // Within its budget it stepped up, by the limit for that.
    const up = m.read.measured <= m.read.budget ? (AUTO_QUALITY_STEP_UP_MS as Partial<Record<QualityPreset, number>>)[m.to] : undefined;
    const limit = up === undefined ? undefined : `under the ${ms(up)} ms for a step up to ${PRESET_LABELS[m.to]}`;
    return `  - Went to ${PRESET_LABELS[m.to]} on: ${readingText(m.read, limit !== undefined || AUTO_QUALITY_STRICT.includes(moves[i - 1]?.to ?? from), limit)}`;
  });
  if (last.source === null || last.measured === 0) return lines;
  lines.push(`  - Last read on ${PRESET_LABELS[to]}: ${readingText(last, AUTO_QUALITY_STRICT.includes(to))}`);
  // (A move uses up its step up, and frame intervals allow none.)
  if (to === 'medium' && moves.length === 0 && last.source === 'gpu') lines.push(`  - Why not High: ${roomText(room)}`);
  return lines;
}

/** How near auto came to a step up to High, and what took from that since. */
function roomText({ bestMs, overMs, late }: AutoQualityRoom): string {
  const limit = AUTO_QUALITY_STEP_UP_MS.high;
  const broke = [...(overMs > 0 ? [`the p90 read up to ${ms(overMs)} ms`] : []), ...(late ? ['frames came late'] : [])];
  const had = (Math.floor(bestMs / 100) / 10).toFixed(1);
  return (
    `at best it had counted ${had} of the ${AUTO_QUALITY_STABLE_MS / 1000} s it takes with the GPU timer's p90 under ${ms(limit)} ms and the frames in time ` +
    `(time over the limit takes ${AUTO_QUALITY_ROOM_LOSS} times as much off); ${broke.length > 0 ? `then ${broke.join(', and ')}` : 'nothing had taken from that by the end'}`
  );
}

/** `strict`: where auto takes a few late frames for late already, as on High, or before a step up. */
function readingText({ source, measured, budget, late }: AutoReading, strict: boolean, up?: string): string {
  const none = budget === Number.POSITIVE_INFINITY;
  if (source !== 'gpu') return `frames ${ms(measured)} ms apart on average, ${up ?? (none ? 'no limit' : `limit ${ms(budget)} ms`)}`;
  // (No budget of the preset's: High rides at 60 fps far over it on an Apple M4.)
  const limit = up ?? (none ? 'no limit' : `steps down over ${ms(budget)} ms if frames come late too`);
  const lateness = Number.isNaN(late)
    ? 'how late the frames came is unknown'
    : `at least ${(100 * Math.max(0, late)).toFixed(1)}% of the display's slots without a frame (late: over ${Math.round(100 * AUTO_QUALITY_LATE_SHARE)}%${strict ? ', or a late frame every second or two' : ''})`;
  return `GPU timer p90 ${ms(measured)} ms, ${limit}; ${lateness}`;
}

const trim = (ratio: number): string => String(Math.round(ratio * 100) / 100);
