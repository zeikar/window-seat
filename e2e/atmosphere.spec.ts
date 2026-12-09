import { expect, test } from '@playwright/test';
import { RENDER_WAIT } from './timing';
import { watchProblems } from './views';

// The physical sky's tables (#52; src/render/atmosphere/): drawn at startup, then only when the
// palette or the sun changes, never per frame; the sun hooks redraw them in at most 3 passes
// without new GPU resources; and the CPU fallback (no half-float render targets) draws the same
// sky. Drawn tiny, so 300 frames stay quick on SwiftShader.

test.use({ viewport: { width: 320, height: 180 } });

type Pixel = [number, number, number, number];

/** The sky probed off screen at a few elevations and headings, clear of the sun's disc. */
const PROBES: readonly (readonly [number, number])[] = [
  [5, -60],
  [5, 0],
  [20, 40],
  [35, 150],
  [60, -120],
];

test('the atmosphere draws its tables only at startup and on a sun change, in at most 3 passes, and its CPU fallback draws the same sky', async ({
  page,
}) => {
  const problems = watchProblems(page);
  await page.goto('./?seed=7&freeze=500');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
  const atmosphere = () => page.evaluate(() => window.__windowSeat!.atmosphere);
  const startup = await atmosphere();
  expect(startup).toMatchObject({ backend: 'gpu', passes: 3, cpuFills: 0 });

  // 300 frames, each a whole frame drawn (the ride stepped, the world streamed): no pass.
  const frames = await page.evaluate(() => window.__windowSeat!.frames);
  await page.evaluate(() => window.__windowSeat!.fastForward(300, 1));
  expect(await page.evaluate(() => window.__windowSeat!.frames)).toBeGreaterThanOrEqual(frames);
  expect((await atmosphere()).passes).toBe(3);

  // The sun hooks, moving it from the palette's 60°/12° to 22°/9°: a new elevation redraws the
  // sky view (1 pass, at most 3), a turn or the same elevation again redraws nothing, and
  // neither makes a texture, program or geometry.
  const memory = () => page.evaluate(() => window.__windowSeat!.memory);
  const before = await memory();
  await page.evaluate(() => window.__windowSeat!.setSunElevation(9));
  expect((await atmosphere()).passes).toBe(4);
  await page.evaluate(() => window.__windowSeat!.setSunAzimuth(22));
  await page.evaluate(() => window.__windowSeat!.setSunElevation(9));
  expect(await atmosphere()).toMatchObject({ passes: 4, sunAzimuthDeg: 22, sunElevationDeg: 9 });
  await page.evaluate(() => window.__windowSeat!.readPixel(0.5, 0.5));
  expect(await memory()).toEqual(before);

  // The fallback: the same tables filled on the CPU and uploaded, the same sky to a few levels.
  const probe = () => page.evaluate((probes) => probes.map(([pitch, yaw]) => window.__windowSeat!.probeSky(pitch, yaw)), PROBES);
  const gpu = await probe();
  await page.evaluate(() => window.__windowSeat!.setAtmosphereBackend('cpu'));
  expect(await atmosphere()).toMatchObject({ backend: 'cpu', passes: 4, cpuFills: 1 });
  const cpu = await probe();
  gpu.forEach((grid, i) =>
    grid.forEach((p: Pixel, j) => {
      const q = cpu[i]![j]!;
      for (let c = 0; c < 3; c++) expect(Math.abs(p[c]! - q[c]!), `probe ${PROBES[i]} texel ${j}: gpu ${p}, cpu ${q}`).toBeLessThanOrEqual(3);
    }),
  );
  expect(problems).toEqual([]);
});
