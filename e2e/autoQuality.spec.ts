import { expect, test } from '@playwright/test';
import { GPU_SAMPLES_WAIT, RENDER_WAIT } from './timing';

// Auto quality (#49): `?quality=auto` measures frame times and steps the preset down on a
// sustained overload. Medium draws far slower than the 60 fps cap on SwiftShader. Where its
// Chrome has timer queries (CI's does) their results starve, so auto reads the interval
// between drawn frames there too (FrameTimeFeed), at least on Medium.

/** PLAN §6 / #49: under SwiftShader, auto settles on Low within this long. */
const SETTLE_MS = 10_000;

test('?quality=auto settles on Low within 10 s under SwiftShader; the menu and the next visit follow', async ({ page }) => {
  // Medium's start-up stall (below) on a slow runner, the 10 s, and a second load.
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('./?seed=7&freeze=500&quality=auto');
  // Medium holds the page for seconds under SwiftShader while it builds its pipelines at its
  // first draws, with or without auto (the stall auto's warm-up is for): 7 s or more, after
  // anywhere from 3 to 20 frames, then a burst of frames as the queued ones flush. The 10 s run
  // from that burst (past 30 frames), when frames flow, or from Low if auto got there first.
  await expect
    .poll(() => page.evaluate(() => (window.__windowSeat?.frames ?? 0) > 30 || window.__windowSeat?.quality.preset === 'low'), GPU_SAMPLES_WAIT)
    .toBe(true);
  expect(await page.evaluate(() => window.__windowSeat!.autoQuality)).toMatchObject({ on: true, steppedUp: false });
  const auto = page.locator('#settings-quality-auto');
  const settings = page.locator('#settings-button');

  await expect
    .poll(() => page.evaluate(() => window.__windowSeat!.quality), { timeout: SETTLE_MS })
    .toEqual({ choice: 'auto', preset: 'low', dprCap: 1 });
  expect(await page.evaluate(() => window.__windowSeat!.autoQuality)).toMatchObject({
    on: true,
    preset: 'low',
    pending: null,
    steppedDown: true,
    steppedUp: false,
  });
  expect(await page.evaluate(() => window.__windowSeat!.pipeline.path)).toBe('direct');
  // The settings menu and the button's tooltip show where auto went.
  await expect(auto).toHaveText('Auto (Low)');
  await expect(settings).toHaveAttribute('title', /Quality: Auto \(Low\)/);

  // The choice stays auto (a URL choice is not stored); the preset it settled on is kept, so
  // the next visit's auto starts on Low, not Medium.
  expect(
    await page.evaluate(() => [localStorage.getItem('window-seat.quality'), localStorage.getItem('window-seat.quality.auto')]),
  ).toEqual([null, 'low']);
  await page.reload();
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.quality.preset), RENDER_WAIT).toBe('low');
  expect(await page.evaluate(() => window.__windowSeat!.autoQuality)).toMatchObject({ on: true, preset: 'low', steppedDown: false });
  await expect(auto).toHaveText('Auto (Low)');
  expect(errors).toEqual([]);
});
