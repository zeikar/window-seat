import { expect, test, type Page } from '@playwright/test';
import { CLOUD_LANES, IBL_REFRESH_DRIFT_DEG } from '../src/config';
import { SKY_LIGHT_GPU_TARGETS } from '../src/render/light/ibl';
import { SKY_LIGHT_RENDER_TARGETS } from './budgets';
import { RENDER_WAIT } from './timing';
import { waitFrames, watchProblems } from './views';

// The sky's image-based light (#54; src/render/light/ibl.ts): on Medium and up, the sky captured
// into a cube one face a frame, then filtered into its PMREM and projected into its SH on the GPU;
// on Low, the SH projected on the CPU. Either way it works only at startup and when the sun or
// the palette moves, or the clouds have slid on: none over 300 frames of a fixed palette, and one whole refresh (6 faces,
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
      pmremSize: size,
      faces: 6,
      pmrems: 1,
      cpuFills: 0,
      gpuSetups: 1,
      pending: false,
      renderTargets: SKY_LIGHT_RENDER_TARGETS[quality],
    });

    // The startup light reaches the shadow side: about as bright as the palette's flat tint would
    // light it, never black (an SH projected from no capture would be), and bluer than it by the sky.
    const probe = await page.evaluate(() => {
      const { shadow, shadowFlatSky } = window.__windowSeat!.probeSurface();
      return { shadow, flat: shadowFlatSky };
    });
    const [r, , b] = probe.shadow;
    const [fr, , fb] = probe.flat;
    const where = JSON.stringify(probe);
    expect(Math.max(...probe.shadow.slice(0, 3)), where).toBeGreaterThan(Math.max(...probe.flat.slice(0, 3)) * 0.8);
    expect(b! / r!, where).toBeGreaterThan((fb! / fr!) * 1.03);
    expect(b! / r!, where).toBeGreaterThan(1.25);

    // Frames of the loop (frozen: each runs the update), then 300 frames' updates: no work.
    await waitFrames(page, 10);
    await page.keyboard.press('Space');
    await expect.poll(() => page.evaluate(() => window.__windowSeat!.paused)).toBe(true);
    await steps(page, 300);
    expect(await stats(page)).toMatchObject({ faces: 6, pmrems: 1, pending: false });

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
      expect(await stats(page), `frame ${frame}`).toMatchObject({ faces: 6 + frame, pmrems: 1, pending: true });
    }
    // Still the old light on the surfaces.
    expect(await shadow()).toEqual(shadowBefore);
    await steps(page, 1);
    expect(await stats(page)).toMatchObject({ faces: 12, pmrems: 2, pending: false });
    // The sun 30° up lights the sky's every side: the new light reaches the shadow side.
    expect(await shadow()).not.toEqual(shadowBefore);
    await steps(page, 300);
    expect(await stats(page)).toMatchObject({ faces: 12, pmrems: 2, pending: false });
    await page.evaluate(() => window.__windowSeat!.readPixel(0.5, 0.5));
    expect(await memory(page)).toEqual(before);

    // In the running loop too: a sun move is captured and filtered once within a few frames.
    await page.keyboard.press('Space');
    await page.evaluate(() => window.__windowSeat!.setSunElevation(12));
    await waitFrames(page, 10);
    expect(await stats(page)).toMatchObject({ faces: 18, pmrems: 3, pending: false });
    expect(problems).toEqual([]);
  });
}

