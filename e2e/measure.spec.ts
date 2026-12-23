import { expect, test } from '@playwright/test';
import { SMALL_VIEWPORT } from './views';

// `?measure` (#123): the page times itself and ends with a table to copy. One shortened run
// (`?measure=short`: Low alone, a few frames at two views and a second's ride); the statistics,
// the discarding and the table's text have unit tests in src/measure/.

test.use({ viewport: SMALL_VIEWPORT, permissions: ['clipboard-read', 'clipboard-write'] });

test('a shortened ?measure run ends by itself with a table, and Copy copies it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const sent: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (request.method() !== 'GET' || !(url.protocol === 'data:' || url.hostname === 'localhost')) sent.push(`${request.method()} ${url}`);
  });
  await page.goto('./?measure=short');

  // The tab hidden for a moment in the second step, as the page sees it: that step starts again.
  await page.waitForFunction(() => {
    if (!document.querySelector('#measure')?.textContent?.includes('Step 2 of 3')) return false;
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange'));
    }
    return true;
  }, null, { timeout: 45_000 });

  const copy = page.getByRole('button', { name: 'Copy' });
  await expect(copy).toBeVisible({ timeout: 45_000 });
  await copy.click();
  await expect(page.getByText('Copied.')).toBeVisible();
  const { shown, copied, stored } = await page.evaluate(async () => ({
    shown: document.querySelector('#measure pre')!.textContent!,
    copied: await navigator.clipboard.readText(),
    stored: localStorage.length,
  }));
  expect(copied).toBe(shown);
  expect(shown).toContain('**A shortened run');
  expect(shown).not.toContain('unfinished');
  // CI's browser may have timer queries or not: either way the text says which clock it was.
  expect(shown).toMatch(/- Times: (GPU timer|no GPU timer, CPU estimate only)/);
  expect(shown).toContain('- Drawn size: Low 640×360 px (ratio 1)');
  expect(shown).toContain('- Tab hidden: 1 time;');
  for (const view of ['paddies', 'interior']) expect(shown).toMatch(new RegExp(`^\\| Low \\| ${view} \\| \\d+\\.\\d\\d \\| \\d+\\.\\d\\d \\| [1-9]\\d* \\|$`, 'm'));
  expect(shown).toMatch(/^\| Low \| \d+\.\d \| \d+ of [1-9]/m);
  // The visitor's quality choice is left alone, and nothing is sent.
  expect(stored).toBe(0);
  expect(sent).toEqual([]);
  expect(errors).toEqual([]);
});
