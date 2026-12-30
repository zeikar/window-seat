import { expect, test, type Page } from '@playwright/test';
import { CHUNK_LENGTH } from '../src/config';
import { biomeWeights } from '../src/world/biomes';
import { generateChunk } from '../src/world/generate';
import { nextFeature } from '../src/world/line';
import { riverValley } from '../src/world/river';
import { REFERENCE_VIEWS, referenceQuery } from './budgets';
import { RENDER_WAIT } from './timing';
import { COUNTS_VIEWPORT, firstFrameResources, keepFirstFrameResources, postersPrinted, SMALL_VIEWPORT, stopLoop, UNGRADED } from './views';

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
  await postersPrinted(page);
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

/** The first row's paddy at the right of the paddies view: its near and far edges (m from the line). */
function paddyInView() {
  const from = REFERENCE_VIEWS.paddies.freeze;
  const start = Math.floor(from / CHUNK_LENGTH) * CHUNK_LENGTH;
  const strip = generateChunk(7, start / CHUNK_LENGTH).middle.groundStrips.find(
    (s) => s.cover === 'paddy' && s.lateral0 < 25 && s.x0 + start <= from - 25 && s.x1 + start >= from,
  );
  expect(strip, 'a paddy by the paddies view').toBeDefined();
  return { distance: from, near: strip!.lateral0, far: strip!.lateral1 };
}

