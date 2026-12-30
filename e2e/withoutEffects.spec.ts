import { expect, test, type Page } from '@playwright/test';
import { CRUISE_SPEED, STATION_BRAKE_DECEL } from '../src/config';
import { GTAO_ADDS, REFERENCE_SEED, REFERENCE_VIEWS, type ReferenceViewName, type RenderMeasure } from './budgets';
import { grid, sum, type Pixel, type Point } from './points';
import { RENDER_WAIT } from './timing';
import { frameCounts, openView, postersPrinted, SMALL_VIEWPORT, stopLoop, waitFrames, watchProblems } from './views';

// Effects of the presets above Low, each at a reference view of e2e/budgets.ts at 640×360,
// against the same frame, of the same page, without it (the views and their budgets: e2e/visualPresets.spec.ts; the
// bloom and the sun shafts: e2e/bloom.spec.ts).
//
// GTAO (#57) at Medium, against the same view once it is taken away: creases darken towards the
// palette's blue-violet AO tint, the sky and the far band keep their exact bytes, open ground is
// never lightened nor greyed, the window frame's own AO does not spill onto the view beside it,
// and the frame adds only GTAO's own passes (no scene re-render).
//
// Then the grass and rice (#64) at Medium and High, standing at the first station: they draw
// there, hold still while frozen, and sway in the wind as the ride's time runs (and nothing else
// on that ground moves with it).

test.use({ viewport: SMALL_VIEWPORT });

/** A frame of a reference view at Medium with AO, and then the one page's frame without it: pixels at `points`, and each one's counts. */
async function withAndWithoutAo(page: Page, view: ReferenceViewName, points: readonly Point[]) {
  await openView(page, view, 'medium');
  // Held as it is: the far trees' pictures, one a frame of the loop, would change an edge between the two.
  await stopLoop(page);
  const read = async (ao: boolean) => {
    expect(await page.evaluate(() => window.__windowSeat!.pipeline.ao !== null)).toBe(ao);
    const pixels = await page.evaluate((pts) => window.__windowSeat!.readPixels(pts) as Pixel[], points);
    return { pixels, counts: await frameCounts(page) };
  };
  const on = await read(true);
  await page.evaluate(() => window.__windowSeat!.dropEffect('ao'));
  return { on, off: await read(false) };
}

const blueOverRed = ([r, , b]: Pixel): number => b / Math.max(r, 1);

/**
 * In a box where a crease is, the pixel AO darkens most, against the same pixel without AO: it
 * is clearly darker, and bluer (its blue/red ratio is higher), as the tint is blue-violet.
 */
function expectCreaseDarkens(on: Pixel[], off: Pixel[], where: string): void {
  let best = 0;
  for (let k = 1; k < on.length; k++) if (sum(off[k]!) - sum(on[k]!) > sum(off[best]!) - sum(on[best]!)) best = k;
  const [lit, dark] = [off[best]!, on[best]!];
  const detail = `${where}: ${dark} with AO, ${lit} without`;
  expect(sum(lit) - sum(dark), detail).toBeGreaterThanOrEqual(9);
  expect(blueOverRed(dark), detail).toBeGreaterThan(blueOverRed(lit));
  // Darker in every channel, never lighter anywhere in the box.
  for (let c = 0; c < 3; c++) expect(dark[c], detail).toBeLessThanOrEqual(lit[c]!);
  for (let k = 0; k < on.length; k++) expect(sum(on[k]!), `${where}, point ${k}`).toBeLessThanOrEqual(sum(off[k]!));
}

/** The frame with AO adds exactly GTAO's own passes, targets, programs and textures over the frame without. */
function expectGtaoAdds(on: RenderMeasure, off: RenderMeasure, where: string): void {
  const added = Object.fromEntries((Object.keys(GTAO_ADDS) as (keyof RenderMeasure)[]).map((key) => [key, on[key] - off[key]]));
  expect(added, `${where}: ${JSON.stringify({ on, off })}`).toEqual(GTAO_ADDS);
}

