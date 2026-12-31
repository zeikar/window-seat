import { expect, test, type Page } from '@playwright/test';
import { RENDER_WAIT } from './timing';
import { COUNTS_VIEWPORT, postersPrinted, stopLoop, watchProblems } from './views';

// The hour changed while riding (#152; src/render/LiveHour.ts): the frozen frame it leaves is the
// one a page loaded at that hour draws, pixel for pixel, and nothing is made for it on the GPU.
// The numbers behind it are held field by field in src/render/LiveHour.test.ts; this holds what
// only a browser draws: the sky's table, the captured sky, the shadow maps, the glass's image.

// Small: a frame held still takes a dozen of them on Medium, and what is compared is a page's picture with a page's.
test.use({ viewport: COUNTS_VIEWPORT });

/** Medium has every pass whose input an hour changes; Low has the CPU's light and no chain. */
const QUALITIES = ['low', 'medium'] as const;

async function open(page: Page, query: string): Promise<void> {
  await page.goto(`./?seed=7&freeze=500&${query}`);
  await postersPrinted(page);
}

/**
 * The frame's digest once nothing is on its way into it any more: the far scenery's pictures are painted now, not one a frame, and
 * the captured sky, taken a face a frame while the frames look alike, is through. Then the loop's next frame is the same.
 */
const still = (page: Page): Promise<string> =>
  page.evaluate(async () => {
    const h = window.__windowSeat!;
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    h.paintTrees();
    await frame();
    while (h.skyLight?.pending) await frame();
    for (let last = ''; ; ) {
      await frame();
      const { digest } = h.frameDigest();
      if (digest === last) return digest;
      last = digest;
    }
  });

/** Until what was changed in the hour is all in force. */
const settled = async (page: Page): Promise<void> => void (await page.waitForFunction(() => !window.__windowSeat!.hour.busy, null, RENDER_WAIT));
const turn = async (page: Page, weather: 'clear' | 'rain'): Promise<void> => {
  await page.evaluate((to) => window.__windowSeat!.setWeather(to), weather);
  await settled(page);
};
const grid = (page: Page): Promise<number[]> => page.evaluate(() => window.__windowSeat!.sampleGrid(64, 36));
const apart = (a: number[], b: number[]): number => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));
/** The frame once it holds still, and what the GPU holds for it. */
const bytes = async (page: Page) => ({ digest: await still(page), memory: await page.evaluate(() => window.__windowSeat!.memory) });
const picture = async (page: Page) => ({ ...(await bytes(page)), grid: await grid(page) });
type Picture = Awaited<ReturnType<typeof picture>>;
function expectSame(now: Picture, loaded: Picture, quality: string): void {
  // From Medium up a pixel here and there rounds the other way each time the captured sky is made again, of the
  // very same hour too: a block is 25 pixels, and one of them a level off puts it 0.04 apart. Two in a block may be, three not.
  expect(apart(now.grid, loaded.grid)).toBeLessThan(0.1);
  if (quality === 'low') expect(now.digest).toBe(loaded.digest);
  expect(now.memory).toEqual(loaded.memory);
}

for (const quality of QUALITIES) {
  // Two pages a test, one loaded at each end, and each taken to the other's: each is held against the one that was loaded there.
  test(`?quality=${quality}: the summer hour and the golden, each put in force while riding, draw as one the page was loaded at, and make nothing`, async ({ page }) => {
    const problems = watchProblems(page);
    const ride = async (from: number, to: number) => {
      await open(page, `quality=${quality}&sky=${from}`);
      const loaded = await bytes(page);
      const look = await grid(page);
      await page.evaluate((t) => window.__windowSeat!.setHour(t), to);
      await settled(page);
      return { loaded, look, put: await bytes(page) };
    };
    const [golden, summer] = [await ride(0, 1), await ride(1, 0)];
    expect(apart(golden.look, summer.look)).toBeGreaterThan(50);
    expect(golden.put, 'summer').toEqual(summer.loaded);
    expect(summer.put, 'golden').toEqual(golden.loaded);
    expect(problems).toEqual([]);
    await stopLoop(page);
  });

  test(`?quality=${quality}: the sky closed over draws as a page loaded in the rain, opened again it is the picture it was before, and neither makes anything`, async ({ page }) => {
    const problems = watchProblems(page);
    await open(page, `quality=${quality}&time=day&weather=clear`);
    const clear = await picture(page);
    await turn(page, 'rain');
    const closed = await picture(page);
    expect(apart(closed.grid, clear.grid)).toBeGreaterThan(50);
    await turn(page, 'clear');
    expectSame(await picture(page), clear, quality);
    await open(page, `quality=${quality}&time=day&weather=rain`);
    expectSame(closed, await picture(page), quality);
    expect(problems).toEqual([]);
    await stopLoop(page);
  });
}
