import { expect, test } from '@playwright/test';
import { RENDER_WAIT } from './timing';
import { SMALL_VIEWPORT } from './views';

// Auto quality (#49): `?quality=auto` measures frame times and steps the preset down on a
// sustained overload. Medium draws far slower than the 60 fps cap on SwiftShader. Here it reads
// the interval between drawn frames (FrameTimeFeed): the rate achieved against what the
// display's refresh allows. Where its Chrome has timer queries (CI's does), they are taken away.

/** PLAN §6 / #49: under SwiftShader, auto settles on Low within this long. */
const SETTLE_MS = 10_000;
/**
 * Or within this many drawn frames, on a runner so slow (about one frame a second, seen on CI) that 10 s hold no
 * more: auto judges by frames, so what it needs is 2 s of warm-up, some 5 to 8 frames to read, and 2 s over budget.
 */
const SETTLE_FRAMES = 20;

// At 640×360, like the preset tests, so Medium's start-up stays short (#48: no test takes
// longer than 60 s on CI).
test.use({ viewport: SMALL_VIEWPORT });

test('?quality=auto settles on Low within 10 s under SwiftShader, and the menu follows', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  // As in the browsers that time no frame on the GPU: a step taken on its times would be kept for the next visit.
  await page.addInitScript(() => {
    const own = WebGL2RenderingContext.prototype.getExtension as (name: string) => unknown;
    WebGL2RenderingContext.prototype.getExtension = function (this: WebGL2RenderingContext, name: string) {
      return /timer_query/.test(name) ? null : own.call(this, name);
    } as typeof WebGL2RenderingContext.prototype.getExtension;
  });
  // A ride, not a frozen view: only a ride leaves a callback undrawn to probe the display's refresh
  // (Engine's onFrame), as it does for a rider.
  await page.goto('./?seed=7&quality=auto');
  // Medium can hold the page for seconds under SwiftShader while it builds its pipelines at its
  // first draws, with or without auto (the stall auto's warm-up is for). The 10 s run from when
  // frames flow, past the first few, or from Low if auto got there first.
  await expect
    .poll(() => page.evaluate(() => (window.__windowSeat?.frames ?? 0) > 3 || window.__windowSeat?.quality.preset === 'low'), RENDER_WAIT)
    .toBe(true);
  expect(await page.evaluate(() => window.__windowSeat!.autoQuality)).toMatchObject({ on: true, steppedUp: false });

  // What auto was reading goes to the log, so a run that comes late shows why: the refresh period
  // unknown or a throttle's, the interval within budget, or too few frames.
  const reading = () => page.evaluate(() => JSON.stringify({ frames: window.__windowSeat!.frames, ...window.__windowSeat!.autoQuality }));
  console.log(`auto quality, frames flowing: ${await reading()}`);
  const state = () => page.evaluate(() => ({ quality: window.__windowSeat!.quality, frames: window.__windowSeat!.frames }));
  const from = Date.now();
  const drawn = (await state()).frames;
  let took = { ms: 0, frames: 0 };
  try {
    await expect
      .poll(
        async () => {
          const { quality, frames } = await state();
          took = { ms: Date.now() - from, frames: frames - drawn };
          return quality;
        },
        { ...RENDER_WAIT, intervals: [250] },
      )
      .toEqual({ choice: 'auto', preset: 'low', dprCap: 1 });
  } finally {
    console.log(`auto quality, ${Date.now() - from} ms later: ${await reading()}`);
  }
  expect(took.ms <= SETTLE_MS || took.frames <= SETTLE_FRAMES, `settled in ${took.ms} ms and ${took.frames} frames`).toBe(true);
  expect(await page.evaluate(() => window.__windowSeat!.autoQuality)).toMatchObject({
    on: true,
    source: 'raf',
    preset: 'low',
    pending: null,
    steppedDown: true,
    steppedUp: false,
  });
  expect(await page.evaluate(() => window.__windowSeat!.pipeline.path)).toBe('direct');
  // The settings menu and the button's tooltip show where auto went.
  await expect(page.locator('#settings-quality-auto')).toHaveText('Auto (Low)');
  await expect(page.locator('#settings-button')).toHaveAttribute('title', /Quality: Auto \(Low\)/);

  // The choice stays auto (a URL choice is not stored), and a step decided on frame intervals
  // holds for this visit only: nothing is kept for the next one.
  expect(
    await page.evaluate(() => [localStorage.getItem('window-seat.quality'), localStorage.getItem('window-seat.quality.auto.2')]),
  ).toEqual([null, null]);
  expect(errors).toEqual([]);
});
