import { expect, test, type Page } from '@playwright/test';
import { GPU_SAMPLES_WAIT, RENDER_WAIT } from './timing';

const collectErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
};

test('the frame loop draws continuously', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('./');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(10);
  expect(errors).toEqual([]);
});

test('resizing keeps the canvas on the viewport and the camera aspect at width / height', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('./');
  const canvas = page.locator('#app canvas');
  await expect(canvas).toBeVisible();

  for (const size of [
    { width: 900, height: 500 },
    { width: 480, height: 820 },
    { width: 1366, height: 768 },
  ]) {
    await page.setViewportSize(size);

    await expect
      .poll(async () => {
        const box = await canvas.boundingBox();
        return { width: box?.width, height: box?.height };
      })
      .toEqual(size);

    await expect
      .poll(() =>
        page.evaluate(() => {
          const h = window.__windowSeat;
          return h && { aspect: h.cameraAspect, width: h.width, height: h.height };
        }),
      )
      .toEqual({ aspect: size.width / size.height, width: size.width, height: size.height });

    // The drawing buffer follows the viewport at the (capped) pixel ratio.
    const buffer = await canvas.evaluate((el: HTMLCanvasElement) => ({ w: el.width, h: el.height }));
    const ratio = await page.evaluate(() => window.__windowSeat?.pixelRatio ?? 0);
    expect(ratio).toBeLessThanOrEqual(2);
    expect(buffer).toEqual({ w: Math.floor(size.width * ratio), h: Math.floor(size.height * ratio) });
  }

  expect(errors).toEqual([]);
});

test.describe('on a 3x display', () => {
  test.use({ deviceScaleFactor: 3 });

  test('the pixel ratio is capped at 2', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('./');
    const canvas = page.locator('#app canvas');
    await expect(canvas).toBeVisible();

    expect(await page.evaluate(() => window.devicePixelRatio)).toBe(3);
    await expect.poll(() => page.evaluate(() => window.__windowSeat?.pixelRatio)).toBe(2);

    const viewport = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    const buffer = await canvas.evaluate((el: HTMLCanvasElement) => ({ w: el.width, h: el.height }));
    expect(buffer).toEqual({ w: Math.floor(viewport.w * 2), h: Math.floor(viewport.h * 2) });
    expect(errors).toEqual([]);
  });
});

test('the GPU timer overlay appears with ?gpu', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('./?gpu');
  const overlay = page.locator('#gpu-timer');
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText(
    /frame \d+\.\d\d ms · avg \d+\.\d\d · worst \d+\.\d\d/,
    GPU_SAMPLES_WAIT,
  );
  expect(errors).toEqual([]);
});

test('the GPU timer overlay is absent without ?gpu', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('./');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(0);
  await expect(page.locator('#gpu-timer')).toHaveCount(0);
  expect(errors).toEqual([]);
});
