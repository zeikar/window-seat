import { expect, test, type Page } from '@playwright/test';
import { SKY_LIGHT_RENDER_TARGETS } from './budgets';
import { RENDER_WAIT } from './timing';
import { waitFrames, watchProblems } from './views';

// The sky's image-based light (#54; src/render/light/ibl.ts): on Medium and up, the sky captured
// into a cube one face a frame, then filtered into its PMREM and projected into its SH on the GPU;
// on Low, the SH projected on the CPU. Either way it works only at startup and when the sun or
// the palette moves: none over 300 frames of a fixed palette, and one whole refresh (6 faces,
// then the PMREM and the SH) within 8 frames of a sun move, making no texture, program or
// geometry. Drawn tiny, so the frames stay quick on SwiftShader.

test.use({ viewport: { width: 320, height: 180 } });

const stats = (page: Page) => page.evaluate(() => window.__windowSeat!.skyLight!);
const memory = (page: Page) => page.evaluate(() => window.__windowSeat!.memory);

/**
 * Run the frame's update `frames` times without drawing, the ride paused (so nothing else
 * moves or streams): the sky light steps once per frame's update, as in the loop.
 */
const steps = (page: Page, frames: number) => page.evaluate((n) => window.__windowSeat!.simulate(n / 60, 1 / 60), frames);

async function open(page: Page, quality: 'low' | 'medium' | 'high'): Promise<void> {
  await page.goto(`./?seed=7&freeze=500&quality=${quality}`);
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
}

for (const [quality, size] of [
  ['medium', 64],
  ['high', 128],
] as const) {
  test(`?quality=${quality}: the sky is captured at ${size} px only at startup and on a sun change, one face a frame, keeping the old light until the new one is ready`, async ({
    page,
  }) => {
    const problems = watchProblems(page);
    await open(page, quality);
    // Startup: one whole capture, filtered once, into its targets.
    expect(await stats(page)).toEqual({
      mode: 'gpu',
      size,
      faces: 6,
      pmrems: 1,
      shPasses: 1,
      cpuFills: 0,
      pending: false,
      renderTargets: SKY_LIGHT_RENDER_TARGETS[quality],
    });

    // Frames of the loop (frozen: each runs the update), then 300 frames' updates: no work.
    await waitFrames(page, 10);
    await page.keyboard.press('Space');
    await expect.poll(() => page.evaluate(() => window.__windowSeat!.paused)).toBe(true);
    await steps(page, 300);
    expect(await stats(page)).toMatchObject({ faces: 6, pmrems: 1, shPasses: 1, pending: false });

    // A sun move: one face a frame for 6 frames while the surfaces keep the old light, then the
    // PMREM and the SH in the 7th, and nothing after. No texture, program or geometry is made.
    const shadow = () => page.evaluate(() => window.__windowSeat!.probeSurface().shadow);
    await shadow();
    const before = await memory(page);
    await page.evaluate(() => window.__windowSeat!.setSunElevation(30));
    expect(await stats(page)).toMatchObject({ faces: 6, pmrems: 1, pending: true });
    // The probe turns with the sun; the sky light and the PMREM it reads are still the old ones.
    const shadowBefore = await shadow();
    for (let frame = 1; frame <= 6; frame++) {
      await steps(page, 1);
      expect(await stats(page), `frame ${frame}`).toMatchObject({ faces: 6 + frame, pmrems: 1, shPasses: 1, pending: true });
    }
    // Still the old light on the surfaces.
    expect(await shadow()).toEqual(shadowBefore);
    await steps(page, 1);
    expect(await stats(page)).toMatchObject({ faces: 12, pmrems: 2, shPasses: 2, pending: false });
    // The sun 30° up lights the sky's every side: the new light reaches the shadow side.
    expect(await shadow()).not.toEqual(shadowBefore);
    await steps(page, 300);
    expect(await stats(page)).toMatchObject({ faces: 12, pmrems: 2, shPasses: 2, pending: false });
    await page.evaluate(() => window.__windowSeat!.readPixel(0.5, 0.5));
    expect(await memory(page)).toEqual(before);

    // In the running loop too: a sun move is captured and filtered once within a few frames.
    await page.keyboard.press('Space');
    await page.evaluate(() => window.__windowSeat!.setSunElevation(12));
    await waitFrames(page, 10);
    expect(await stats(page)).toMatchObject({ faces: 18, pmrems: 3, shPasses: 3, pending: false });
    expect(problems).toEqual([]);
  });
}

test('?quality=low: the SH is projected on the CPU at startup and on a sun change only, with no render target', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page, 'low');
  expect(await stats(page)).toEqual({
    mode: 'cpu',
    size: 0,
    faces: 0,
    pmrems: 0,
    shPasses: 0,
    cpuFills: 1,
    pending: false,
    renderTargets: SKY_LIGHT_RENDER_TARGETS.low,
  });
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.paused)).toBe(true);
  await steps(page, 300);
  expect((await stats(page)).cpuFills).toBe(1);
  const shadow = () => page.evaluate(() => window.__windowSeat!.probeSurface().shadow);
  const shadowBefore = await shadow();
  const before = await memory(page);
  await page.evaluate(() => window.__windowSeat!.setSunElevation(30));
  expect(await stats(page)).toMatchObject({ cpuFills: 2, faces: 0, pending: false });
  expect(await shadow()).not.toEqual(shadowBefore);
  await steps(page, 300);
  expect((await stats(page)).cpuFills).toBe(2);
  await page.evaluate(() => window.__windowSeat!.readPixel(0.5, 0.5));
  expect(await memory(page)).toEqual(before);
  expect(problems).toEqual([]);
});
