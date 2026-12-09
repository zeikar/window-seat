import { expect, test } from '@playwright/test';
import { PRESETS, type QualityPreset } from '../src/render/quality';
import { expectFrozenFramesIdentical, expectWithinBudget, openView, SMALL_VIEWPORT, VIEW_NAMES, watchProblems } from './views';

// Smoke tests of the presets above Low (#48), at every reference view of e2e/budgets.ts:
// `?quality=medium|high|ultra` at 640×360, frozen, a few frames each. Each draws through its
// HDR target with its MSAA samples and no WebGL, shader or page error, draws into exactly its
// render targets, stays within its render budget (programs among the counts), and frozen frames
// are pixel-identical. Low's views are checked with its screenshots (e2e/screens.spec.ts).

test.use({ viewport: SMALL_VIEWPORT });

const PRESETS_ABOVE_LOW: readonly QualityPreset[] = ['medium', 'high', 'ultra'];

for (const preset of PRESETS_ABOVE_LOW) {
  test.describe(`?quality=${preset}`, () => {
    for (const view of VIEW_NAMES) {
      test(`at the ${view} view: draws without errors, within its render budget, frozen frames identical`, async ({ page }) => {
        const problems = watchProblems(page);
        await openView(page, view, preset);
        expect(await page.evaluate(() => window.__windowSeat!.pipeline)).toMatchObject({
          path: PRESETS[preset].renderPath,
          samples: PRESETS[preset].msaaSamples,
        });
        await expectWithinBudget(page, preset, view);
        await expectFrozenFramesIdentical(page, `${preset} at ${view}`);
        expect(problems).toEqual([]);
      });
    }
  });
}
