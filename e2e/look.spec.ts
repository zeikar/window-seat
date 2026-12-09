import { expect, test } from '@playwright/test';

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
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0)).toBeGreaterThan(10);

  const state = await page.evaluate(() => {
    const h = window.__windowSeat;
    return h && { clouds: h.clouds, cloudsInView: h.cloudsInView, bakes: h.bakes };
  });
  expect(state?.clouds).toBeGreaterThan(0);
  expect(state?.cloudsInView).toBeGreaterThan(0);
  // The textures were painted exactly once, at startup, however many frames have run.
  expect(state?.bakes).toBe(1);

  // The camera looks at the horizon, so the canvas's middle row is the horizon line. The
  // streamed world's ridges stand there, so look at the sky alone.
  await page.evaluate(() => window.__windowSeat!.setWorldVisible(false));
  const sample = (x: number, y: number): Promise<Pixel> =>
    page.evaluate(([px, py]) => window.__windowSeat!.readPixel(px, py), [x, y] as const);

  // Just above the horizon (below every cloud's base): warm, saturated amber / peach / rose.
  for (const x of [0.1, 0.5, 0.9]) {
    const pixel = await sample(x, 0.49);
    expect(pixel[0], `horizon at ${x}: ${pixel}`).toBeGreaterThan(pixel[2]);
    expect(chroma(pixel), `horizon at ${x}: ${pixel}`).toBeGreaterThan(40);
  }
  // The top of the sky: a clear blue-violet somewhere along the top edge (clouds may cover some).
  const top = await Promise.all([0.05, 0.3, 0.5, 0.7, 0.95].map((x) => sample(x, 0.01)));
  expect(
    top.some((p) => p[2] > p[0] && hue(p) > 200 && hue(p) < 290 && chroma(p) > 40),
    `top edge: ${JSON.stringify(top)}`,
  ).toBe(true);

  // The toon material on the GPU: a sphere side-on to the sun shades warm on its lit side and
  // blue-violet (not grey, not black) on its shadow side.
  const probe = await page.evaluate(() => window.__windowSeat!.probeToon());
  const [lr, , lb] = probe.lit;
  const [sr, , sb] = probe.shadow;
  expect(probe.lit, 'the probe drew the sphere').not.toEqual(probe.background);
  expect(probe.shadow, 'the probe drew the sphere').not.toEqual(probe.background);
  expect(sb / Math.max(sr, 1), JSON.stringify(probe)).toBeGreaterThan((lb / Math.max(lr, 1)) * 1.3);
  expect(Math.max(sr, sb), JSON.stringify(probe)).toBeGreaterThan(8);
  expect(lr + lb, JSON.stringify(probe)).toBeGreaterThan(sr + sb);

  await page.evaluate(() => window.__windowSeat!.setWorldVisible(true));
  const screenshot = await page.screenshot({
    fullPage: true,
    path: testInfo.outputPath('golden-hour-sky.png'),
  });
  await testInfo.attach('golden-hour-sky', { body: screenshot, contentType: 'image/png' });

  expect(problems).toEqual([]);
});
