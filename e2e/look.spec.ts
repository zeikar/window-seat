import { expect, test } from '@playwright/test';
import { MAP_BAKE_BUDGET_MS, STARTUP_BAKE_BUDGET_MS } from './budgets';
import { expectSurfaceProbe } from './surfaceProbe';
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
  // Low draws every surface flat, so its startup paints and bakes no normal and ORM maps (#51):
  // they are baked when a preset first draws them (at the end of this test).
  const lowBake = await page.evaluate(() => window.__windowSeat!.bakeTimes);
  expect(lowBake.mapsMs).toBe(0);
  expect(lowBake.paintMs).toBeLessThanOrEqual(STARTUP_BAKE_BUDGET_MS);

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
  // not the warm low sky and not grey. Turned 60° along the line it faces the sun's azimuth
  // (PLAN §6, "The sun"), 38° below it: the painted dome's glow pulled it towards violet and
  // paler there (#50 relaxed the bounds for it), but the physical sky's grade (#52) keeps its hue
  // pulled to the palette's upper sky, so every yaw holds the original bounds again.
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

  // And with the sun where it stood before #50 (azimuth 22°, elevation 9°: lower, and nearer
  // the frame's middle), through the debug hooks: the same warm horizon and blue-violet upper
  // sky, as the atmosphere is meant to hold its look wherever the sun goes.
  const palette = await page.evaluate(() => window.__windowSeat!.atmosphere);
  await page.evaluate(() => {
    window.__windowSeat!.setSunAzimuth(22);
    window.__windowSeat!.setSunElevation(9);
  });
  await expectWarmHorizon('the sun at 22°/9°');
  await expectBlueVioletUpperSky('the sun at 22°/9°');
  await page.evaluate(([az, el]) => {
    window.__windowSeat!.setSunAzimuth(az);
    window.__windowSeat!.setSunElevation(el);
  }, [palette.sunAzimuthDeg, palette.sunElevationDeg] as const);

  // The surface material on the GPU, against its CPU mirror (e2e/surfaceProbe.ts). High's
  // variants are probed by e2e/presets.spec.ts.
  await expectSurfaceProbe(page, 'Low');

  await page.evaluate(() => window.__windowSeat!.setWorldVisible(true));
  const screenshot = await page.screenshot({
    fullPage: true,
    path: testInfo.outputPath('golden-hour-sky.png'),
  });
  await testInfo.attach('golden-hour-sky', { body: screenshot, contentType: 'image/png' });

  // Q to Medium, the first preset that draws the maps: they are baked at the switch, once.
  // Reported (the CI log and the test's annotations) and within their budget: the painting and
  // the maps together within the startup's (PLAN §6), held hard; the maps' own share is
  // wall-clock time on a shared runner, reported over its budget and held only at 1.5× it.
  const bake = await page.evaluate(() => {
    const h = window.__windowSeat!;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ' }));
    h.readPixel(0.5, 0.5);
    return { preset: h.quality.preset, bakes: h.bakes, ...h.bakeTimes };
  });
  expect(bake.preset).toBe('medium');
  expect(bake.bakes).toBe(1);
  const report = `painting ${bake.paintMs.toFixed(1)} ms, normal and ORM maps ${bake.mapsMs.toFixed(1)} ms`;
  console.log(`startup bake: ${report}`);
  testInfo.annotations.push({ type: 'startup bake', description: report });
  if (bake.mapsMs > MAP_BAKE_BUDGET_MS) {
    testInfo.annotations.push({ type: 'over budget', description: `maps ${bake.mapsMs.toFixed(1)} ms > ${MAP_BAKE_BUDGET_MS} ms` });
  }
  expect(bake.mapsMs, report).toBeGreaterThan(0);
  expect(bake.mapsMs, report).toBeLessThanOrEqual(MAP_BAKE_BUDGET_MS * 1.5);
  expect(bake.paintMs + bake.mapsMs, report).toBeLessThanOrEqual(STARTUP_BAKE_BUDGET_MS);

  expect(problems).toEqual([]);
});