test('frozen on a bridge, the lower part of the window shows the river below', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await page.setViewportSize(SMALL_VIEWPORT);
  const at = riverCrossing();
  await page.goto(`./?seed=7&freeze=${at}`);
  await ready(page);
  expect(await page.evaluate(() => window.__windowSeat!.distance)).toBe(at);

  // Down the middle of the window, below the horizon: water, mirroring the sky (no green of grass), where on
  // land the fence and the fields would be. This river's weir (#197) is just above the bench, white and in the
  // low sun gold: the places are on the open water before it falls.
  const lower = await pixels(page, [
    [0.5, 0.47],
    [0.5, 0.55],
    [0.53, 0.55],
    [0.56, 0.53],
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
  // Ungraded: the sky's and the sea's own colours, one against the other.
  await page.setViewportSize(SMALL_VIEWPORT);
  await page.goto(`./?seed=7&freeze=${at}&${UNGRADED}`);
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
  // The sea at the canvas's right, from about 220 m out in to the waterline (55 m), clear of the
  // window's mullion and pole: every pixel across, in 20 rows.
  const seen = JSON.parse(
    await page.evaluate(() => {
      const h = window.__windowSeat!;
      const [y0, y1] = [220, 60].map((lateral) => h.screenPoint(h.distance, 0, lateral).y) as [number, number];
      const xs = Array.from({ length: 140 }, (_, i) => 0.665 + i / 640);
      const points = Array.from({ length: 20 }, (_, j) => y0 + ((y1 - y0) * j) / 19).flatMap((y) => xs.map((x) => [x, y] as const));
      const lumas = () => h.readPixels(points).map((p) => Math.round(0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]));
      const still = [h.frameDigest().digest, h.frameDigest().digest];
      const before = lumas();
      h.passTime(1);
      const moved = h.frameDigest().digest;
      const after = lumas();
      // Twenty frames on end, at 60 a second: how far each point goes from one to the next.
      let last = after;
      let most = 0;
      let steps = 0;
      for (let k = 0; k < 20; k++) {
        h.passTime(1 / 60);
        const next = lumas();
        next.forEach((v, i) => {
          const step = Math.abs(v - last[i]!);
          steps += step;
          if (step > 40) most++;
        });
        last = next;
      }
      const twinkle = { jumps: most, mean: steps / (20 * after.length) };
      h.setSunAzimuth(20);
      return JSON.stringify({ still, moved, twinkle, before, after, sunlit: lumas(), xs });
    }),
  ) as { still: string[]; moved: string; twinkle: { jumps: number; mean: number }; before: number[]; after: number[]; sunlit: number[]; xs: number[] };
  // Frozen, two frames are the same; a second on, the waves have moved: over a tenth of
  // the sea's points changed.
  expect(seen.still[1]).toBe(seen.still[0]);
  expect(seen.moved).not.toBe(seen.still[0]);
  const changed = seen.after.filter((v, i) => Math.abs(v - seen.before[i]!) > 2).length;
  expect(changed, `${changed} of ${seen.before.length} points moved`).toBeGreaterThan(seen.before.length / 10);
  // Its sparks and strokes come and go and never flicker (#301): in a frame's time a point changes by a trifle.
  expect(seen.twinkle.jumps, 'points that jump from one frame to the next').toBeLessThanOrEqual(seen.before.length / 1000);
  expect(seen.twinkle.mean).toBeGreaterThan(0);
  expect(seen.twinkle.mean).toBeLessThan(1);
  // The sun turned to 20°, in the frame: its path crosses the sea below it, the glints at least
  // 30% brighter than the sea round them (10° or more to the right of it, off the path).
  const near: number[] = [];
  const round: number[] = [];
  seen.sunlit.forEach((v, i) => {
    // The view is about 79° across: an azimuth's place on the canvas from the middle.
    const x = seen.xs[i % seen.xs.length]!;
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
  // One paddy at two heights on the canvas, 2 m inside its near edge and 6 m inside its far one
  // (the far levee's reflection past), each averaged over 3 m out and 6 m along (over four rows of
  // rice), without the haze, which brightens the far one too, and without the land that stands in the
  // far one (#302).
  const paddy = paddyInView();
  const seen = JSON.parse(
    await page.evaluate(({ distance, near, far }) => {
      const h = window.__windowSeat!;
      h.setHazeVisible(false);
      h.setLandInWater(false);
      const patch = (from: number, lateral: number) => {
        const points = Array.from({ length: 120 }, (_, i) => h.screenPoint(distance - from - (i % 6), 0, lateral + Math.floor(i / 6) * 0.15));
        const luma = h.readPixels(points.map((p) => [p.x, p.y])).reduce((s, p) => s + 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2], 0);
        return { luma: luma / points.length, y: points[0]!.y, hidden: points.filter((p) => p.hidden).length };
      };
      return JSON.stringify({ near: patch(8, near + 2), far: patch(14, far - 9) });
    }, paddy),
  ) as Record<'near' | 'far', { luma: number; y: number; hidden: number }>;
  expect([seen.near.hidden, seen.far.hidden]).toEqual([0, 0]);
  expect(seen.near.y).toBeGreaterThan(seen.far.y + 0.05);
  expect(seen.far.luma, JSON.stringify(seen)).toBeGreaterThan(seen.near.luma * 1.05);
  expect(errors).toEqual([]);
});

test('the land beyond a flooded paddy stands upside down in its far water, and not in the near (#302)', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize(SMALL_VIEWPORT);
  await page.goto(`./?${referenceQuery('paddies')}`);
  await ready(page);
  await stopLoop(page);
  // The same water with the land in it and without, over the paddy's far water and at its near edge.
  const seen = JSON.parse(
    await page.evaluate(({ distance, near, far }) => {
      const h = window.__windowSeat!;
      const luma = (lateral: number) => {
        const points = Array.from({ length: 200 }, (_, i) => h.screenPoint(distance - 4 - (i % 20), 0, lateral + Math.floor(i / 20) * 0.15)).filter((p) => !p.hidden);
        return h.readPixels(points.map((p) => [p.x, p.y])).reduce((s, p) => s + 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2], 0) / points.length;
      };
      const both = () => ({ near: luma(near + 2), far: luma(far - 9) });
      const stood = both();
      h.setLandInWater(false);
      const bare = both();
      h.setLandInWater(true);
      return JSON.stringify({ stood, bare, again: both() });
    }, paddyInView()),
  ) as Record<'stood' | 'bare' | 'again', Record<'near' | 'far', number>>;
  // The woods are darker than the sky they stand before.
  expect(seen.stood.far, JSON.stringify(seen)).toBeLessThan(0.9 * seen.bare.far);
  expect(seen.stood.near, JSON.stringify(seen)).toBeGreaterThan(0.95 * seen.bare.near);
  expect(seen.again).toEqual(seen.stood);
  expect(errors).toEqual([]);
});

test('fast-forwarding past river valleys and the coast leaves renderer resources at a steady level', async ({ page }) => {
  const errors = collectErrors(page);
  // Counts only: draw small, so the many frames below stay cheap on SwiftShader.
  await page.setViewportSize(COUNTS_VIEWPORT);
  // From just before seed 7's first river valley: on through it, a coast and two more rivers,
  // then another coast.
  const at = riverCrossing() - 2500;
  await keepFirstFrameResources(page);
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

  const start = await firstFrameResources(page);
  // Long enough for every slot of every band to have shown its content once: on this seed
  // the pools are still warming their last slots many kilometres in.
  await forward(19_000);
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
  // Every texture and shader exists from the first frame (#42): none is made when the first
  // station, river or coast comes into view.
  expect(warmed.textures).toBe(start.textures);
  expect(warmed.programs).toBe(start.programs);
  // The pools' own buffers are made as each is first drawn: a few a slot, and no more.
  const stats = await page.evaluate(() => window.__windowSeat!.world);
  const slots = stats.slots.near + stats.slots.middle + stats.slots.far;
  expect(warmed.geometries).toBeLessThanOrEqual(start.geometries + 3 * slots);
  expect(errors).toEqual([]);
});
