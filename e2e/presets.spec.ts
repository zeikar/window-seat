import { expect, test, type Page } from '@playwright/test';
import { PRESETS, type QualityPreset } from '../src/render/quality';
import { CRUISE_SPEED, STATION_BRAKE_DECEL } from '../src/config';
import { bloomAdds, GTAO_ADDS, REFERENCE_SEED, REFERENCE_VIEWS, referenceQuery, SHAFTS_ADDS, SKY_LIGHT_RENDER_TARGETS, type ReferenceViewName, type RenderMeasure } from './budgets';
import { expectPlatformShadows } from './shadowProbe';
import { expectSurfaceProbe } from './surfaceProbe';
import { RENDER_WAIT } from './timing';
import { expectFrozenFramesIdentical, expectWithinBudget, frameCounts, openView, SMALL_VIEWPORT, VIEW_NAMES, waitFrames, watchProblems } from './views';

// Smoke tests of the presets above Low (#48), at every reference view of e2e/budgets.ts:
// `?quality=medium|high|ultra` at 640×360, frozen, a few frames each. Each draws through its
// HDR target with its MSAA samples and no WebGL, shader or page error, draws into exactly its
// render targets, stays within its render budget (programs among the counts), keeps its sky
// light's targets (#54), and frozen frames are pixel-identical. Low's views are checked with its
// screenshots (e2e/screens.spec.ts). At High's first view, the surface material is also probed
// against its CPU mirror; at Medium's station, the sun's cast shadows on it are read on and off.
//
// Then GTAO (#57) at Medium, against the same view with `?ao=0`: creases darken towards the
// palette's blue-violet AO tint, the sky and the far band keep their exact bytes, open ground is
// never lightened nor greyed, the window frame's own AO does not spill onto the view beside it,
// and the frame adds only GTAO's own passes (no scene re-render).
//
// Then bloom, the sun shafts and the lens at High (#58): with the sun moved into frame, bloom
// brightens the sky within 3° of the sun against `?bloom=0` and leaves it 30° away; the default
// sun, about 20° beyond the right edge, still draws shafts into the sky at the window's right,
// against `?shafts=0`, and none onto the carriage; and with the sun moved below the horizon the
// shafts' two passes are not drawn at all.
//
// Then the grass and rice (#64) at Medium and High, standing at the first station: they draw
// there, hold still while frozen, and sway in the wind as the ride's time runs (and nothing else
// on that ground moves with it).

test.use({ viewport: SMALL_VIEWPORT });

const PRESETS_ABOVE_LOW: readonly QualityPreset[] = ['medium', 'high', 'ultra'];

for (const preset of PRESETS_ABOVE_LOW) {
  test.describe(`?quality=${preset}`, () => {
    for (const view of VIEW_NAMES) {
      test(`at the ${view} view: draws without errors, within its render budget, frozen frames identical`, async ({ page }) => {
        // Ultra's grass (#64, up to 1.45 M triangles) is vertex-shaded on the CPU by SwiftShader:
        // its views take 35–60 s on CI, so they get twice the default 60 s.
        if (preset === 'ultra') test.setTimeout(120_000);
        const problems = watchProblems(page);
        await openView(page, view, preset);
        expect(await page.evaluate(() => window.__windowSeat!.pipeline)).toMatchObject({
          path: PRESETS[preset].renderPath,
          samples: PRESETS[preset].msaaSamples,
          ao: { resolution: PRESETS[preset].gtao.resolution, directions: PRESETS[preset].gtao.directions },
          bloom: { levels: PRESETS[preset].bloom.levels },
          shafts: PRESETS[preset].shafts.resolution > 0 ? { resolution: PRESETS[preset].shafts.resolution, taps: PRESETS[preset].shafts.taps } : null,
          lens: {
            vignette: PRESETS[preset].grade.vignette,
            grain: PRESETS[preset].grade.grain,
            chromaticAberration: PRESETS[preset].grade.chromaticAberration,
          },
        });
        await expectWithinBudget(page, preset, view);
        // The sky light keeps its capture, its PMREM and its SH (src/render/light/ibl.ts).
        expect(await page.evaluate(() => window.__windowSeat!.skyLight)).toMatchObject({
          mode: 'gpu',
          size: PRESETS[preset].pmremSize,
          pending: false,
          renderTargets: SKY_LIGHT_RENDER_TARGETS[preset],
        });
        await expectFrozenFramesIdentical(page, `${preset} at ${view}`);
        // The surface material at High's defines (the sky's environment specular) against its
        // CPU mirror, once (Low's: e2e/look.spec.ts).
        if (preset === 'high' && view === VIEW_NAMES[0]) await expectSurfaceProbe(page, 'High');
        // The sun's cast shadows on the surface material (the platform's concrete), on and off,
        // in this page load (the ground's: e2e/shadows.spec.ts).
        if (preset === 'medium' && view === 'station') await expectPlatformShadows(page);
        expect(problems).toEqual([]);
      });
    }
  });
}

