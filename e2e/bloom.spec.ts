import { expect, test, type Page } from '@playwright/test';
import { PRESETS } from '../src/render/quality';
import { bloomAdds, SHAFTS_ADDS, type RenderMeasure } from './budgets';
import { grid, sum, type Pixel, type Point } from './points';
import { frameCounts, openView, SMALL_VIEWPORT, stopLoop, watchProblems } from './views';

// Bloom, the sun shafts and the lens at High (#58), at the paddies view of e2e/budgets.ts at
// 640×360, against the same page's frame without them: with the sun moved into frame, bloom
// brightens the sky within 3° of the sun and leaves it 33° away; the default
// sun, about 20° beyond the right edge, still draws shafts into the sky at the window's right
// and none onto the carriage; and with the sun moved below the horizon the
// shafts' two passes are not drawn at all.

test.use({ viewport: SMALL_VIEWPORT });

/** The paddies at High, settled, the sun at `sun` (azimuth, elevation) if given, with the loop stopped: each read below draws its own frame. */
async function openHigh(page: Page, sun?: readonly [number, number]): Promise<void> {
  await openView(page, 'paddies', 'high');
  await stopLoop(page);
  await page.keyboard.press('Space');
  if (sun) await page.evaluate(([az, el]) => (window.__windowSeat!.setSunAzimuth(az), window.__windowSeat!.setSunElevation(el)), sun);
  // The sky's light follows the sun a face a frame's update, of which none need be drawn; paused, nothing else goes on.
  await page.evaluate(() => window.__windowSeat!.simulate(8 / 60, 1 / 60, false));
  expect(await page.evaluate(() => [window.__windowSeat!.paused, window.__windowSeat!.skyLight!.pending])).toEqual([true, false]);
}

/**
 * A frame of that page: its pixels at `points`, or at those made from where the sun falls (bottom-up UV, with the shafts on), and its counts;
 * all of its effects in force but the one that was taken away (`off`).
 */
async function highFrame(page: Page, off: '' | 'bloom' | 'shafts', points: readonly Point[] | ((sunUv: readonly [number, number]) => readonly Point[])) {
  // Drawn once either way, so that the state read below is this frame's.
  await page.evaluate((effect) => (effect ? window.__windowSeat!.dropEffect(effect) : window.__windowSeat!.readPixel(0.5, 0.5)), off);
  const pipeline = await page.evaluate(() => window.__windowSeat!.pipeline);
  expect(pipeline.bloom !== null, 'bloom').toBe(off !== 'bloom');
  expect(pipeline.shafts !== null, 'shafts').toBe(off !== 'shafts');
  const at = typeof points === 'function' ? points(pipeline.shafts!.sunUv as [number, number]) : points;
  const pixels = await page.evaluate((pts) => window.__windowSeat!.readPixels(pts) as Pixel[], at);
  const counts = await frameCounts(page);
  return { pixels, counts, pipeline };
}

/** Points round a centre (fractions of the canvas from the top left) at `deg` degrees of view, in eight directions. */
function ring(centre: Point, deg: number): Point[] {
  // The canvas spans about 79° across at 16:9 (CAMERA_FOV_DEG 50 up).
  const px = (deg / 79) * SMALL_VIEWPORT.width;
  return Array.from({ length: 8 }, (_, k) => {
    const a = (k * Math.PI) / 4;
    return [centre[0] + (px * Math.cos(a)) / SMALL_VIEWPORT.width, centre[1] + (px * Math.sin(a)) / SMALL_VIEWPORT.height] as const;
  });
}

