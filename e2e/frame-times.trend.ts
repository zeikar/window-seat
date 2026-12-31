import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { preview, type PreviewServer } from 'vite';
import { frameTimes, LOW_P90_BUDGET_FACTOR, PRE_EPIC_COMMIT, REFERENCE_VIEWS, referenceQuery, timesHeldTo, type FrameTimes, type ReferenceViewName } from './budgets';
import { RENDER_WAIT } from './timing';

// The frame-time trend at Low (#48): not part of the suite. e2e-tools' dispatched timing job
// runs it (`WS_TIMING=1 npx playwright test --project=timing`) and writes p10/p50/p90 per
// reference view to the job summary, beside those of the build before the epic, with each p90's
// ratio to its, held to LOW_P90_BUDGET_FACTOR (PLAN §6's Low budget). It never gates: shared runners
// are too noisy (PR #41's medians).
//
// Both builds are measured here and now, half a second of the one and half a second of the other in turn (#327): from
// one run of the job to the next the runner alone moves the times by more than the budget allows, so none is held to
// times from another. The old build is made on the spot, from its commit, in a worktree of its own.
//
// Measured as the pre-epic baseline was (e2e/budgets.ts): 1280×720 at a pixel ratio of 1, and
// each sample the wall time of one frame drawn and waited for, `readPixel(0.5, 0.5)` (the whole
// frame, then a 1-px readback), back to back after a warm-up. SwiftShader has no timer queries,
// so `?gpu` would show only the CPU's estimate.

/** Seconds of warm-up and of sampling per view and build (`WS_TIMING_SECONDS` overrides the sampling). */
const WARM_UP_S = 1;
const SAMPLE_S = Number(process.env.WS_TIMING_SECONDS ?? 6);
/** How long each build draws at a time (s). */
const TURN_S = 0.5;

const ROOT = resolve(import.meta.dirname, '..');
const git = (...args: string[]): void => void execFileSync('git', args, { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });

// One after another in one worker, wherever it runs: what else the machine draws would be in the times, and the old build is made once.
test.describe.configure({ mode: 'default' });

/** Where the old build is made and what serves it; undefined until then. */
let old: string | undefined;
let server: PreviewServer | undefined;

test.beforeAll(async () => {
  try {
    execFileSync('git', ['cat-file', '-e', `${PRE_EPIC_COMMIT}^{commit}`], { cwd: ROOT, stdio: 'ignore' });
  } catch {
    // The job's checkout holds its own commit alone. Never where the history is there: this would cut it off.
    git('fetch', '--depth', '1', 'origin', PRE_EPIC_COMMIT);
  }
  old = join(mkdtempSync(join(tmpdir(), 'window-seat-')), 'pre-epic');
  git('worktree', 'add', '--detach', old, PRE_EPIC_COMMIT);
  // With the packages of now: three.js is the same to both.
  symlinkSync(join(ROOT, 'node_modules'), join(old, 'node_modules'), 'dir');
  execFileSync(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'e2e', '--outDir', 'dist-e2e'], { cwd: old, stdio: ['ignore', 'ignore', 'inherit'] });
  server = await preview({ root: old, configFile: false, base: '/window-seat/', build: { outDir: 'dist-e2e' }, preview: { port: 0 }, logLevel: 'warn' });
});

/** Open a view at Low and stop its loop, so that it draws only when it is asked and leaves the machine to the other build. */
async function open(page: Page, base: string, view: ReferenceViewName): Promise<void> {
  await page.goto(`${base}?${referenceQuery(view)}&quality=low`);
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
  await page.evaluate(() => {
    window.requestAnimationFrame = () => 0;
  });
}

/** Frame after frame for `seconds`: their times (ms). */
const draw = (page: Page, seconds: number): Promise<number[]> =>
  page.evaluate((s) => {
    const out: number[] = [];
    const end = performance.now() + s * 1000;
    while (performance.now() < end) {
      const t0 = performance.now();
      window.__windowSeat!.readPixel(0.5, 0.5);
      out.push(performance.now() - t0);
    }
    return out;
  }, seconds);

const results: Partial<Record<ReferenceViewName, { readonly before: FrameTimes; readonly now: FrameTimes }>> = {};

// A test each: a slow runner has the time limit for every view, not for them all.
for (const view of Object.keys(REFERENCE_VIEWS) as ReferenceViewName[]) {
  test(`frame times at Low, before the epic and now: ${view}`, async ({ context, baseURL }) => {
    const pages = [await context.newPage(), await context.newPage()] as const;
    await Promise.all([open(pages[0], server!.resolvedUrls!.local[0]!, timesHeldTo(view)), open(pages[1], baseURL!, view)]);
    for (const page of pages) await draw(page, WARM_UP_S);
    const samples: [number[], number[]] = [[], []];
    // Each first every other time, so that what slows the machine for a while slows both.
    for (let turn = 0; turn * TURN_S < SAMPLE_S; turn++) for (const i of turn % 2 ? ([1, 0] as const) : ([0, 1] as const)) samples[i].push(...(await draw(pages[i], TURN_S)));
    results[view] = { before: frameTimes(samples[0]), now: frameTimes(samples[1]) };
    for (const own of samples) expect(own.length).toBeGreaterThan(0);
  });
}

test.afterAll(async () => {
  const ratio = (a: number, b: number): string => `${Math.round((a / b) * 100)}%`;
  const rows = (Object.keys(results) as ReferenceViewName[]).map((view) => {
    const { before, now } = results[view]!;
    const verdict = now.p90 <= before.p90 * LOW_P90_BUDGET_FACTOR ? 'within' : '**over**';
    const times = ({ p10, p50, p90, samples }: FrameTimes): string => `${p10} | ${p50} | ${p90} | ${samples}`;
    return `| ${view} | ${times(before)} | ${times(now)} | ${ratio(now.p50, before.p50)} | ${ratio(now.p90, before.p90)} | ${verdict} |`;
  });
  const budget = `${LOW_P90_BUDGET_FACTOR * 100}%`;
  const summary = [
    '## Frame times at Low (SwiftShader, 1280×720)',
    '',
    `Wall time of a frame drawn and read back (ms), of the build before the epic (${PRE_EPIC_COMMIT.slice(0, 7)}) and of this one, ` +
      `${TURN_S} s of each in turn, ${SAMPLE_S} s of each per view after ${WARM_UP_S} s of warm-up. The verdict holds p90 to ${budget} of the old ` +
      "build's (PLAN §6). A trend only: shared runners are noisy.",
    '',
    `| View | Before: p10 | p50 | p90 | Samples | Now: p10 | p50 | p90 | Samples | p50 / before | p90 / before | p90 within ${budget} |`,
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...rows,
    '',
  ].join('\n');
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  await test.info().attach('frame-times.json', { body: JSON.stringify(results, null, 2), contentType: 'application/json' });
});

test.afterAll(async () => {
  await server?.close();
  if (!old) return;
  // Only the link, or the packages would go with it.
  unlinkSync(join(old, 'node_modules'));
  git('worktree', 'remove', '--force', old);
  rmSync(resolve(old, '..'), { recursive: true });
});
