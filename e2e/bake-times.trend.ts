import { appendFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { MAP_BAKE_BUDGET_MS, STARTUP_BAKE_BUDGET_MS } from './budgets';
import { RENDER_WAIT } from './timing';

// The startup bake's times against their budgets (#89): not part of the suite. e2e-tools' dispatched
// timing job runs it with the frame-time trend (`WS_TIMING=1 npx playwright test --project=timing`)
// and writes the median, fastest and slowest of several fresh loads to the job summary: Low's
// startup painting, the normal and ORM maps baked when Q first switches to Medium, and both with
// the grading LUT baked at the same switch, each against its budget (e2e/budgets.ts), with a within/over verdict on the median.
// Wall clock on a shared runner, so it never gates; e2e/look.spec.ts holds one load's maps only
// to BAKE_WALL_CLOCK_SLACK times their budget.

/** Fresh loads to take the median of (`WS_BAKE_LOADS` overrides). */
const LOADS = Number(process.env.WS_BAKE_LOADS ?? 7);

interface BakeSample {
  readonly paintMs: number;
  readonly mapsMs: number;
  readonly lutMs: number;
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

test('startup bake times against their budgets', async ({ page }, testInfo) => {
  const samples: BakeSample[] = [];
  for (let i = 0; i < LOADS; i++) {
    await page.goto('./?seed=7&freeze=500&quality=low');
    await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
    // As e2e/look.spec.ts: Low paints at startup and bakes no maps; Q to Medium bakes them, once.
    const sample = await page.evaluate(() => {
      const h = window.__windowSeat!;
      const low = { ...h.bakeTimes };
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ' }));
      h.readPixel(0.5, 0.5);
      return { preset: h.quality.preset, bakes: h.bakes, low, paintMs: h.bakeTimes.paintMs, mapsMs: h.bakeTimes.mapsMs, lutMs: h.gradeLut.bakeMs };
    });
    expect(sample.preset).toBe('medium');
    expect(sample.bakes).toBe(1);
    expect(sample.low.mapsMs).toBe(0);
    expect(sample.mapsMs).toBeGreaterThan(0);
    samples.push({ paintMs: sample.paintMs, mapsMs: sample.mapsMs, lutMs: sample.lutMs });
  }

  const row = (what: string, values: number[], budget: number): string => {
    const m = median(values);
    const verdict = m <= budget ? 'within' : '**over**';
    const ms = (v: number): string => v.toFixed(1);
    return `| ${what} | ${ms(m)} | ${ms(Math.min(...values))} | ${ms(Math.max(...values))} | ${budget} | ${Math.round((m / budget) * 100)}% | ${verdict} |`;
  };
  const summary = [
    '## Startup bake times (SwiftShader runner)',
    '',
    `Wall time (ms) over ${LOADS} fresh loads: Low's startup painting, and the normal and ORM maps baked at the first switch to Medium. ` +
      'The verdict holds the median to the budget (e2e/budgets.ts, PLAN §6). A trend only: shared runners are noisy.',
    '',
    '| Bake | Median | Fastest | Slowest | Budget | Median / budget | Median within budget |',
    '|---|---|---|---|---|---|---|',
    row('painting (Low, at startup)', samples.map((s) => s.paintMs), STARTUP_BAKE_BUDGET_MS),
    row('normal and ORM maps (at the switch)', samples.map((s) => s.mapsMs), MAP_BAKE_BUDGET_MS),
    row('all together, with the grading LUT', samples.map((s) => s.paintMs + s.mapsMs + s.lutMs), STARTUP_BAKE_BUDGET_MS),
    '',
  ].join('\n');
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  await testInfo.attach('bake-times.json', { body: JSON.stringify(samples, null, 2), contentType: 'application/json' });
});