test.describe('GTAO at Medium (#57), against the frame without it', () => {
  // The station: the underside of the platform roof's eave, where it meets the beam along it
  // (pixel by pixel along the band of the frame it runs along, between the window's left edge and
  // the first grab pole). The village view's houses stand back in their hamlet lots since #97
  // (its nearest about 40 m out), too far for the AO to darken their eaves clearly.
  const EAVES = grid(0.15, 0.33, 0.255, 0.267, 48, 4);
  // The village: points of sky, cloud and far ridges between the straps and wires.
  const SKY = [
    [0.1, 0.2],
    [0.13, 0.24],
    [0.3, 0.16],
    [0.3, 0.24],
    [0.42, 0.27],
    [0.55, 0.19],
    [0.58, 0.24],
    [0.7, 0.17],
    [0.75, 0.22],
    [0.9, 0.17],
    [0.93, 0.23],
    [0.15, 0.29],
    [0.9, 0.28],
  ] as const satisfies readonly Point[];
  // Open ground, flat and in the open: AO never lightens it, and leaves it all but as it was
  // (on average: grass, where it draws, may darken a point or two of it).
  const GROUND = grid(0.7, 0.94, 0.5, 0.58, 6);
  const GROUND_MEAN_DARKENING = 4;

  test('at the station view: the platform roof’s eave underside darkens towards blue, no scene re-render', async ({ page }) => {
    const problems = watchProblems(page);
    const { on, off } = await withAndWithoutAo(page, 'station', EAVES);
    expectCreaseDarkens(on.pixels, off.pixels, 'station eave');
    expectGtaoAdds(on.counts, off.counts, 'station');
    expect(problems).toEqual([]);
  });

  test('at the village view: the sky and far band keep their bytes, open ground all but as it was, no scene re-render', async ({ page }) => {
    const problems = watchProblems(page);
    const points = [...SKY, ...GROUND];
    const { on, off } = await withAndWithoutAo(page, 'village', points);
    const part = (frame: { pixels: Pixel[] }, from: number, count: number) => frame.pixels.slice(from, from + count);

    expect(part(on, 0, SKY.length), 'the sky and far band, bit for bit').toEqual(part(off, 0, SKY.length));
    const ground = SKY.length;
    const groundOn = part(on, ground, GROUND.length);
    const groundOff = part(off, ground, GROUND.length);
    for (let k = 0; k < GROUND.length; k++) expect(sum(groundOn[k]!), `open ground, point ${k}`).toBeLessThanOrEqual(sum(groundOff[k]!));
    const darkening = GROUND.reduce((total, _, k) => total + sum(groundOff[k]!) - sum(groundOn[k]!), 0) / GROUND.length;
    expect(darkening, 'open ground, its mean darkening').toBeLessThanOrEqual(GROUND_MEAN_DARKENING);
    expectGtaoAdds(on.counts, off.counts, 'village');
    expect(problems).toEqual([]);
  });

  test('at the paddies: the window frame’s AO stays on the frame, no halo on the view 1–3 px beside it', async ({ page }) => {
    const problems = watchProblems(page);
    // The pixel centre of column x, row y (from the top left) of the 640 × 360 frame.
    const at = (x: number, y: number): Point => [(x + 0.5) / SMALL_VIEWPORT.width, (y + 0.5) / SMALL_VIEWPORT.height];
    // The foot of the window's middle post (columns 407 to 415), darkened where it meets the
    // sill, against the paddies' grass a few metres out on either side of it.
    const ROWS = [232, 234, 236, 238];
    const FRAME = ROWS.flatMap((y) => [409, 410, 411, 412, 413, 414].map((x) => at(x, y)));
    const BESIDE = ROWS.flatMap((y) => [404, 405, 406, 416, 417, 418].map((x) => at(x, y)));
    const { on, off } = await withAndWithoutAo(page, 'paddies', [...FRAME, ...BESIDE]);
    // The frame there has AO that could spill...
    const frameDarkening = FRAME.reduce((total, _, k) => total + sum(off.pixels[k]!) - sum(on.pixels[k]!), 0) / FRAME.length;
    expect(frameDarkening, 'the post’s foot, its mean darkening').toBeGreaterThanOrEqual(9);
    // ...and the view beside it keeps its own (none).
    for (let k = FRAME.length; k < on.pixels.length; k++) {
      const detail = `beside the post at ${BESIDE[k - FRAME.length]!.join()}: ${on.pixels[k]} with AO, ${off.pixels[k]} without`;
      for (let c = 0; c < 3; c++) expect(Math.abs(on.pixels[k]![c]! - off.pixels[k]![c]!), detail).toBeLessThanOrEqual(3);
    }
    expect(problems).toEqual([]);
  });

  test('at the interior close-up: the crease where the bench’s seat meets its backrest against the wall darkens towards blue', async ({
    page,
  }) => {
    const problems = watchProblems(page);
    // Along the crease, clear of the grab pole on the left.
    const CREASE = grid(0.4, 0.78, 0.53, 0.57, 24, 6);
    const { on, off } = await withAndWithoutAo(page, 'interior', CREASE);
    expectCreaseDarkens(on.pixels, off.pixels, 'bench crease');
    expectGtaoAdds(on.counts, off.counts, 'interior');
    expect(problems).toEqual([]);
  });
});

