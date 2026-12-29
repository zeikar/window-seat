import { expect, test, type Page } from '@playwright/test';
import { RENDER_WAIT } from './timing';
import { postersPrinted, SMALL_VIEWPORT, watchProblems } from './views';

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
  await postersPrinted(page);
}

/**
 * The frame's digest once nothing is on its way into it any more: the far scenery's pictures are painted now, not one a frame, and
 * the captured sky, taken a face a frame while the frames look alike, is through. Then two frames more are the same.
 */
const still = (page: Page): Promise<string> =>
  page.evaluate(async () => {
    const h = window.__windowSeat!;
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    h.paintTrees();
    await frame();
    while (h.skyLight?.pending) await frame();
    let last = '';
    for (let same = 0; same < 2; ) {
      await frame();
      const { digest } = h.frameDigest();
      same = digest === last ? same + 1 : 0;
      last = digest;
    }
    return last;
  });

const openIn = async (page: Page, quality: string, weather: string): Promise<void> => {
  await page.goto(`./?seed=7&freeze=500&quality=${quality}&time=day&weather=${weather}`);
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 2, null, RENDER_WAIT);
  await postersPrinted(page);
};
const turn = async (page: Page, weather: 'clear' | 'rain'): Promise<void> => {
  await page.evaluate((to) => window.__windowSeat!.setWeather(to), weather);
  await page.waitForFunction(() => !window.__windowSeat!.hour.busy, null, RENDER_WAIT);
};
const grid = (page: Page): Promise<number[]> => page.evaluate(() => window.__windowSeat!.sampleGrid(64, 36));
const apart = (a: number[], b: number[]): number => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));
/** The frame once it holds still, and what the GPU holds for it. */
const picture = async (page: Page) => ({ digest: await still(page), grid: await grid(page), memory: await page.evaluate(() => window.__windowSeat!.memory) });
type Picture = Awaited<ReturnType<typeof picture>>;
function expectSame(now: Picture, loaded: Picture, quality: string): void {
  // From Medium up a pixel here and there rounds the other way each time the captured sky is made again, of the
  // very same hour too: a block of 100 pixels, one of them a level off, is 0.01 apart.
  expect(apart(now.grid, loaded.grid)).toBeLessThan(0.1);
  if (quality === 'low') expect(now.digest).toBe(loaded.digest);
  expect(now.memory).toEqual(loaded.memory);
}

for (const quality of QUALITIES) {
  // Each way and each weather in a test of its own, as each picture held still is slow on Medium.
  for (const [name, from, to] of [
    ['summer', 0, 1],
    ['golden', 1, 0],
  ] as const) {
    test(`?quality=${quality}: the ${name} hour put in force while riding draws as one the page was loaded at, and makes nothing`, async ({ page }) => {
      const problems = watchProblems(page);
      await open(page, quality, to);
      const loaded = await picture(page);
      await open(page, quality, from);
      expect(apart(await grid(page), loaded.grid)).toBeGreaterThan(50);
      await page.evaluate((t) => window.__windowSeat!.setHour(t), to);
      await page.waitForFunction(() => !window.__windowSeat!.hour.busy, null, RENDER_WAIT);
      expect(await picture(page)).toEqual(loaded);
      expect(problems).toEqual([]);
    });
  }

  test(`?quality=${quality}: the sky closed over draws as a page loaded in the rain, and makes nothing`, async ({ page }) => {
    const problems = watchProblems(page);
    await openIn(page, quality, 'rain');
    const rain = await picture(page);
    await openIn(page, quality, 'clear');
    expect(apart(await grid(page), rain.grid)).toBeGreaterThan(50);
    await turn(page, 'rain');
    expectSame(await picture(page), rain, quality);
    expect(problems).toEqual([]);
  });

  test(`?quality=${quality}: the sky opened again is the picture it was before the rain, and makes nothing`, async ({ page }) => {
    const problems = watchProblems(page);
    await openIn(page, quality, 'clear');
    const clear = await picture(page);
    await turn(page, 'rain');
    expect(apart(await grid(page), clear.grid)).toBeGreaterThan(50);
    await turn(page, 'clear');
    expectSame(await picture(page), clear, quality);
    expect(problems).toEqual([]);
  });
}
