import { expect, test, type Page } from '@playwright/test';
import { CHUNK_LENGTH } from '../src/config';
import { biomeWeights } from '../src/world/biomes';
import { generateChunk } from '../src/world/generate';
import { nextFeature } from '../src/world/line';
import { riverValley } from '../src/world/river';
import { REFERENCE_VIEWS, referenceQuery } from './budgets';
import { RENDER_WAIT } from './timing';
import { COUNTS_VIEWPORT, SMALL_VIEWPORT, stopLoop } from './views';

// River valleys with bridges, and the coast, seen from the seat: found from the line's own
// functions for the test seed (no hard-coded distances; the page's debug handle answers with the
// same ones), frozen there, and ridden past.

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
function riverCrossing(): number {
  const bridge = nextFeature(7, 'bridge', 0);
  expect(bridge?.kind).toBe('bridge');
  const valley = riverValley(7, bridge!);
  return (valley.channelX0 + valley.channelX1) / 2;
}

/** The middle of seed 7's first stretch where the coast alone is present (weight 1). */
function coastCore(): number {
  let from = -1;
  for (let d = 0; d < 100_000; d += 10) {
    const full = biomeWeights(7, d).coast === 1;
    if (full && from < 0) from = d;
    if (!full && from >= 0) return (from + d) / 2;
  }
  return Number.NaN;
}

/** The first row's paddy ahead of the paddies view, and a place along it clear of its ends. */
function paddyAhead() {
  const from = REFERENCE_VIEWS.paddies.freeze;
  const start = Math.floor(from / CHUNK_LENGTH) * CHUNK_LENGTH;
  const strip = generateChunk(7, start / CHUNK_LENGTH).middle.groundStrips.find(
    (s) => s.cover === 'paddy' && s.lateral0 < 25 && s.x0 + start <= from - 20 && s.x1 + start >= from,
  );
  expect(strip, 'a paddy by the paddies view').toBeDefined();
  return { distance: from - 14, strip: strip! };
}

test('frozen on a bridge, the lower part of the window shows the river below', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  const at = riverCrossing();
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
  const at = coastCore();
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

test('the sea holds still while frozen, moves with the ride time, and glints under a sun in frame (#62)', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize(SMALL_VIEWPORT);
  await page.goto(`./?${referenceQuery('coast')}`);
  await ready(page);
  await stopLoop(page);
  // The sea's strip at the canvas's right, from the waterline (55 m) out to about 220 m, in rows
  // of points clear of the window's mullion and pole.
  const seen = JSON.parse(
    await page.evaluate(() => {
      const h = window.__windowSeat!;
      const at = h.distance;
      const rows = [62, 75, 95, 125, 220].map((lateral) => h.screenPoint(at, 0, lateral).y);
      const xs = Array.from({ length: 112 }, (_, i) => 0.66 + i * 0.002);
      const points = rows.flatMap((y) => xs.map((x) => [x, y] as const));
      const lumas = () => h.readPixels(points).map((p) => Math.round(0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]));
      const still = [h.frameDigest().digest, h.frameDigest().digest];
      const before = lumas();
      h.passTime(0.5);
      const moved = h.frameDigest().digest;
      const after = lumas();
      h.setSunAzimuth(20);
      return JSON.stringify({ still, moved, before, after, sunlit: lumas(), columns: xs.length, xs });
    }),
  ) as { still: string[]; moved: string; before: number[]; after: number[]; sunlit: number[]; columns: number; xs: number[] };
  // Frozen, two frames are the same; half a second on, the waves have moved: over a tenth of the
  // sea's points changed.
  expect(seen.still[1]).toBe(seen.still[0]);
  expect(seen.moved).not.toBe(seen.still[0]);
  const changed = seen.after.filter((v, i) => Math.abs(v - seen.before[i]!) > 2).length;
  expect(changed, `${changed} of ${seen.before.length} points moved`).toBeGreaterThan(seen.before.length / 10);
  // The sun turned to 20°, in the frame: its path crosses the sea below it, the glints at least
  // 30% brighter than the sea round them (10° or more to the right of it, off the path).
  const near: number[] = [];
  const round: number[] = [];
  seen.sunlit.forEach((v, i) => {
    // The view is about 79° across: an azimuth's place on the canvas from the middle.
    const x = seen.xs[i % seen.columns]!;
    const azimuth = (Math.atan((x - 0.5) * 2 * (16 / 9) * Math.tan((25 * Math.PI) / 180)) * 180) / Math.PI;
    if (Math.abs(azimuth - 20) < 2) near.push(v);
    else if (azimuth > 30) round.push(v);
  });
  const mean = (v: readonly number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const glints = [...near].sort((a, b) => b - a).slice(0, Math.ceil(near.length / 4));
  expect(round.length).toBeGreaterThan(20);
  expect(mean(glints), `glints ${mean(glints)} on a sea of ${mean(round)}`).toBeGreaterThan(1.3 * mean(round));
  expect(errors).toEqual([]);
});

test('a flooded paddy mirrors more of the sky far off than close by (#62)', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize(SMALL_VIEWPORT);
  await page.goto(`./?${referenceQuery('paddies')}`);
  await ready(page);
  await stopLoop(page);
  // The same paddy at two heights on the canvas, its near and its far water, without the haze
  // (which brightens the far one too). Each is the mean over 4 rice rows, and well inside the levees.
  const { distance, strip } = paddyAhead();
  const seen = JSON.parse(
    await page.evaluate(
      ([at, l0, l1]) => {
        const h = window.__windowSeat!;
        h.setHazeVisible(false);
        const patch = (lateral: number) =>
          Array.from({ length: 48 }, (_, i) => h.screenPoint(at + (i % 6) * 2, 0, lateral + Math.floor(i / 6) * 0.3));
        const near = patch(l0);
        const far = patch(l1);
        const mean = (points: { x: number; y: number }[]) =>
          h.readPixels(points.map((p) => [p.x, p.y] as const)).reduce((s, p) => s + 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2], 0) / points.length;
        return JSON.stringify({ hidden: [...near, ...far].filter((p) => p.hidden).length, y: [near[0]!.y, far[0]!.y], near: mean(near), far: mean(far) });
      },
      [distance, strip.lateral0 + 2, strip.lateral1 - 8] as const,
    ),
  ) as { hidden: number; y: [number, number]; near: number; far: number };
  expect(seen.hidden).toBe(0);
  expect(seen.y[0]).toBeGreaterThan(seen.y[1] + 0.05);
  expect(seen.far, `far ${seen.far}, near ${seen.near}`).toBeGreaterThan(seen.near * 1.1);
  expect(errors).toEqual([]);
});

test('fast-forwarding past river valleys and the coast leaves renderer resources at a steady level', async ({ page }) => {
  const errors = collectErrors(page);
  // Counts only: draw small, so the many frames below stay cheap on SwiftShader.
  await page.setViewportSize(COUNTS_VIEWPORT);
  // From just before seed 7's first river valley: on through it, a coast and two more rivers,
  // then another coast.
  const at = riverCrossing() - 2500;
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
