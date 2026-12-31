import { AUTO_QUALITY_GPU_BUDGET_MS, AUTO_QUALITY_HEADROOM, AUTO_QUALITY_LATE_SHARE, FPS_CAP } from '../config';
import type { ReferenceViewName } from '../referenceViews';
import type { AutoQualityStatus } from '../render/autoQuality';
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
  const verdict = highVerdict(r);
  if (verdict !== null) out.push(`- ${verdict}`);

  if (r.views.length > 0) {
    out.push('', `#### Standing at each view: ${clock} per frame (ms)`, '');
    out.push(`${FPS_CAP} fps cap off: each frame starts as soon as the one before is done, so the GPU stays at its working clock.`, '');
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
 * High's gate (#71): its worst p90 over the reference views against its budget; null where the run
 * can't tell. A view over it by a timer that reads too high there is not over it for sure: within it
 * where the clock is, and unknown elsewhere.
 */
function highVerdict(r: MeasureReport): string | null {
  const views = r.views.filter((v) => v.preset === 'high');
  if (r.source !== 'gpu' || r.short || r.failed !== null || views.length === 0) return null;
  const budget = AUTO_QUALITY_GPU_BUDGET_MS.high;
  const empty = views.filter((v) => v.time.samples === 0).map((v) => v.view);
  if (empty.length > 0) return `High's budget of ${budget} ms: can't tell, nothing was timed at ${empty.join(', ')}`;
  // No more than the clock's: the GPU's own time is under both.
  const most = (v: (typeof views)[number]): number => Math.min(v.time.p90, v.wall.p90);
  const worst = views.reduce((a, b) => (most(b) > most(a) ? b : a));
  const beyond = views.filter((v) => most(v) > budget);
  const over = beyond.filter((v) => !overRead(v.time, v.wall)).map((v) => v.view);
  const unknown = beyond.filter((v) => overRead(v.time, v.wall)).map((v) => v.view);
  const verdicts = [
    ...(over.length > 0 ? [`over it at ${over.join(', ')}`] : []),
    ...(unknown.length > 0 ? [`can't tell at ${unknown.join(', ')}, where the timer reads too high and the clock is over it`] : []),
  ];
  return `High's budget of ${budget} ms: ${verdicts.join('; ') || 'within it at every view'} (worst p90 ${ms(most(worst))} ms at most, ${worst.view})`;
}

function autoText({ from, to, moves, seconds }: AutoResult): string {
  const start = `as on a first visit, it started at ${PRESET_LABELS[from]}`;
  const path = moves.map((m) => `went to ${PRESET_LABELS[m.to]} after ${Math.round(m.atS)} s`);
  return `${PRESET_LABELS[to]} (${start} and ${path.length > 0 ? path.join(', ') : 'stayed there'}; watched for ${Math.round(seconds)} s)`;
}

/** A line for what auto read at each move, and one for the preset it ended on. */
function autoReadings({ to, moves, last }: AutoResult): string[] {
  const lines = moves.map((m) => {
    // Within its budget it stepped up, on the next preset's, less its headroom.
    const next = m.read.measured <= m.read.budget ? (AUTO_QUALITY_GPU_BUDGET_MS as Partial<Record<QualityPreset, number>>)[m.to] : undefined;
    const limit = next === undefined ? undefined : `under ${Math.round(100 * AUTO_QUALITY_HEADROOM)}% of ${PRESET_LABELS[m.to]}'s limit of ${next} ms`;
    return `  - Went to ${PRESET_LABELS[m.to]} on: ${readingText(m.read, limit)}`;
  });
  return last.source === null || last.measured === 0 ? lines : [...lines, `  - Last read on ${PRESET_LABELS[to]}: ${readingText(last)}`];
}

function readingText({ source, measured, budget, late }: AutoReading, limit = budget === Number.POSITIVE_INFINITY ? 'no limit' : `limit ${ms(budget)} ms`): string {
  if (source !== 'gpu') return `frames ${ms(measured)} ms apart on average, ${limit}`;
  const lateness = Number.isNaN(late)
    ? 'how late the frames came is unknown'
    : `at least ${(100 * Math.max(0, late)).toFixed(1)}% of the display's slots without a frame (late: over ${Math.round(100 * AUTO_QUALITY_LATE_SHARE)}%)`;
  return `GPU timer p90 ${ms(measured)} ms, ${limit}; ${lateness}`;
}

const trim = (ratio: number): string => String(Math.round(ratio * 100) / 100);