type Pixel = [number, number, number, number];
type Point = readonly [number, number];

/** A frame of a reference view at Medium, with or without AO: pixels at `points`, and its counts. */
async function mediumFrame(page: Page, view: ReferenceViewName, ao: boolean, points: readonly Point[]) {
  await page.goto(`./?${referenceQuery(view)}&quality=medium${ao ? '' : '&ao=0'}`);
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
  await waitFrames(page, 2);
  expect(await page.evaluate(() => window.__windowSeat!.pipeline.ao !== null)).toBe(ao);
  const pixels = await page.evaluate((pts) => window.__windowSeat!.readPixels(pts) as Pixel[], points);
  const counts = await frameCounts(page);
  return { pixels, counts };
}

/** A grid of `nx` × `ny` points over a box of the canvas (fractions from the top left). */
function grid(x0: number, x1: number, y0: number, y1: number, nx: number, ny = nx): Point[] {
  const points: Point[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) points.push([x0 + ((x1 - x0) * i) / (nx - 1), y0 + ((y1 - y0) * j) / (ny - 1)]);
  return points;
}

const sum = ([r, g, b]: Pixel): number => r + g + b;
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

test.describe('GTAO at Medium (#57), against ?ao=0', () => {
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
    const on = await mediumFrame(page, 'station', true, EAVES);
    const off = await mediumFrame(page, 'station', false, EAVES);
    expectCreaseDarkens(on.pixels, off.pixels, 'station eave');
    expectGtaoAdds(on.counts, off.counts, 'station');
    expect(problems).toEqual([]);
  });

  test('at the village view: the sky and far band keep their bytes, open ground all but as it was, no scene re-render', async ({ page }) => {
    const problems = watchProblems(page);
    const points = [...SKY, ...GROUND];
    const on = await mediumFrame(page, 'village', true, points);
    const off = await mediumFrame(page, 'village', false, points);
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
    const on = await mediumFrame(page, 'paddies', true, [...FRAME, ...BESIDE]);
    const off = await mediumFrame(page, 'paddies', false, [...FRAME, ...BESIDE]);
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
    const on = await mediumFrame(page, 'interior', true, CREASE);
    const off = await mediumFrame(page, 'interior', false, CREASE);
    expectCreaseDarkens(on.pixels, off.pixels, 'bench crease');
    expectGtaoAdds(on.counts, off.counts, 'interior');
    expect(problems).toEqual([]);
  });
});

