import { expect, test, type Page } from '@playwright/test';
import { RENDER_WAIT } from './timing';
import { postersPrinted, SMALL_VIEWPORT, stopLoop, waitFrames, watchProblems } from './views';

// The browser takes the page's graphics context away and gives it back (#153;
// Engine.restoreContext): a driver reset, a laptop waking, a phone short of memory. All that was
// drawn on the GPU once is gone with it, and the frozen frame must come back pixel for pixel.

test.use({ viewport: SMALL_VIEWPORT });

/** To the lamp in the tunnel after the paddies, where the glass mirrors the interior (m). */
const TO_THE_LAMP = 1157.5956313670144;

const digest = (page: Page): Promise<string> => page.evaluate(() => window.__windowSeat!.frameDigest().digest);

/** Lose the context, and have it back. */
const loseContext = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    const canvas = document.querySelector('canvas')!;
    const context = canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
    const told = (name: string) => new Promise((resolve) => canvas.addEventListener(name, resolve, { once: true }));
    const lost = told('webglcontextlost');
    context.loseContext();
    await lost;
    // Some frames without one, as a ride would have.
    await new Promise((resolve) => setTimeout(resolve, 100));
    const restored = told('webglcontextrestored');
    context.restoreContext();
    await restored;
  });

for (const quality of ['low', 'medium'] as const) {
  test(`?quality=${quality}: a lost graphics context comes back with the same picture, outside and in a tunnel, riding and paused`, async ({ page }) => {
    const problems = watchProblems(page);
    await page.goto(`./?seed=7&freeze=500&quality=${quality}`);
    await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 1, null, RENDER_WAIT);
    // The trees out of view, which the ride's first frames would paint, one each.
    await page.evaluate(() => window.__windowSeat!.paintTrees());
    await postersPrinted(page);
    await waitFrames(page, 2);
    const outside = await digest(page);
    const { programs, textures } = await page.evaluate(() => window.__windowSeat!.memory);

    await loseContext(page);
    // The trees in view are there with the first frame, and the others are painted over the next, as
    // at the start: till then a few edges in view, next to one of theirs in the atlas, are off by 1 in 255.
    await waitFrames(page, 2);
    // They were lost with the context, and come back one a frame by themselves; the rest of them at once, not to wait for sixty frames and more.
    const left = await page.evaluate(() => window.__windowSeat!.treesLeft);
    expect(left).toBeGreaterThan(10);
    await waitFrames(page, 3);
    expect(await page.evaluate(() => window.__windowSeat!.treesLeft)).toBeLessThanOrEqual(left - 3);
    await page.evaluate(() => window.__windowSeat!.paintTrees());
    await expect.poll(() => digest(page), { message: 'outside', ...RENDER_WAIT }).toBe(outside);
    expect(await page.evaluate(() => window.__windowSeat!.memory)).toMatchObject({ programs, textures });

    // Paused, one frame is drawn for the picture that stays, and no more.
    await page.evaluate((metres) => window.__windowSeat!.fastForward(metres, metres), TO_THE_LAMP);
    // The view is all there with a frame of the loop, which the pause would cut off.
    await waitFrames(page, 1);
    await page.keyboard.press('Space');
    await expect.poll(() => page.evaluate(() => window.__windowSeat!.paused)).toBe(true);
    const tunnel = await digest(page);
    const frames = await page.evaluate(() => window.__windowSeat!.frames);
    await loseContext(page);
    expect(await page.evaluate(() => window.__windowSeat!.frames)).toBe(frames + 1);
    expect(await digest(page), 'in the tunnel').toBe(tunnel);
    // three.js says so itself.
    expect(problems.filter((said) => !/Context (Lost|Restored)/.test(said))).toEqual([]);
    await stopLoop(page);
  });
}

test('what is drawn on the platforms comes back with the context, lost after it was drawn or before', async ({ page }) => {
  // By night the machine's own light shows too, which the atlas has in its alpha.
  const at = './?seed=7&freeze=2399&time=night&quality=low';
  const ready = async (): Promise<string> => {
    await postersPrinted(page);
    // The trees too, which a ride's first sixty frames would paint, one each.
    await page.evaluate(() => window.__windowSeat!.paintTrees());
    await waitFrames(page, 2);
    return digest(page);
  };
  const problems = watchProblems(page);
  await page.goto(at);
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 1, null, RENDER_WAIT);
  const drawn = await ready();
  await loseContext(page);
  await waitFrames(page, 2);
  await expect.poll(() => digest(page), { message: 'lost once drawn', ...RENDER_WAIT }).toBe(drawn);
  const own = (said: string): boolean => !/Context (Lost|Restored)/.test(said);
  expect(problems.filter(own)).toEqual([]);

  await page.goto(at);
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 0, null, RENDER_WAIT);
  await loseContext(page);
  await ready();
  await expect.poll(() => digest(page), { message: 'lost before', ...RENDER_WAIT }).toBe(drawn);
  // The advertisements put away the blank sheets they had before the loss, which went with it: WebGL says so, and does nothing.
  expect(problems.filter((said) => own(said) && !/delete: object does not belong to this context/.test(said))).toEqual([]);
  await stopLoop(page);
});
