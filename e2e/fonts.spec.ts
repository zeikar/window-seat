import { expect, test } from '@playwright/test';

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
