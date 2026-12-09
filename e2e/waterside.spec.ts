import { expect, test, type Page } from '@playwright/test';
import type { LineFeature } from '../src/world/line';
import { riverValley } from '../src/world/river';
import { RENDER_WAIT } from './timing';
import { SMALL_VIEWPORT } from './views';

// River valleys with bridges, and the coast, seen from the seat: found through the debug
// handle for the test seed (no hard-coded distances), frozen there, and ridden past.

type Pixel = [number, number, number, number];

const collectErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  return errors;
};

async function ready(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
}

const pixels = (page: Page, points: readonly (readonly [number, number])[]): Promise<Pixel[]> =>
  page.evaluate((p) => window.__windowSeat!.readPixels(p), points as [number, number][]);

/** Where seed 7's first river passes under the line: the middle of its water. */
async function riverCrossing(page: Page): Promise<number> {
  await page.goto('./?seed=7&freeze=0');
  await ready(page);
  const bridge = (await page.evaluate(() => window.__windowSeat!.nextFeature('bridge', 0))) as LineFeature | null;
  expect(bridge?.kind).toBe('bridge');
  const valley = riverValley(7, bridge!);
  return (valley.channelX0 + valley.channelX1) / 2;
}

/** The middle of seed 7's first stretch where the coast alone is present (weight 1). */
async function coastCore(page: Page): Promise<number> {
  await page.goto('./?seed=7&freeze=0');
  await ready(page);
  return page.evaluate(() => {
    const h = window.__windowSeat!;
    let from = -1;
    for (let d = 0; d < 100_000; d += 10) {
      const full = h.biomeAt(d).coast === 1;
      if (full && from < 0) from = d;
      if (!full && from >= 0) return (from + d) / 2;
    }
    return Number.NaN;
  });
}

test('frozen on a bridge, the lower part of the window shows the river below', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  const at = await riverCrossing(page);
  await page.goto(`./?seed=7&freeze=${at}`);
  await ready(page);
  expect(await page.evaluate(() => window.__windowSeat!.distance)).toBe(at);

  // Across the middle of the window, just above the bench: water, mirroring the sky (no
  // green of grass), where on land the fence and the fields would be.
  const lower = await pixels(page, [
    [0.47, 0.64],
    [0.5, 0.64],
    [0.53, 0.64],
    [0.5, 0.6],
  ]);
  for (const p of lower) {
    expect(p[2], `water ${p}`).toBeGreaterThan(p[1]);
    expect(p[0] + p[1] + p[2], `water ${p}`).toBeGreaterThan(300);
  }
  // Out to the sides, beyond the gravel, the valley's meadow is green.
  const [meadow] = await pixels(page, [[0.12, 0.6]]);
  expect(meadow![1], `meadow ${meadow}`).toBeGreaterThan(meadow![2]);

  const shot = await page.screenshot({ path: testInfo.outputPath('seed-7-bridge.png') });
  await testInfo.attach('seed-7-bridge', { body: shot, contentType: 'image/png' });
  expect(errors).toEqual([]);
});

test('frozen on the coast, the sea meets the sky at the horizon', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  const at = await coastCore(page);
  expect(at).toBeGreaterThan(0);
  await page.goto(`./?seed=7&freeze=${at}`);
  await ready(page);
  expect(await page.evaluate((d) => window.__windowSeat!.biomeAt(d).coast, at)).toBe(1);

  const hy = await page.evaluate(() => window.__windowSeat!.horizonY);
  for (const sx of [0.47, 0.5, 0.53]) {
    const [sky, sea, nearSea] = await pixels(page, [
      [sx, hy - 0.012],
      [sx, hy + 0.012],
      [sx, hy + 0.04],
    ]);
    // The sky just above the horizon is warm and bright, with no ridge standing against it;
    // the sea just below is bluer, and nearer the shore bluer still.
    expect(sky![0], `sky ${sky}`).toBeGreaterThan(sky![2]);
    expect(sky![0] + sky![1] + sky![2], `sky ${sky}`).toBeGreaterThan(500);
    expect(sea![2] - sea![0], `sea ${sea} under sky ${sky}`).toBeGreaterThan(sky![2] - sky![0] + 60);
    expect(nearSea![2], `sea ${nearSea}`).toBeGreaterThan(nearSea![0]);
  }

  const shot = await page.screenshot({ path: testInfo.outputPath('seed-7-coast.png') });
  await testInfo.attach('seed-7-coast', { body: shot, contentType: 'image/png' });
  expect(errors).toEqual([]);
});

test('fast-forwarding past river valleys and the coast leaves renderer resources at a steady level', async ({ page }) => {
  const errors = collectErrors(page);
  // Counts only: draw small, so the many frames below stay cheap on SwiftShader.
  await page.setViewportSize(SMALL_VIEWPORT);
  // From just before seed 7's first river valley: on through it, a coast and two more rivers,
  // then another coast.
  const at = (await riverCrossing(page)) - 2500;
  await page.goto(`./?seed=7&freeze=${at}`);
  await ready(page);
  const memory = () => page.evaluate(() => window.__windowSeat!.memory);
  // In batches of 3 km, each ending with a pixel read back, so the GPU drains its queued
  // frames as it goes rather than all at once.
  const forward = async (metres: number) => {
    for (let moved = 0; moved < metres; moved += 3000) {
      await page.evaluate((m) => {
        const h = window.__windowSeat!;
        h.fastForward(m, 100);
        h.readPixel(0.5, 0.5);
      }, Math.min(3000, metres - moved));
    }
  };
  const passed = async (from: number, to: number) =>
    page.evaluate(
      ([a, b]) => {
        const h = window.__windowSeat!;
        let coast = false;
        for (let d = a; d < b; d += 50) coast ||= h.biomeAt(d).coast === 1;
        const bridge = h.nextFeature('bridge', a);
        return { coast, bridge: bridge !== null && bridge.end < b };
      },
      [from, to] as const,
    );

  // A kilometre on, through the village before the river: its own content makes the last of
  // its shader and texture as it first comes into view (render/villages.ts), so count from
  // here, still well before the first river valley comes into the bands.
  await forward(1000);
  const start = await memory();
  // Long enough for every slot of every band to have shown its content once: on this seed
  // the pools are still warming their last slots many kilometres in.
  await forward(18_000);
  const warmed = await memory();
  await forward(6000);
  const later = await memory();
  await forward(6000);
  const latest = await memory();
  expect(await page.evaluate(() => window.__windowSeat!.distance)).toBeCloseTo(at + 31_000, 3);
  // The ride passed bridges and coast after the pools were warm.
  expect(await passed(at + 19_000, at + 31_000)).toEqual({ coast: true, bridge: true });

  // Steady once the pools are warm: nothing grows as more rivers and coast pass.
  expect(later).toEqual(warmed);
  expect(latest).toEqual(warmed);
  // Every texture and shader exists from the first frame: none is made when the first river or
  // coast comes into view.
  expect(warmed.textures).toBe(start.textures);
  expect(warmed.programs).toBe(start.programs);
  const stats = await page.evaluate(() => window.__windowSeat!.world);
  const slots = stats.slots.near + stats.slots.middle + stats.slots.far;
  expect(warmed.geometries).toBeLessThanOrEqual(start.geometries + 2 * slots);
  expect(errors).toEqual([]);
});
