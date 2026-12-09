import { expect, test } from '@playwright/test';
import { RENDER_WAIT } from './timing';

type Pixel = [number, number, number, number];

const hue = ([r, g, b]: Pixel): number => {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
};
const chroma = ([r, g, b]: Pixel): number => Math.max(r, g, b) - Math.min(r, g, b);

test('the golden-hour sky renders with clouds and no WebGL errors', async ({ page }, testInfo) => {
  const problems: string[] = [];
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    const text = msg.text();
    // Three.js reports shader compile and link failures, and WebGL its errors, on the console.
    // Driver performance notes (a read-back stalls the GPU) are not errors.
    if (/GL Driver Message \(OpenGL, Performance/.test(text)) return;
    if (msg.type() === 'error' || /webgl|shader|three\./i.test(text)) {
      problems.push(`${msg.type()}: ${text}`);
    }
  });

  await page.goto('./');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(10);

  const state = await page.evaluate(() => {
    const h = window.__windowSeat;
    return h && { clouds: h.clouds, cloudsInView: h.cloudsInView, bakes: h.bakes };
  });
  expect(state?.clouds).toBeGreaterThan(0);
  expect(state?.cloudsInView).toBeGreaterThan(0);
  // The textures were painted exactly once, at startup, however many frames have run.
  expect(state?.bakes).toBe(1);

  // The sky is seen through the carriage window: the camera looks level, so the horizon is
  // straight out, a little above the canvas's middle. The streamed world's ridges stand there,
  // so look at the sky alone.
  await page.evaluate(() => window.__windowSeat!.setWorldVisible(false));
  const sample = (x: number, y: number): Promise<Pixel> =>
    page.evaluate(([px, py]) => window.__windowSeat!.readPixel(px, py), [x, y] as const);
  const horizonY = await page.evaluate(() => window.__windowSeat!.horizonY);

  // Just above the horizon (below every cloud's base): warm, saturated amber / peach / rose,
  // frame right (towards the sun) included. The physical sky (#52) keeps it: its art direction
  // pulls the hue to the palette's horizon colours.
  const expectWarmHorizon = async (where: string): Promise<void> => {
    for (const x of [0.2, 0.5, 0.8]) {
      const pixel = await sample(x, horizonY - 0.01);
      expect(pixel[0], `${where}, horizon at ${x}: ${pixel}`).toBeGreaterThan(pixel[2]);
      expect(chroma(pixel), `${where}, horizon at ${x}: ${pixel}`).toBeGreaterThan(40);
    }
  };
  await expectWarmHorizon('the palette’s sun');
  // Higher up, in the top of the big window (the high sky is above it, behind the luggage
  // rack and ads): the palette's cool tones, the blue-violet of the upper sky and the
  // lavender of the cloud undersides, somewhere across it.
  const grid: [number, number][] = [];
  for (let y = 0.16; y < horizonY - 0.06; y += 0.015) for (let x = 0.06; x < 0.95; x += 0.02) grid.push([x, y]);
  const upperWindow = await page.evaluate((points) => window.__windowSeat!.readPixels(points), grid);
  const cool = upperWindow.filter((p) => p[2] > p[0] && hue(p) > 200 && hue(p) < 290 && chroma(p) > 40);
  expect(cool.length, `upper window: ${JSON.stringify(upperWindow.slice(0, 40))}`).toBeGreaterThan(5);

  // The upper sky, which the carriage's ceiling and ads hide from the real view: rendered off
  // screen from the eye, 35–65° up, out of the window and turned either way along the line. It
  // is the palette's clear blue-violet everywhere (its skyUpper and skyTop, hue about 227–236),
  // not the warm low sky and not grey.
  const expectBlueVioletUpperSky = async (where: string): Promise<void> => {
    for (const yaw of [0, -60, 60]) {
      const upper = await page.evaluate((y) => window.__windowSeat!.probeSky(50, y), yaw);
      expect(upper).toHaveLength(16);
      for (const p of upper) {
        const at = `${where}, sky 50° up, yaw ${yaw}: ${p}`;
        expect(p[2], at).toBeGreaterThan(p[0] + 40);
        expect(p[2], at).toBeGreaterThan(p[1] + 30);
        expect(hue(p), at).toBeGreaterThan(215);
        expect(hue(p), at).toBeLessThan(255);
        expect(chroma(p), at).toBeGreaterThan(60);
      }
    }
  };
  await expectBlueVioletUpperSky('the palette’s sun');

  // And with the sun where PLAN §6 puts it (azimuth 60°, elevation 12°: off frame right, where
  // #50 moves the palette's), through the debug hooks: the same warm horizon and blue-violet
  // upper sky, the yaw-60 probe now straight above the sun.
  const palette = await page.evaluate(() => window.__windowSeat!.atmosphere);
  await page.evaluate(() => {
    window.__windowSeat!.setSunAzimuth(60);
    window.__windowSeat!.setSunElevation(12);
  });
  await expectWarmHorizon('the sun at 60°/12°');
  await expectBlueVioletUpperSky('the sun at 60°/12°');
  await page.evaluate(([az, el]) => {
    window.__windowSeat!.setSunAzimuth(az);
    window.__windowSeat!.setSunElevation(el);
  }, [palette.sunAzimuthDeg, palette.sunElevationDeg] as const);

  // The surface material on the GPU: a sphere side-on to the sun shades warm on its lit side and
  // blue-violet (not grey, not black) on its shadow side. Where the sun's mirror highlight falls
  // it is in the lit band, warm as the lit side (the material has no specular term yet; the
  // surface material of #50 makes it the brightest sample).
  const probe = await page.evaluate(() => window.__windowSeat!.probeSurface());
  const [lr, , lb] = probe.lit;
  const [sr, , sb] = probe.shadow;
  const [hr, , hb] = probe.specular;
  for (const sample of [probe.lit, probe.shadow, probe.specular]) {
    expect(sample, `the probe drew the sphere: ${JSON.stringify(probe)}`).not.toEqual(probe.background);
  }
  expect(sb / Math.max(sr, 1), JSON.stringify(probe)).toBeGreaterThan((lb / Math.max(lr, 1)) * 1.3);
  expect(Math.max(sr, sb), JSON.stringify(probe)).toBeGreaterThan(8);
  expect(lr + lb, JSON.stringify(probe)).toBeGreaterThan(sr + sb);
  expect(sb / Math.max(sr, 1), JSON.stringify(probe)).toBeGreaterThan((hb / Math.max(hr, 1)) * 1.3);
  expect(hr + hb, JSON.stringify(probe)).toBeGreaterThan(sr + sb);

  await page.evaluate(() => window.__windowSeat!.setWorldVisible(true));
  const screenshot = await page.screenshot({
    fullPage: true,
    path: testInfo.outputPath('golden-hour-sky.png'),
  });
  await testInfo.attach('golden-hour-sky', { body: screenshot, contentType: 'image/png' });

  expect(problems).toEqual([]);
});
