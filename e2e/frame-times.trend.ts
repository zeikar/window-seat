import { appendFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  CI_TREND_REFERENCE,
  frameTimes,
  LOW_P90_BUDGET_FACTOR,
  PRE_EPIC_BASELINE,
  REFERENCE_VIEWS,
  referenceQuery,
  timesHeldTo,
  type FrameTimes,
  type ReferenceViewName,
} from './budgets';
import { RENDER_WAIT } from './timing';

// The frame-time trend at Low (#48): not part of the suite. e2e-tools' dispatched timing job
// runs it (`WS_TIMING=1 npx playwright test --project=timing`) and writes p10/p50/p90 per
// reference view to the job summary, with each p90's ratio to the CI runner's reference
// (CI_TREND_REFERENCE, from the same kind of runner: the verdict) and to #46's pre-epic p90
// (PLAN §6's Low budget, measured on another machine, so only indicative here). Both are held
// to LOW_P90_BUDGET_FACTOR. It never gates: shared runners are too noisy (PR #41's medians).
//
// Measured as the pre-epic baseline was (e2e/budgets.ts): 1280×720 at a pixel ratio of 1, and
// each sample the wall time of one frame drawn and waited for, `readPixel(0.5, 0.5)` (the whole
// frame, then a 1-px readback), back to back after a warm-up. SwiftShader has no timer queries,
// so `?gpu` would show only the CPU's estimate.

/** Seconds of warm-up and of sampling per view (`WS_TIMING_SECONDS` overrides the sampling). */
const WARM_UP_S = 2;
const SAMPLE_S = Number(process.env.WS_TIMING_SECONDS ?? 10);

test('frame times at Low over the reference views', async ({ page }, testInfo) => {
  const results: Partial<Record<ReferenceViewName, FrameTimes>> = {};
  for (const view of Object.keys(REFERENCE_VIEWS) as ReferenceViewName[]) {
    await page.goto(`./?${referenceQuery(view)}&quality=low`);
    await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
    const samples = await page.evaluate(
      ([warmUp, sample]) => {
        const h = window.__windowSeat!;
        const until = (end: number, out?: number[]) => {
          while (performance.now() < end) {
            const t0 = performance.now();
            h.readPixel(0.5, 0.5);
            out?.push(performance.now() - t0);
          }
        };
        until(performance.now() + warmUp * 1000);
        const out: number[] = [];
        until(performance.now() + sample * 1000, out);
        return out;
      },
      [WARM_UP_S, SAMPLE_S] as const,
    );
    results[view] = frameTimes(samples);
  }

  const ratio = (a: number, b: number): string => `${Math.round((a / b) * 100)}%`;
  const rows = (Object.keys(results) as ReferenceViewName[]).map((view) => {
    const t = results[view]!;
    const reference = CI_TREND_REFERENCE[timesHeldTo(view)].p90;
    const baseline = PRE_EPIC_BASELINE.frameMs[timesHeldTo(view)].p90;
    const verdict = t.p90 <= reference * LOW_P90_BUDGET_FACTOR ? 'within' : '**over**';
    return `| ${view} | ${t.p10} | ${t.p50} | ${t.p90} | ${t.samples} | ${ratio(t.p90, reference)} | ${ratio(t.p90, baseline)} | ${verdict} |`;
  });
  const budget = `${LOW_P90_BUDGET_FACTOR * 100}%`;
  const summary = [
    '## Frame times at Low (SwiftShader, 1280×720)',
    '',
    `Wall time of a frame drawn and read back (ms), ${SAMPLE_S} s per view after ${WARM_UP_S} s of warm-up. ` +
      `p90 as a share of the CI runner's reference p90 (CI_TREND_REFERENCE in e2e/budgets.ts) and of #46's pre-epic p90 ` +
      `(PLAN §6's budget, measured on another machine). The verdict holds p90 to ${budget} of the CI reference. ` +
      'A trend only: shared runners are noisy.',
    '',
    `| View | p10 | p50 | p90 | Samples | p90 / CI reference | p90 / #46 | p90 within ${budget} of CI reference |`,
    '|---|---|---|---|---|---|---|---|',
    ...rows,
    '',
  ].join('\n');
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  await testInfo.attach('frame-times.json', { body: JSON.stringify(results, null, 2), contentType: 'application/json' });
  for (const t of Object.values(results)) expect(t.samples).toBeGreaterThan(0);
});
