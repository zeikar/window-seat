import { expect, test, type Page } from '@playwright/test';
import { RENDER_WAIT } from './timing';
import { SMALL_VIEWPORT, watchProblems } from './views';

// The hour changed while riding (#152; src/render/LiveHour.ts): the frozen frame it leaves is the
// one a page loaded at that hour draws, pixel for pixel, and nothing is made for it on the GPU.
// The numbers behind it are held field by field in src/render/LiveHour.test.ts; this holds what
// only a browser draws: the sky's table, the captured sky, the shadow maps, the glass's image.

test.use({ viewport: SMALL_VIEWPORT });

/** Medium has every pass whose input an hour changes; Low has the CPU's light and no chain. */
const QUALITIES = ['low', 'medium'] as const;

async function open(page: Page, quality: string, hour: number): Promise<void> {
  await page.goto(`./?seed=7&freeze=500&quality=${quality}&sky=${hour}`);
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 2, null, RENDER_WAIT);
}

/** The frame's digest once it has held still for a few frames (the far scenery is painted over the first ones). */
const still = (page: Page): Promise<string> =>
  page.evaluate(async () => {
    const h = window.__windowSeat!;
    let last = '';
    for (let same = 0; same < 10; ) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const { digest } = h.frameDigest();
      same = digest === last ? same + 1 : 0;
      last = digest;
    }
    return last;
  });

for (const quality of QUALITIES) {
  test(`?quality=${quality}: an hour put in force while riding draws as one the page was loaded at, and makes nothing`, async ({ page }) => {
    const problems = watchProblems(page);
    await open(page, quality, 1);
    const summer = await still(page);
    await open(page, quality, 0);
    const golden = await still(page);
    expect(golden).not.toBe(summer);
    const memory = await page.evaluate(() => window.__windowSeat!.memory);
    for (const [hour, loaded] of [
      [1, summer],
      [0, golden],
    ] as const) {
      await page.evaluate((t) => window.__windowSeat!.setHour(t), hour);
      await page.waitForFunction(() => !window.__windowSeat!.hour.busy, null, RENDER_WAIT);
      expect(await still(page), `the hour ${hour}`).toBe(loaded);
      expect(await page.evaluate(() => window.__windowSeat!.memory)).toEqual(memory);
    }
    expect(problems).toEqual([]);
  });

  test(`?quality=${quality}: the sky closed over draws as a page loaded in the rain, makes nothing, and opens again on the picture it was`, async ({ page }) => {
    const problems = watchProblems(page);
    const picture = async () => ({ digest: await still(page), grid: await page.evaluate(() => window.__windowSeat!.sampleGrid(64, 36)) });
    type Picture = Awaited<ReturnType<typeof picture>>;
    const load = async (weather: string): Promise<Picture> => {
      await page.goto(`./?seed=7&freeze=500&quality=${quality}&time=day&weather=${weather}`);
      await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 2, null, RENDER_WAIT);
      return picture();
    };
    const apart = (a: Picture, b: Picture): number => Math.max(...a.grid.map((v, i) => Math.abs(v - b.grid[i]!)));
    const rain = await load('rain');
    const clear = await load('clear');
    expect(apart(clear, rain)).toBeGreaterThan(50);
    const memory = await page.evaluate(() => window.__windowSeat!.memory);
    for (const [weather, loaded] of [
      ['rain', rain],
      ['clear', clear],
    ] as const) {
      await page.evaluate((to) => window.__windowSeat!.setWeather(to), weather);
      await page.waitForFunction(() => !window.__windowSeat!.hour.busy, null, RENDER_WAIT);
      const now = await picture();
      // From Medium up a pixel here and there rounds the other way each time the captured sky is made again, of the
      // very same hour too: a block of 100 pixels, one of them a level off, is 0.01 apart.
      expect(apart(now, loaded), weather).toBeLessThan(0.1);
      if (quality === 'low') expect(now.digest, weather).toBe(loaded.digest);
      expect(await page.evaluate(() => window.__windowSeat!.memory)).toEqual(memory);
    }
    expect(problems).toEqual([]);
  });
}
