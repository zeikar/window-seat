import { expect, test } from '@playwright/test';
import { drawFrozen, expectFrozenFramesIdentical, expectWithinBudget, openView, SMALL_VIEWPORT, stopLoop, VIEW_NAMES, watchProblems } from './views';

// Screenshot baselines (#48): the six reference views of e2e/budgets.ts (seed 7, frozen) at Low,
// the e2e build's default preset, at 640×360, against the PNGs in e2e/__screenshots__/. They
// guard the look: a change that moves pixels shows here, and its pull request regenerates the
// baselines on CI's runner image (docs/VERIFICATION.md, "Screenshot baselines"). Each load also
// checks Low's render budget at the view and that frozen frames are pixel-identical.

test.use({ viewport: SMALL_VIEWPORT });

/** The canvas alone: the controls and any other overlay are hidden for the screenshot. */
const CANVAS_ONLY = 'body > :not(#app), #app > :not(canvas) { visibility: hidden !important; }';

for (const view of VIEW_NAMES) {
  test(`Low at the ${view} view matches its baseline screenshot, within its render budget, frozen frames identical`, async ({
    page,
  }) => {
    const problems = watchProblems(page);
    await openView(page, view);
    expect(await page.evaluate(() => window.__windowSeat!.pipeline.path)).toBe('direct');
    // The screenshot first, and soft: the baselines job (e2e-tools.yml) writes it even when a
    // check below fails, and a mismatch still lets the checks below report.
    await page.addStyleTag({ content: CANVAS_ONLY });
    await expect.soft(page).toHaveScreenshot(`${view}.png`);
    const drawn = await drawFrozen(page);
    expectWithinBudget(drawn, 'low', view);
    expectFrozenFramesIdentical(drawn, `low at ${view}`);
    expect(problems).toEqual([]);
    await stopLoop(page);
  });
}
