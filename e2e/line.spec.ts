import { expect, test, type Page } from '@playwright/test';
import { OPENING_STRETCH_M } from '../src/config';
import { RENDER_WAIT } from './timing';

// The line's layout through the debug handle: features and biomes for the test seed, found
// without hard-coded distances, and a frozen view at a crossing (nothing is drawn for the
// features yet; the poles and fence just leave the road clear).

const collectErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  return errors;
};

async function ready(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
}

test('the debug handle finds the next feature of each kind and the biome mix for the seed', async ({ page }) => {
  await page.goto('./?seed=7&freeze=0');
  await ready(page);
  const layout = await page.evaluate(() => {
    const h = window.__windowSeat!;
    return {
      crossing: h.nextFeature('crossing', 0),
      tunnel: h.nextFeature('tunnel', 0),
      station: h.nextFeature('station', 0),
      atStart: h.biomeAt(0),
    };
  });
  const { crossing, tunnel, station, atStart } = layout;
  expect(crossing?.kind).toBe('crossing');
  expect(tunnel?.kind).toBe('tunnel');
  expect(station?.kind).toBe('station');
  // The opening: a crossing, then a tunnel, then the first stop, all within the opening stretch.
  expect(crossing!.start).toBeGreaterThan(0);
  expect(tunnel!.start).toBeGreaterThan(crossing!.end);
  expect(station!.start).toBeGreaterThan(tunnel!.end);
  const stop = station!.kind === 'station' ? station!.stop : Number.NaN;
  expect(stop).toBeGreaterThan(station!.start);
  expect(stop).toBeLessThan(OPENING_STRETCH_M);
  const sum = Object.values(atStart).reduce((a, b) => a + b, 0);
  expect(sum).toBeCloseTo(1, 9);
  expect(await page.evaluate((d) => window.__windowSeat!.biomeAt(d).village, stop)).toBe(1);
  // Asking again gives the same answer, and an unknown kind is refused.
  expect(await page.evaluate(() => window.__windowSeat!.nextFeature('crossing', 0))).toEqual(crossing);
  const refused = await page.evaluate(() => {
    try {
      window.__windowSeat!.nextFeature('castle' as never, 0);
      return null;
    } catch (e) {
      return e instanceof RangeError ? 'RangeError' : String(e);
    }
  });
  expect(refused).toBe('RangeError');
});

test('frozen at a crossing, the view draws and no near pole stands on the road', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await page.goto('./?seed=7&freeze=0');
  await ready(page);
  const crossing = await page.evaluate(() => window.__windowSeat!.nextFeature('crossing', 0));
  expect(crossing?.kind).toBe('crossing');
  const centre = (crossing!.start + crossing!.end) / 2;

  await page.goto(`./?seed=7&freeze=${centre}`);
  await ready(page);
  expect(await page.evaluate(() => window.__windowSeat!.distance)).toBe(centre);
  // The road runs straight out of the window, across the middle of the view (its edges about
  // 0.06 of the width either side at the poles' depth). The poles either side stand clear of
  // the whole crossing (about 0.15 either side at 1280 × 720), and the line of poles carries on.
  const poles = await page.evaluate(() => window.__windowSeat!.nearPoles(2));
  expect(poles.length, JSON.stringify(poles)).toBeGreaterThan(0);
  for (const p of poles) expect(Math.abs(p.x - 0.5), JSON.stringify(poles)).toBeGreaterThan(0.1);

  const shot = await page.screenshot({ path: testInfo.outputPath('seed-7-crossing.png') });
  await testInfo.attach('seed-7-crossing', { body: shot, contentType: 'image/png' });
  expect(errors).toEqual([]);
});
