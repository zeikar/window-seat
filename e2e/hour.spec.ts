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

test('?quality=low: every season put in force while riding leaves summer as it was, makes nothing, and is as one the page was loaded in (#360)', async ({ page }) => {
  const problems = watchProblems(page);
  const put = (season: 'summer' | 'autumn' | 'winter' | 'spring') => page.evaluate((to) => window.__windowSeat!.putSeason(to), season);
  await open(page, 'quality=low&time=day');
  // And every texel of the trees' pictures (#361), painted again in place.
  const all = async () => ({ ...(await bytes(page)), trees: await page.evaluate(() => window.__windowSeat!.treesDigest()) });
  const summer = await all();
  expect(summer.trees).toContain('1024x4096 ');
  await put('summer');
  expect(await all()).toEqual(summer);
  for (const season of ['autumn', 'winter', 'spring'] as const) {
    await put(season);
    expect(await page.evaluate(() => window.__windowSeat!.season)).toBe(season);
    const late = await all();
    await put('summer');
    expect(await all(), `summer after ${season}`).toEqual(summer);
    if (season !== 'autumn') continue;
    await open(page, `quality=low&time=day&season=${season}`);
    expect(await page.evaluate(() => window.__windowSeat!.season)).toBe(season);
    expect(await all(), season).toEqual(late);
    await put('summer');
    expect(await all(), `summer on a page loaded in ${season}`).toEqual(summer);
  }
  expect(problems).toEqual([]);
  await stopLoop(page);
});

test('?quality=medium: heard out of sight, the ride through a passing hour and into the rain draws nothing, and is seen again as it is then (#334)', async ({ page }) => {
  const problems = watchProblems(page);
  await page.addInitScript(() => {
    let visibility: DocumentVisibilityState = 'visible';
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => visibility });
    const count = { draws: 0 };
    Object.assign(window, {
      __count: count,
      __show: (state: DocumentVisibilityState) => {
        visibility = state;
        document.dispatchEvent(new Event('visibilitychange'));
      },
    });
    // Of any kind and into any target: the picture, the captured sky, its table, the glass's image, a tree's.
    const gl = WebGL2RenderingContext.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const draw = gl[name]!;
      gl[name] = function (...args) {
        count.draws++;
        return draw.apply(this, args);
      };
    }
  });
  // Three minutes before the rain, two before the day turns, and a tunnel on the way, whose dark the glass's image would be drawn for.
  await page.goto('./?seed=100&at=3500&quality=medium&time=auto&weather=auto');
  await postersPrinted(page);
  await page.keyboard.press('m');
  const look = () =>
    page.evaluate(() => {
      const h = window.__windowSeat!;
      return { frames: h.frames, distance: h.distance, share: h.day.share, overcast: h.weather.overcast, draws: (window as unknown as { __count: { draws: number } }).__count.draws };
    });
  const hide = await page.evaluate(() => {
    const grid = window.__windowSeat!.sampleGrid(16, 9);
    (window as unknown as { __show(state: string): void }).__show('hidden');
    return grid;
  });
  const from = await look();
  // Most of the way at once; then the sound takes it on.
  const there = await page.evaluate(() => {
    const h = window.__windowSeat!;
    while (!(h.weather.overcast > 0.3) && h.distance < 7000) h.simulate(5, 0.1, false);
    return h.distance;
  });
  await expect.poll(async () => (await look()).distance, RENDER_WAIT).toBeGreaterThan(there + 10);
  const { frames, draws, share, overcast } = await look();
  expect({ frames, draws }).toEqual({ frames: from.frames, draws: from.draws });
  expect([from.share, from.overcast]).toEqual([0, 0]);
  expect(Math.min(share, overcast)).toBeGreaterThan(0.05);
  const back = await page.evaluate(() => {
    const h = window.__windowSeat!;
    const { frames } = h;
    (window as unknown as { __show(state: string): void }).__show('visible');
    const drawn = h.frames - frames;
    const { busy } = h.hour;
    const first = h.sampleGrid(16, 9);
    // The train as good as stands while whatever were still on its way came into force.
    for (let i = 0; i < 10; i++) h.simulate(1e-6, 1e-6);
    return { drawn, busy, first, then: h.sampleGrid(16, 9) };
  });
  expect([back.drawn, back.busy]).toEqual([1, false]);
  // In broad blocks: a pixel here and there of the paddies' water is another at every step, however small.
  expect(apart(back.first, back.then)).toBeLessThan(1);
  expect(apart(back.first, hide)).toBeGreaterThan(50);
  expect(problems).toEqual([]);
  await stopLoop(page);
});
