import { expect, test } from '@playwright/test';
import { RENDER_WAIT } from './timing';

// Auto quality (#49): `?quality=auto` measures frame times and steps the preset down on a
// sustained overload. SwiftShader has no timer queries, so this runs the fallback: the interval
// between drawn frames, against the 60 fps cap. Medium draws far slower than that on the CPU.

/** PLAN §6 / #49: under SwiftShader, auto settles on Low within this long. */
const SETTLE_MS = 10_000;

test('?quality=auto settles on Low within 10 s under SwiftShader; the menu and the next visit follow', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('./?seed=7&freeze=500&quality=auto');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(0);

  // A first visit: auto starts on Medium and warms up.
  expect(await page.evaluate(() => window.__windowSeat!.autoQuality)).toMatchObject({ on: true, steppedDown: false, steppedUp: false });
  const auto = page.locator('#settings-quality-auto');
  const settings = page.locator('#settings-button');

  // Timed from the first frame, when auto starts measuring.
  await expect
    .poll(() => page.evaluate(() => window.__windowSeat!.quality), { timeout: SETTLE_MS })
    .toEqual({ choice: 'auto', preset: 'low', dprCap: 1 });
  expect(await page.evaluate(() => window.__windowSeat!.autoQuality)).toMatchObject({
    on: true,
    preset: 'low',
    pending: null,
    source: 'raf',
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