test('?quality=medium: a sun moved every frame still gets a new light every 7 frames, the move during a capture caught up after it, and the clouds one when they have slid on', async ({
  page,
}) => {
  const problems = watchProblems(page);
  await open(page, 'medium');
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.paused)).toBe(true);
  await steps(page, 10);
  const start = await stats(page);
  expect(start).toMatchObject({ pmrems: 1, pending: false });
  const elevation = await page.evaluate(() => window.__windowSeat!.atmosphere.sunElevationDeg);
  // A degree a frame (over IBL_REFRESH_MIN_DEG): each capture is overtaken by the sun, yet each
  // is filtered, and the next starts at once from the sun then.
  for (let frame = 1; frame <= 20; frame++) {
    await page.evaluate((deg) => window.__windowSeat!.setSunElevation(deg), elevation + frame);
    await steps(page, 1);
  }
  const moving = await stats(page);
  expect(moving.pmrems - start.pmrems).toBeGreaterThanOrEqual(2);
  expect(moving.pending).toBe(true);
  // The sun still: the capture under way began before the last moves, so it is filtered and one
  // more is made for the sun now; then nothing.
  await steps(page, 8);
  const settled = await stats(page);
  expect(settled).toMatchObject({ pmrems: moving.pmrems + 2, pending: false, renderTargets: SKY_LIGHT_RENDER_TARGETS.medium });
  await steps(page, 60);
  expect(await stats(page)).toMatchObject({ pmrems: settled.pmrems, faces: settled.faces, pending: false });
  // A move under IBL_REFRESH_MIN_DEG is no move: the light keeps up within a sun's width.
  await page.evaluate((deg) => window.__windowSeat!.setSunElevation(deg), elevation + 20.3);
  expect(await stats(page)).toMatchObject({ pending: false });
  // The clouds slide on, here with the wind alone (the towers' lane, by the clock): nothing until
  // they are IBL_REFRESH_DRIFT_DEG from where they were captured, then one new light.
  const wind = CLOUD_LANES.find((lane) => lane.kind === 'tower')!.windDegPerMin / 60;
  const drift = (deg: number) => page.evaluate((s) => window.__windowSeat!.simulate(s, 0.1), deg / wind);
  await drift(IBL_REFRESH_DRIFT_DEG * 0.7);
  expect(await stats(page)).toMatchObject({ pmrems: settled.pmrems, pending: false });
  await drift(IBL_REFRESH_DRIFT_DEG * 0.5);
  expect(await stats(page)).toMatchObject({ pmrems: settled.pmrems + 1, faces: settled.faces + 6, pending: false });
  expect(problems).toEqual([]);
});

test('?quality=medium: a preset switch keeps the old environment until the new size is filtered, one face a frame, and a round trip through Low leaves the textures as they were', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const problems = watchProblems(page);
  await open(page, 'medium');
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.paused)).toBe(true);
  await steps(page, 10);
  const textures = () =>
    page.evaluate(() => {
      window.__windowSeat!.readPixel(0.5, 0.5);
      return window.__windowSeat!.memory.textures;
    });
  const before = await textures();
  const pressQ = () => page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ' })));
  // Medium → High: the 128 px capture under way, the 64 px PMREM still the surfaces'.
  // Step until the new size is filtered: at most 7 frames (the paused view's redraw at the switch
  // may run one), the old size's PMREM the surfaces' until the last.
  const untilFiltered = async (size: number, old: number): Promise<void> => {
    for (let frame = 0; frame < 7 && (await stats(page)).pending; frame++) {
      expect(await stats(page), `frame ${frame}`).toMatchObject({ size, pmremSize: old, renderTargets: SKY_LIGHT_GPU_TARGETS });
      await steps(page, 1);
    }
    expect(await stats(page)).toMatchObject({ size, pmremSize: size, pending: false, renderTargets: SKY_LIGHT_GPU_TARGETS });
  };
  await pressQ();
  expect(await stats(page)).toMatchObject({ mode: 'gpu', size: 128, pmremSize: 64, pending: true, renderTargets: SKY_LIGHT_RENDER_TARGETS.high });
  await untilFiltered(128, 64);
  // High → Ultra → Auto (Medium), each filtered in its turn; then Low frees every target.
  for (const [size, old] of [
    [256, 128],
    [64, 256],
  ] as const) {
    await pressQ();
    expect(await stats(page)).toMatchObject({ size, pmremSize: old, pending: true });
    await untilFiltered(size, old);
  }
  await pressQ();
  expect(await page.evaluate(() => window.__windowSeat!.quality.preset)).toBe('low');
  expect(await stats(page)).toMatchObject({ mode: 'cpu', size: 0, pmremSize: 0, pending: false, renderTargets: 0, gpuSetups: 1 });
  // Low → Medium: nothing to keep, so the whole light at once, by the passes made at startup
  // (kept on Low without their targets), so the switch compiles none of theirs (Low's own first
  // visit compiles Low's programs, which three keeps, so the program count is no measure here).
  await pressQ();
  expect(await stats(page)).toMatchObject({ mode: 'gpu', size: 64, pmremSize: 64, pending: false, renderTargets: SKY_LIGHT_GPU_TARGETS, gpuSetups: 1 });
  expect(await textures()).toBe(before);
  expect(problems).toEqual([]);
});

test('?quality=low: the SH is projected on the CPU at startup and on a sun change only, with no render target', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page, 'low');
  expect(await stats(page)).toEqual({
    mode: 'cpu',
    size: 0,
    pmremSize: 0,
    faces: 0,
    pmrems: 0,
    gpuSetups: 0,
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