test.describe('bloom, sun shafts and the lens at High (#58)', () => {
  // The sun turned to 20° (elevation 12°, the palette's): its disc in clear sky, upper right.
  const SUN_IN_FRAME = [20, 12] as const;

  test('bloom brightens the sky within 3° of a sun in frame, leaves it 33° away, and adds only its own passes', async ({ page }) => {
    const problems = watchProblems(page);
    // Where the sun falls: the shafts pass projects it (bottom-up UV), in the frame with bloom.
    let near: Point[] = [];
    let far: Point[] = [];
    await openHigh(page, SUN_IN_FRAME);
    const on = await highFrame(
      page,
      '',
      ([u, v]) => {
        const sun: Point = [u, 1 - v];
        expect(u, 'the sun in frame').toBeGreaterThan(0.1);
        expect(u).toBeLessThan(0.9);
        near = [...ring(sun, 1.5), ...ring(sun, 2), ...ring(sun, 3)];
        // 33° away: left of and below the sun, all on screen (at 30° the left one falls on a strap).
        far = ring(sun, 33).filter(([x, y]) => x > 0.01 && x < 0.99 && y > 0.01 && y < 0.99);
        expect(far.length).toBeGreaterThanOrEqual(3);
        return [...near, ...far];
      },
    );
    const off = await highFrame(page, 'bloom', [...near, ...far]);
    const detail = (k: number) => `point ${k}: ${on.pixels[k]} with bloom, ${off.pixels[k]} without`;
    // Never darker near the sun, and brighter overall: by more than 4 levels a point on average
    // (a point on the disc itself is already white).
    let gain = 0;
    for (let k = 0; k < near.length; k++) {
      for (let c = 0; c < 3; c++) expect(on.pixels[k]![c]!, detail(k)).toBeGreaterThanOrEqual(off.pixels[k]![c]!);
      gain += sum(on.pixels[k]!) - sum(off.pixels[k]!);
    }
    expect(gain / near.length, 'the mean gain within 3° of the sun').toBeGreaterThan(4);
    for (let k = near.length; k < on.pixels.length; k++) {
      for (let c = 0; c < 3; c++) expect(Math.abs(on.pixels[k]![c]! - off.pixels[k]![c]!), `33° away, ${detail(k)}`).toBeLessThanOrEqual(2);
    }
    // Bloom draws no scene: exactly its own chain's passes, programs, textures and targets.
    const added = Object.fromEntries((Object.keys(on.counts) as (keyof RenderMeasure)[]).map((key) => [key, on.counts[key] - off.counts[key]]));
    expect(added).toEqual(bloomAdds(PRESETS.high.bloom.levels));
    expect(problems).toEqual([]);
  });

  test('the default sun, just off frame right, draws shafts into the sky at the window’s right and none onto the carriage', async ({ page }) => {
    const problems = watchProblems(page);
    // The sky by the window's right side (between the straps), and the carriage: the ad panels,
    // the wall left of the window and the bench.
    const SKY = grid(0.76, 0.94, 0.19, 0.26, 6, 3);
    const CARRIAGE = [
      [0.3, 0.02],
      [0.6, 0.02],
      [0.005, 0.4],
      [0.3, 0.8],
      [0.7, 0.9],
    ] as const satisfies readonly Point[];
    await openHigh(page);
    const on = await highFrame(page, '', [...SKY, ...CARRIAGE]);
    const off = await highFrame(page, 'shafts', [...SKY, ...CARRIAGE]);
    const shafts = on.pipeline.shafts!;
    expect(shafts.drawn).toBe(true);
    // Off frame right, about 20° beyond the edge: part strength.
    expect(shafts.sunUv[0]).toBeGreaterThan(1);
    expect(shafts.outsideDeg).toBeGreaterThan(15);
    expect(shafts.weight).toBeGreaterThan(0.2);
    expect(shafts.weight).toBeLessThan(1);
    let gain = 0;
    for (let k = 0; k < SKY.length; k++) {
      const detail = `sky point ${k}: ${on.pixels[k]} with shafts, ${off.pixels[k]} without`;
      expect(sum(on.pixels[k]!), detail).toBeGreaterThanOrEqual(sum(off.pixels[k]!));
      gain += sum(on.pixels[k]!) - sum(off.pixels[k]!);
    }
    expect(gain / SKY.length, 'the sky’s mean gain at the window’s right').toBeGreaterThan(9);
    // The carriage is in front of the air the shafts are in: its bytes are the same.
    expect(on.pixels.slice(SKY.length), 'the carriage').toEqual(off.pixels.slice(SKY.length));
    const added = Object.fromEntries((Object.keys(on.counts) as (keyof RenderMeasure)[]).map((key) => [key, on.counts[key] - off.counts[key]]));
    expect(added).toEqual(SHAFTS_ADDS);
    expect(problems).toEqual([]);
  });

  test('the shafts cost nothing with the sun below the horizon: their passes are not drawn, and nothing is made or freed', async ({ page }) => {
    const problems = watchProblems(page);
    await openHigh(page);
    const frame = () =>
      page.evaluate(() => {
        const h = window.__windowSeat!;
        h.readPixel(0.5, 0.5);
        const { calls, shadowCalls, triangles, programs, textures, renderTargets } = h.renderInfo;
        return { calls: calls - shadowCalls, triangles, programs, textures, renderTargets, drawn: h.pipeline.shafts!.drawn };
      });
    const up = await frame();
    expect(up.drawn).toBe(true);
    await page.evaluate(() => window.__windowSeat!.setSunElevation(-5));
    const down = await frame();
    expect(down.drawn).toBe(false);
    // Two passes fewer (the scene's own calls are the same: the shadow pass's are left out), two
    // targets fewer drawn into, and the same programs and textures: the shafts' stay allocated.
    expect({ calls: up.calls - down.calls, renderTargets: up.renderTargets - down.renderTargets }).toEqual({
      calls: SHAFTS_ADDS.calls,
      renderTargets: SHAFTS_ADDS.renderTargets,
    });
    expect([down.programs, down.textures]).toEqual([up.programs, up.textures]);
    // Back up, they draw again, with nothing compiled.
    await page.evaluate(() => window.__windowSeat!.setSunElevation(12));
    expect(await frame()).toEqual(up);
    expect(problems).toEqual([]);
  });
});
