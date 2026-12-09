import { expect, test } from '@playwright/test';

type Pixel = [number, number, number, number];

const luma = ([r, g, b]: Pixel): number => 0.3 * r + 0.59 * g + 0.11 * b;

test('the ride starts on load with no interaction, and distance increases', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('./');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0)).toBeGreaterThan(5);

  const first = await page.evaluate(() => {
    const h = window.__windowSeat!;
    return { distance: h.distance, speed: h.speed, paused: h.paused, sway: h.sway };
  });
  expect(first.paused).toBe(false);
  expect(first.speed).toBeGreaterThan(0);
  expect(first.sway).toBe(1);
  // No click, no key: the distance keeps growing on its own.
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.distance)).toBeGreaterThan(first.distance + 1);
  // ... and the carriage sways with it.
  await expect
    .poll(() => page.evaluate(() => Math.abs(window.__windowSeat!.roll) + Math.abs(window.__windowSeat!.heave)))
    .toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('the window frame, sill and seat edge frame the sky', async ({ page }, testInfo) => {
  const problems: string[] = [];
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    const text = msg.text();
    if (/GL Driver Message \(OpenGL, Performance/.test(text)) return;
    if (msg.type() === 'error' || /webgl|shader|three\./i.test(text)) problems.push(`${msg.type()}: ${text}`);
  });

  await page.goto('./');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0)).toBeGreaterThan(10);

  const sample = (x: number, y: number): Promise<Pixel> =>
    page.evaluate(([px, py]) => window.__windowSeat!.readPixel(px, py), [x, y] as const);
  const horizonY = await page.evaluate(() => window.__windowSeat!.horizonY);
  // The camera looks a little down: the horizon is above the middle, inside the window.
  expect(horizonY).toBeGreaterThan(0.3);
  expect(horizonY).toBeLessThan(0.5);

  // Through the window, just above the horizon: the warm sky.
  const sky = await sample(0.5, horizonY - 0.02);
  expect(sky[0], `sky ${sky}`).toBeGreaterThan(sky[2]);
  expect(luma(sky)).toBeGreaterThan(150);

  // The carriage interior: warm painted wall and wood, where the sky alone would show cool blue
  // above the window and lavender haze below the horizon.
  const interior: Record<string, Pixel> = {
    'upper frame': await sample(0.5, 0.02),
    'left pillar': await sample(0.02, horizonY + 0.2),
    'right pillar': await sample(0.98, horizonY + 0.2),
    'wall below the sill': await sample(0.5, 0.82),
  };
  for (const [name, pixel] of Object.entries(interior)) {
    expect(pixel[0], `${name}: ${pixel}`).toBeGreaterThan(pixel[2] + 20);
  }
  // The seat edge along the bottom: dark blue-green moquette.
  const seat = await sample(0.5, 0.95);
  expect(seat[1], `seat ${seat}`).toBeGreaterThan(seat[0]);
  expect(seat[2], `seat ${seat}`).toBeGreaterThan(seat[0]);
  expect(luma(seat), `seat ${seat} vs sky ${sky}`).toBeLessThan(luma(sky) * 0.6);

  // The sill catches the sun: a warm band between the window and the wall below it.
  let warmest: Pixel = [0, 0, 0, 0];
  for (let y = 0.7; y < 0.84; y += 0.005) {
    const p = await sample(0.3, y);
    if (p[0] - p[2] > warmest[0] - warmest[2]) warmest = p;
  }
  expect(warmest[0] - warmest[2], `sill ${warmest}`).toBeGreaterThan(40);

  const screenshot = await page.screenshot({ path: testInfo.outputPath('carriage.png') });
  await testInfo.attach('carriage', { body: screenshot, contentType: 'image/png' });
  expect(problems).toEqual([]);
});
