import { expect, test, type Page } from '@playwright/test';
import { drawFrozen, expectFrozenFramesIdentical, expectWithinBudget, openView, SMALL_VIEWPORT, stopLoop, VIEW_NAMES, watchProblems } from './views';

// Screenshot baselines (#48): the seven reference views of e2e/budgets.ts (seed 7, frozen) at Low,
// the e2e build's default preset, at the golden hour, two of them by day, one at dusk and one by night, at 640×360, against the PNGs in e2e/__screenshots__/. They
// guard the look: a change that moves pixels shows here, and its pull request regenerates the
// baselines on CI's runner image (docs/VERIFICATION.md, "Screenshot baselines"). Each load also
// checks Low's render budget at the view and that frozen frames are pixel-identical.

test.use({ viewport: SMALL_VIEWPORT });

/** The canvas alone: the controls and any other overlay are hidden for the screenshot. */
const CANVAS_ONLY = 'body > :not(#app), #app > :not(canvas) { visibility: hidden !important; }';

/** How many of the canvas's pixels are not opaque, in a frame drawn for it. */
const seeThroughPixels = (page: Page): Promise<number> =>
  page.evaluate(() => {
    window.__windowSeat!.frameDigest();
    const canvas = document.querySelector<HTMLCanvasElement>('#app canvas')!;
    const gl = canvas.getContext('webgl2')!;
    const data = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
    let count = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) count++;
    return count;
  });

/** The golden hour at every view; the summer afternoon (#137) where it differs most, over the water and under a roof; and dusk in the paddies and the village's lamps by night (#139). */
const SHOTS = [
  ...VIEW_NAMES.map((view) => ({ view, hour: '' })),
  ...(['paddies', 'station'] as const).map((view) => ({ view, hour: 'day' })),
  { view: 'paddies', hour: 'dusk' },
  { view: 'village', hour: 'night' },
] as const;

for (const { view, hour } of SHOTS) {
  test(`Low at the ${view} view${hour && ` ${hour === 'dusk' ? 'at' : 'by'} ${hour}`} matches its baseline screenshot, within its render budget, frozen frames identical`, async ({
    page,
  }) => {
    const problems = watchProblems(page);
    await openView(page, view, undefined, hour && `time=${hour}`);
    expect(await page.evaluate(() => window.__windowSeat!.pipeline.path)).toBe('direct');
    // The screenshot first, and soft: the baselines job (e2e-tools.yml) writes it even when a
    // check below fails, and a mismatch still lets the checks below report.
    await page.addStyleTag({ content: CANVAS_ONLY });
    await expect.soft(page).toHaveScreenshot(`${hour && `${hour}-`}${view}.png`);
    const drawn = await drawFrozen(page);
    expectWithinBudget(drawn, 'low', view);
    expectFrozenFramesIdentical(drawn, `low at ${view}`);
    // Nothing of the page shows through the canvas (#143).
    expect(await seeThroughPixels(page), `see-through pixels, low at ${view}`).toBe(0);
    expect(problems).toEqual([]);
    await stopLoop(page);
  });
}
