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

  // Just above the horizon (below every cloud's base): warm, saturated amber / peach / rose.
  for (const x of [0.2, 0.5, 0.8]) {
    const pixel = await sample(x, horizonY - 0.01);
    expect(pixel[0], `horizon at ${x}: ${pixel}`).toBeGreaterThan(pixel[2]);
    expect(chroma(pixel), `horizon at ${x}: ${pixel}`).toBeGreaterThan(40);
  }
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
  // not the warm low sky and not grey. Turned 60° along the line it faces the sun's azimuth
  // (PLAN §6, "The sun"), whose glow 38° away pulls it a little towards violet and paler (hue
  // up to about 257, chroma down to about 60).
  for (const yaw of [0, -60, 60]) {
    const upper = await page.evaluate((y) => window.__windowSeat!.probeSky(50, y), yaw);
    expect(upper).toHaveLength(16);
    for (const p of upper) {
      const where = `sky 50° up, yaw ${yaw}: ${p}`;
      expect(p[2], where).toBeGreaterThan(p[0] + 40);
      expect(p[2], where).toBeGreaterThan(p[1] + 30);
      expect(hue(p), where).toBeGreaterThan(215);
      expect(hue(p), where).toBeLessThan(yaw === 60 ? 265 : 255);
      expect(chroma(p), where).toBeGreaterThan(yaw === 60 ? 50 : 60);
    }
  }

  // The surface material on the GPU (render/surface.ts): a smooth plastic sphere side-on to the
  // sun shades warm on its lit side and blue-violet (not grey, not black) on its shadow side,
  // and where the sun's mirror highlight falls, the GGX specular makes it the brightest of the
  // three, warm with the sun's colour.
  const probe = await page.evaluate(() => window.__windowSeat!.probeSurface());
  const [lr, lg, lb] = probe.lit;
  const [sr, , sb] = probe.shadow;
  const [hr, hg, hb] = probe.specular;
  for (const sample of [probe.lit, probe.shadow, probe.specular]) {
    expect(sample, `the probe drew the sphere: ${JSON.stringify(probe)}`).not.toEqual(probe.background);
  }
  expect(sb / Math.max(sr, 1), JSON.stringify(probe)).toBeGreaterThan((lb / Math.max(lr, 1)) * 1.3);
  expect(Math.max(sr, sb), JSON.stringify(probe)).toBeGreaterThan(8);
  expect(lr + lb, JSON.stringify(probe)).toBeGreaterThan(sr + sb);
  expect(sb / Math.max(sr, 1), JSON.stringify(probe)).toBeGreaterThan((hb / Math.max(hr, 1)) * 1.3);
  // Both samples are in the lit band, so the difference is the highlight: clearly brighter, in
  // the channels the lit band leaves room in (red saturates first under the warm sun).
  expect(hg + hb, JSON.stringify(probe)).toBeGreaterThan(lg + lb + 40);
  expect(hr, JSON.stringify(probe)).toBeGreaterThanOrEqual(lr);
  expect(hr, JSON.stringify(probe)).toBeGreaterThan(hb);

  await page.evaluate(() => window.__windowSeat!.setWorldVisible(true));
  const screenshot = await page.screenshot({
    fullPage: true,
    path: testInfo.outputPath('golden-hour-sky.png'),
  });
  await testInfo.attach('golden-hour-sky', { body: screenshot, contentType: 'image/png' });

  expect(problems).toEqual([]);
});
