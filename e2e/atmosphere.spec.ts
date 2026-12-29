import { expect, test } from '@playwright/test';
import { ATMOSPHERE_SKY_VIEW_LUT } from '../src/config';
import { GOLDEN_HOUR } from '../src/palette';
import { skyViewDirection, skyViewInputs, skyViewRadiance, type Rgb } from '../src/render/atmosphere/skyRadiance';
import { RENDER_WAIT } from './timing';
import { postersPrinted, watchProblems } from './views';

// The sky's table (#52, #134; src/render/atmosphere/): drawn at startup, then only when the
// palette or the sun's elevation changes, never per frame, in one pass without new GPU resources;
// and its CPU mirror, which lights the haze and Low's shade, is the same sky. Drawn tiny, so 300
// frames stay quick on SwiftShader.

test.use({ viewport: { width: 320, height: 180 } });

test('the sky’s table is drawn only at startup and on a sun change, in one pass, and its CPU mirror is the same sky', async ({
  page,
}) => {
  const problems = watchProblems(page);
  await page.goto('./?seed=7&freeze=500');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
  await postersPrinted(page);
  const atmosphere = () => page.evaluate(() => window.__windowSeat!.atmosphere);
  expect((await atmosphere()).passes).toBe(1);

  // 300 frames, each a whole frame drawn (the ride stepped, the world streamed): no pass.
  const frames = await page.evaluate(() => window.__windowSeat!.frames);
  await page.evaluate(() => window.__windowSeat!.fastForward(300, 1));
  expect(await page.evaluate(() => window.__windowSeat!.frames)).toBeGreaterThanOrEqual(frames);
  expect((await atmosphere()).passes).toBe(1);

  // The sun hooks, moving it from the palette's 60°/12° to 22°/9°: a new elevation redraws the
  // sky view (1 pass), a turn or the same elevation again redraws nothing, and
  // neither makes a texture, program or geometry.
  const memory = () => page.evaluate(() => window.__windowSeat!.memory);
  const before = await memory();
  await page.evaluate(() => window.__windowSeat!.setSunElevation(9));
  expect((await atmosphere()).passes).toBe(2);
  await page.evaluate(() => window.__windowSeat!.setSunAzimuth(22));
  await page.evaluate(() => window.__windowSeat!.setSunElevation(9));
  expect(await atmosphere()).toMatchObject({ passes: 2, sunAzimuthDeg: 22, sunElevationDeg: 9 });
  await page.evaluate(() => window.__windowSeat!.readPixel(0.5, 0.5));
  expect(await memory()).toEqual(before);

  // The CPU's mirror (skyRadiance.ts), in the table's own encoding: the same to a step of 8 bits.
  const { width, height } = ATMOSPHERE_SKY_VIEW_LUT;
  const texels = [2, 60, 130, 189].flatMap((x) => [20, 53, 56, 62, 75, 90, 105].map((y) => [x, y] as const));
  const drawn = await page.evaluate((at) => at.map(([x, y]) => window.__windowSeat!.readSkyView(x, y)), texels);
  const inputs = skyViewInputs(GOLDEN_HOUR, Math.sin((9 * Math.PI) / 180));
  texels.forEach(([x, y], i) => {
    const [dy, cosAz] = skyViewDirection(x / (width - 1), y / (height - 1), [0, 0]);
    const sky = skyViewRadiance(inputs, dy, cosAz, [0, 0, 0] as Rgb).map((c) => Math.sqrt(c) * 255);
    for (let c = 0; c < 3; c++) expect(Math.abs(drawn[i]![c]! - sky[c]!), `texel ${x}, ${y}: drawn ${drawn[i]}, mirror ${sky}`).toBeLessThanOrEqual(1.5);
  });
  expect(problems).toEqual([]);
});
