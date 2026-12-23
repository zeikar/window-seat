import { AUTO_QUALITY_GPU_BUDGET_MS, FPS_CAP } from '../config';
import type { ReferenceViewName } from '../referenceViews';
import type { QualityPreset } from '../render/quality';
import type { PassName } from './plan';
import type { Cost, HeldSource, Pace, Summary } from './sampling';

// What a measuring run found, and its text: Markdown to paste into an issue.

export interface AutoResult {
  /** The preset a first visit starts on, and the one auto was on when the ride ended. */
  readonly from: QualityPreset;
  readonly to: QualityPreset;
  /** Each switch, with the ride's seconds at it. */
  readonly moves: readonly { readonly to: QualityPreset; readonly atS: number }[];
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
  /** The window changed size on the way. */
  readonly resized: boolean;
  /** Times the tab was hidden during a step, which then started again. */
  readonly hidden: number;
  /** Why the run ended early; null when it finished. */
  readonly failed: string | null;
  readonly auto: AutoResult | null;
  readonly views: readonly { readonly preset: QualityPreset; readonly view: ReferenceViewName; readonly time: Summary }[];
  /** High's passes; a null cost where this GPU doesn't draw the pass. */
  readonly passes: readonly { readonly pass: PassName; readonly view: ReferenceViewName; readonly cost: Cost | null }[];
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

  out.push(`- Times: ${gpu ? "GPU timer (the GPU's own time for each frame)" : 'no GPU timer, CPU estimate only'}`);
  out.push(`- GPU: ${plain(r.gpu)}`);
  out.push(`- Browser: ${plain(r.browser)}`);
  out.push(`- Window: ${r.window.width}×${r.window.height} CSS px, device pixel ratio ${trim(r.window.ratio)}`);
  if (r.drawn.length > 0) {
    out.push(`- Drawn size: ${r.drawn.map((d) => `${PRESET_LABELS[d.preset]} ${d.width}×${d.height} px (ratio ${trim(d.ratio)})`).join(', ')}`);
  }
  out.push(`- Build: ${plain(r.commit)}`);
  out.push(`- Run: ${r.started.toISOString().slice(0, 16).replace('T', ' ')} UTC, ${Math.round(r.tookMs / 1000)} s`);
  out.push(
    `- Tab hidden: ${r.hidden === 0 ? 'never' : `${r.hidden} ${r.hidden === 1 ? 'time' : 'times'}; each time the step under way was measured again from its start`}`,
  );
  if (r.auto) out.push(`- Auto picks: ${autoText(r.auto)}`);
  const verdict = highVerdict(r);
  if (verdict !== null) out.push(`- ${verdict}`);

  if (r.views.length > 0) {
    out.push('', `#### Standing at each view: ${clock} per frame (ms)`, '');
    out.push(`${FPS_CAP} fps cap off: each frame starts as soon as the one before is done, so the GPU stays at its working clock.`, '');
    out.push(
      ...table(
        2,
        ['preset', 'view', 'p50', 'p90', 'samples'],
        r.views.map(({ preset, view, time }) => [PRESET_LABELS[preset], view, ms(time.p50), ms(time.p90), time.samples]),
      ),
    );
  }

  if (r.passes.length > 0) {
    out.push('', `#### What High's passes cost: ${clock} (ms)`, '');
    out.push(`${FPS_CAP} fps cap off. Blocks of frames with and without the pass take turns; the cost is the median difference over the rounds.`, '');
    out.push(
      ...table(
        2,
        ['pass', 'view', 'cost', 'lowest to highest round', 'rounds'],
        r.passes.map(({ pass, view, cost }) => {
          if (cost === null) return [PASS_LABELS[pass], view, 'not drawn here', '–', 0];
          const clear = cost.low > 0 ? '' : ' (not clear of the noise)';
          return [PASS_LABELS[pass], view, ms(cost.median) + clear, `${ms(cost.low)} to ${ms(cost.high)}`, cost.rounds];
        }),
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
    const head = ['preset', 'frames per second', 'late frames', 'longest gap (ms)'];
    out.push(
      ...table(
        1,
        gpu ? [...head, 'GPU p50 (ms)', 'GPU p90 (ms)', 'GPU samples'] : head,
        r.rides.map(({ preset, pace, gpu: time }) => {
          const row = [PRESET_LABELS[preset], Number.isFinite(pace.fps) ? pace.fps.toFixed(1) : '–', `${pace.late} of ${pace.frames}`, ms(pace.longest)];
          return gpu ? [...row, ms(time.p50), ms(time.p90), time.samples] : row;
        }),
      ),
    );
  }
  return `${out.join('\n')}\n`;
}

/** High's gate (#71): its worst p90 over the reference views against its budget; null where the run can't tell. */
function highVerdict(r: MeasureReport): string | null {
  const views = r.views.filter((v) => v.preset === 'high');
  if (r.source !== 'gpu' || r.short || r.failed !== null || views.length === 0) return null;
  const budget = AUTO_QUALITY_GPU_BUDGET_MS.high;
  const empty = views.filter((v) => v.time.samples === 0).map((v) => v.view);
  if (empty.length > 0) return `High's budget of ${budget} ms: can't tell, nothing was timed at ${empty.join(', ')}`;
  const worst = views.reduce((a, b) => (b.time.p90 > a.time.p90 ? b : a));
  const over = views.filter((v) => v.time.p90 > budget).map((v) => v.view);
  return `High's budget of ${budget} ms: ${over.length === 0 ? 'within it at every view' : `over it at ${over.join(', ')}`} (worst p90 ${ms(worst.time.p90)} ms, ${worst.view})`;
}

function autoText({ from, to, moves, seconds }: AutoResult): string {
  const start = `as on a first visit, it started at ${PRESET_LABELS[from]}`;
  const path = moves.map((m) => `went to ${PRESET_LABELS[m.to]} after ${Math.round(m.atS)} s`);
  return `${PRESET_LABELS[to]} (${start} and ${path.length > 0 ? path.join(', ') : 'stayed there'}; watched for ${Math.round(seconds)} s)`;
}

const trim = (ratio: number): string => String(Math.round(ratio * 100) / 100);
