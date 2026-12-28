import { expect, test } from '@playwright/test';
import { SMALL_VIEWPORT } from './views';

// `?check` (#267): the ride as ever, and what finds out on the rider's own machine what flickers and what became of the sound.
// Shortened (`?check=short`): the place as it is, and with one thing changed.

test.use({ viewport: SMALL_VIEWPORT, permissions: ['clipboard-read', 'clipboard-write'] });

test('?check shows a place drawn over and over, and tells what the sound did', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const sent: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (request.method() !== 'GET' || !(['data:', 'blob:'].includes(url.protocol) || url.hostname === 'localhost')) sent.push(`${request.method()} ${url}`);
  });
  await page.goto('./?check=short&seed=7&at=2660');
  const check = page.locator('#check');
  await expect(check).toBeVisible();
  await page.keyboard.press('m');
  await expect(page.locator('#sound-button')).toHaveAttribute('aria-pressed', 'true');

  await check.getByRole('button', { name: 'Flicker' }).click();
  await page.locator('#check-shade').click({ position: { x: 400, y: 160 } });
  await expect(check.locator('canvas')).toBeVisible({ timeout: 45_000 });
  await check.getByRole('button', { name: 'Copy text' }).click();
  await expect(check.getByText('Copied.')).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toBe(await check.locator('pre').textContent());
  expect(text).toMatch(/^\| low, as it is \| \d+×\d+ \| \d+\.\d+ \| \d+\.\d+ % \| 0\.00 % \|$/m);
  expect(text).toMatch(/keydown KeyM on the page \(button off\)/);
  expect(text).toMatch(/context 1 opened: \w+, \d+ Hz/);
  expect(errors).toEqual([]);
  expect(sent).toEqual([]);
});
