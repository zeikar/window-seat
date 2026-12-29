import { expect, test } from '@playwright/test';
import { nextStop } from '../src/world/line';
import { RENDER_WAIT } from './timing';
import { SMALL_VIEWPORT, waitFrames } from './views';

// The station-name font subset is fetched from the build under /window-seat/ at startup and
// becomes a usable face for the characters the name generator produces.
test('loads the station-name font subset under /window-seat/', async ({ page }) => {
  const fontResponse = page.waitForResponse((response) => response.url().endsWith('.woff2'));
  await page.goto('./');

  const response = await fontResponse;
  expect(response.status()).toBe(200);
  expect(new URL(response.url()).pathname).toMatch(/^\/window-seat\/assets\/station-names-[\w-]+\.woff2$/);

  await expect
    .poll(() =>
      page.evaluate(async () => {
        await document.fonts.ready;
        const face = [...document.fonts].find((f) => f.family.replace(/"/g, '') === 'Window Seat Station');
        return face?.status ?? 'missing';
      }),
    )
    .toBe('loaded');
  expect(await page.evaluate(() => document.fonts.check('700 32px "Window Seat Station"', '浜ノ原はまのはらHamanohara'))).toBe(
    true,
  );
});

// One lost request once left every name board blank for the visit (#278).
test('a refused font is asked for again, and the name board paints itself, in a paused ride too', async ({ page }) => {
  await page.setViewportSize(SMALL_VIEWPORT);
  let asked = 0;
  // The second is answered once the blank board has been seen, however slow the machine.
  let answer = (): void => undefined;
  const seenBlank = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/*.woff2', async (route) => {
    if (++asked === 1) return route.abort();
    await seenBlank;
    return route.continue();
  });
  const refused = page.waitForEvent('requestfailed', (request) => request.url().endsWith('.woff2'));
  await page.goto(`./?seed=7&freeze=${nextStop(7, 0).stop}`);
  await refused;
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 0, null, RENDER_WAIT);
  await waitFrames(page, 2);
  await page.keyboard.press('Space');
  const seen = () => page.evaluate(() => ({ paused: window.__windowSeat!.paused, frames: window.__windowSeat!.frames, picture: window.__windowSeat!.frameDigest().digest }));
  const blank = await seen();
  expect(blank.paused).toBe(true);
  await expect.poll(() => asked, RENDER_WAIT).toBe(2);
  answer();
  // One more frame, with the name on the board.
  await expect.poll(async () => (await seen()).frames, RENDER_WAIT).toBe(blank.frames + 1);
  expect((await seen()).picture).not.toBe(blank.picture);
  expect(await page.evaluate(() => [...document.fonts].map((f) => f.status))).toEqual(['loaded']);
});
