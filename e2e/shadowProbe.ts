import { expect, type Page } from '@playwright/test';
import { PLATFORM_BACK_LATERAL_M, PLATFORM_EDGE_LATERAL_M, PLATFORM_HEIGHT_M } from '../src/config';
import { REFERENCE_VIEWS } from './budgets';

// The sun's cast shadows (#55) on the surface material, pixel by pixel: frozen at the station
// stop, the platform's concrete (a surface material, as are the furniture and fence that shade
// it) read with the cast shadows on and off. e2e/shadows.spec.ts checks the ground material the
// same way in the village; e2e/visualPresets.spec.ts runs this in its Medium station page load.

type Pixel = [number, number, number, number];
type Point = { x: number; y: number };

const luma = (p: Pixel): number => p[0] * 0.3 + p[1] * 0.59 + p[2] * 0.11;
const blueness = (p: Pixel): number => p[2] / Math.max(1, p[0] + p[1] + p[2]);
const same = (a: Pixel, b: Pixel): boolean => a.every((v, i) => Math.abs(v - b[i]!) <= 2);

/** Out of the window, clear of the window frame (its sill is at 0.67 of the height), the grab poles and the mullion. */
function inOpenWindow(p: Point): boolean {
  if (p.x < 0.06 || p.x > 0.94 || p.y < 0.2 || p.y > 0.665) return false;
  return [0.364, 0.643, 0.906].every((post) => Math.abs(p.x - post) > 0.025);
}

/**
 * On the platform's top in view, some pixels are in a cast shadow (darker and bluer than the same
 * pixel with the cast shadows off: the shadow band) and some are lit (the same either way), so
 * the shadows fall in places, not over everything. Leaves the shadows on.
 */
export async function expectPlatformShadows(page: Page): Promise<void> {
  const distance = REFERENCE_VIEWS.station.freeze;
  const ground: [number, number][] = [];
  for (let dx = -20; dx <= 20; dx += 0.5) {
    for (let lateral = PLATFORM_EDGE_LATERAL_M + 0.5; lateral < PLATFORM_BACK_LATERAL_M - 0.3; lateral += 0.25) ground.push([distance + dx, lateral]);
  }
  const projected = await page.evaluate(
    ([pts, height]) => pts.map(([d, l]) => window.__windowSeat!.screenPoint(d, height, l)),
    [ground, PLATFORM_HEIGHT_M] as const,
  );
  const points = projected.filter((p) => !p.hidden && inOpenWindow(p)).map((p) => [p.x, p.y] as const);
  expect(points.length, 'platform points in the open window').toBeGreaterThan(20);
  const read = () => page.evaluate((pts) => window.__windowSeat!.readPixels(pts) as Pixel[], points);
  const on = await read();
  await page.evaluate(() => window.__windowSeat!.setSunShadows(false));
  const off = await read();
  await page.evaluate(() => window.__windowSeat!.setSunShadows(true));
  const shaded = points.filter((_, i) => luma(on[i]!) < luma(off[i]!) - 8 && blueness(on[i]!) > blueness(off[i]!) + 0.02);
  const lit = points.filter((_, i) => same(on[i]!, off[i]!));
  const sample = points.slice(0, 12).map((p, i) => ({ p, on: on[i], off: off[i] }));
  expect(shaded.length, `platform pixels in a cast shadow (of ${points.length}): ${JSON.stringify(sample)}`).toBeGreaterThanOrEqual(5);
  expect(lit.length, `platform pixels lit (of ${points.length})`).toBeGreaterThanOrEqual(5);
  // Nothing turns lighter or warmer with the shadows on.
  points.forEach((p, i) => expect(luma(on[i]!), `${JSON.stringify(p)}: ${on[i]} with shadows, ${off[i]} without`).toBeLessThanOrEqual(luma(off[i]!) + 1));
}
