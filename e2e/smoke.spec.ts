import { expect, test } from '@playwright/test';

test('loads under /window-seat/ with a WebGL2 canvas', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  const response = await page.goto('./');
  expect(response?.status()).toBe(200);
  expect(new URL(page.url()).pathname).toBe('/window-seat/');

  const canvas = page.locator('#app canvas');
  await expect(canvas).toBeVisible();

  const box = await canvas.boundingBox();
  const viewport = page.viewportSize();
  expect(box?.width).toBe(viewport?.width);
  expect(box?.height).toBe(viewport?.height);

  // The renderer got a WebGL2 context under SwiftShader (read through the e2e debug handle).
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.webgl2)).toBe(true);

  expect(errors).toEqual([]);
});