test.describe('grass and rice (#64), on Medium and up', () => {
  // Standing at the first station (the station view): the train is at rest, so in the wind only
  // the grass behind the platform's railing moves. Points over that grass, clear of the posts (at
  // the window's right, between the grab poles: the vending machine stands at its left), down to
  // the station yard's verge just beyond the railing (#97: its grass is a yard's, sparser). Close
  // together, so that no few of them decide the shares below.
  const GRASS = grid(0.665, 0.885, 0.49, 0.56, 36, 18);
  const changed = (a: Pixel[], b: Pixel[]): number => a.filter((p, k) => p.some((v, c) => Math.abs(v - b[k]![c]!) > 2)).length;
  // 100 m before the braking point at cruise; about 34 s later the train stands at the stop.
  const stop = REFERENCE_VIEWS.station.freeze;
  const before = stop - CRUISE_SPEED ** 2 / (2 * STATION_BRAKE_DECEL) - 100;

  for (const preset of ['medium', 'high'] as const) {
    test(`at ${preset}: draws at the station, holds still while frozen, and sways in the wind as the ride’s time runs`, async ({ page }, testInfo) => {
      const problems = watchProblems(page);
      await page.goto(`./?seed=${REFERENCE_SEED}&freeze=${before}&quality=${preset}`);
      await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
      // The planter before the grass is drawn after the first picture.
      await postersPrinted(page);
      const arrival = await page.evaluate(() => window.__windowSeat!.simulate(36, 0.1, false).map((s) => s.state));
      expect(arrival).toEqual(['RUNNING', 'BRAKING', 'STOPPED']);
      const where = () => page.evaluate(() => [window.__windowSeat!.rideState, window.__windowSeat!.distance] as const);
      const at = await where();
      expect(at[0]).toBe('STOPPED');
      expect(Math.abs(at[1] - stop)).toBeLessThan(1e-6);
      const read = () => page.evaluate((pts) => window.__windowSeat!.readPixels(pts) as Pixel[], GRASS);
      const show = (visible: boolean) => page.evaluate((v) => window.__windowSeat!.setMeshesVisible('grass', v), visible);
      // A fifth of a second of the ride's time (the wind runs on its dt), standing at the stop.
      const wait = () => page.evaluate(() => void window.__windowSeat!.simulate(0.2, 1 / 30, false));

      // Frozen: the same pixels frame after frame.
      const shown = await read();
      await waitFrames(page, 2);
      expect(await read()).toEqual(shown);
      // Below, only the frames that are read are drawn.
      await stopLoop(page);
      // The grass is what is drawn there: hidden, most of the points change.
      expect(await show(false)).toBeGreaterThan(0);
      const bare = await read();
      const covered = changed(shown, bare);
      testInfo.annotations.push({ type: 'grass cover', description: `${covered} of ${GRASS.length} points` });
      expect(covered, 'points the grass covers').toBeGreaterThan(GRASS.length / 3);
      // With the grass hidden, the ride's time leaves those points as they were (nothing else
      // there moves while the train stands)...
      await wait();
      expect(changed(await read(), bare), 'points that move without the grass').toBe(0);
      // ...and with it shown, the wind moves them.
      await show(true);
      const still = await read();
      await wait();
      expect(changed(still, await read()), 'points the wind moves').toBeGreaterThanOrEqual(GRASS.length / 24);
      expect(await where()).toEqual(at);
      expect(problems).toEqual([]);
    });
  }
});