/** A frame of the paddies at High, with or without bloom or the shafts (`off`), the sun at `sun` (azimuth, elevation) if given. */
async function highFrame(page: Page, off: '' | 'bloom' | 'shafts', points: readonly Point[], sun?: readonly [number, number]) {
  await page.goto(`./?${referenceQuery('paddies')}&quality=high${off ? `&${off}=0` : ''}`);
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
  if (sun) await page.evaluate(([az, el]) => (window.__windowSeat!.setSunAzimuth(az), window.__windowSeat!.setSunElevation(el)), sun);
  await waitFrames(page, 2);
  const pipeline = await page.evaluate(() => window.__windowSeat!.pipeline);
  expect(pipeline.bloom !== null, 'bloom').toBe(off !== 'bloom');
  expect(pipeline.shafts !== null, 'shafts').toBe(off !== 'shafts');
  const pixels = await page.evaluate((pts) => window.__windowSeat!.readPixels(pts) as Pixel[], points);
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

  test('bloom brightens the sky within 3° of a sun in frame, leaves it 30° away, and adds only its own passes', async ({ page }) => {
    const problems = watchProblems(page);
    // Where the sun falls: the shafts pass projects it (bottom-up UV).
    await page.goto(`./?${referenceQuery('paddies')}&quality=high`);
    await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
    await page.evaluate(([az, el]) => (window.__windowSeat!.setSunAzimuth(az), window.__windowSeat!.setSunElevation(el)), SUN_IN_FRAME);
    await waitFrames(page, 1);
    const [u, v] = (await page.evaluate(() => window.__windowSeat!.pipeline.shafts!.sunUv)) as [number, number];
    const sun: Point = [u, 1 - v];
    expect(u, 'the sun in frame').toBeGreaterThan(0.1);
    expect(u).toBeLessThan(0.9);
    const near = [...ring(sun, 1.5), ...ring(sun, 2), ...ring(sun, 3)];
    // 30° away: left of and below the sun, all on screen.
    const far = ring(sun, 30).filter(([x, y]) => x > 0.01 && x < 0.99 && y > 0.01 && y < 0.99);
    expect(far.length).toBeGreaterThanOrEqual(3);
    const on = await highFrame(page, '', [...near, ...far], SUN_IN_FRAME);
    const off = await highFrame(page, 'bloom', [...near, ...far], SUN_IN_FRAME);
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
      for (let c = 0; c < 3; c++) expect(Math.abs(on.pixels[k]![c]! - off.pixels[k]![c]!), `30° away, ${detail(k)}`).toBeLessThanOrEqual(2);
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
    await page.goto(`./?${referenceQuery('paddies')}&quality=high`);
    await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
    await waitFrames(page, 1);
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

test.describe('grass and rice (#64), on Medium and up', () => {
  // Standing at the first station (the station view): the train is at rest, so in the wind only
  // the grass behind the platform's railing moves. Points over that grass, clear of the posts (at
  // the window's right, between the grab poles: the vending machine stands at its left), down to
  // the station yard's verge just beyond the railing (#97: its grass is a yard's, sparser).
  const GRASS = grid(0.665, 0.885, 0.49, 0.56, 12, 6);
  const changed = (a: Pixel[], b: Pixel[]): number => a.filter((p, k) => p.some((v, c) => Math.abs(v - b[k]![c]!) > 2)).length;
  // 100 m before the braking point at cruise; about 34 s later the train stands at the stop.
  const stop = REFERENCE_VIEWS.station.freeze;
  const before = stop - CRUISE_SPEED ** 2 / (2 * STATION_BRAKE_DECEL) - 100;

  for (const preset of ['medium', 'high'] as const) {
    test(`at ${preset}: draws at the station, holds still while frozen, and sways in the wind as the ride’s time runs`, async ({ page }) => {
      const problems = watchProblems(page);
      await page.goto(`./?seed=${REFERENCE_SEED}&freeze=${before}&quality=${preset}`);
      await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
      const arrival = await page.evaluate(() => window.__windowSeat!.simulate(36, 1 / 30).map((s) => s.state));
      expect(arrival).toEqual(['RUNNING', 'BRAKING', 'STOPPED']);
      const where = () => page.evaluate(() => [window.__windowSeat!.rideState, window.__windowSeat!.distance] as const);
      const at = await where();
      expect(at[0]).toBe('STOPPED');
      expect(Math.abs(at[1] - stop)).toBeLessThan(1e-6);
      const read = () => page.evaluate((pts) => window.__windowSeat!.readPixels(pts) as Pixel[], GRASS);
      const show = (visible: boolean) => page.evaluate((v) => window.__windowSeat!.setMeshesVisible('grass', v), visible);
      // A fifth of a second of the ride's time (the wind runs on its dt), standing at the stop.
      const wait = () => page.evaluate(() => void window.__windowSeat!.simulate(0.2, 1 / 30));

      // Frozen: the same pixels frame after frame.
      const shown = await read();
      await waitFrames(page, 2);
      expect(await read()).toEqual(shown);
      // The grass is what is drawn there: hidden, most of the points change.
      expect(await show(false)).toBeGreaterThan(0);
      const bare = await read();
      expect(changed(shown, bare), 'points the grass covers').toBeGreaterThan(GRASS.length / 3);
      // With the grass hidden, the ride's time leaves those points as they were (nothing else
      // there moves while the train stands)...
      await wait();
      expect(changed(await read(), bare), 'points that move without the grass').toBe(0);
      // ...and with it shown, the wind moves them.
      await show(true);
      const still = await read();
      await wait();
      expect(changed(still, await read()), 'points the wind moves').toBeGreaterThanOrEqual(3);
      expect(await where()).toEqual(at);
      expect(problems).toEqual([]);
    });
  }
});
