import { expect, test, type Page } from '@playwright/test';
import { PRESETS, type QualityPreset } from '../src/render/quality';
import { GTAO_ADDS, referenceQuery, SKY_LIGHT_RENDER_TARGETS, type ReferenceViewName, type RenderMeasure } from './budgets';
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

test.use({ viewport: SMALL_VIEWPORT });

const PRESETS_ABOVE_LOW: readonly QualityPreset[] = ['medium', 'high', 'ultra'];

for (const preset of PRESETS_ABOVE_LOW) {
  test.describe(`?quality=${preset}`, () => {
    for (const view of VIEW_NAMES) {
      test(`at the ${view} view: draws without errors, within its render budget, frozen frames identical`, async ({ page }) => {
        const problems = watchProblems(page);
        await openView(page, view, preset);
        expect(await page.evaluate(() => window.__windowSeat!.pipeline)).toMatchObject({
          path: PRESETS[preset].renderPath,
          samples: PRESETS[preset].msaaSamples,
          ao: { resolution: PRESETS[preset].gtao.resolution, directions: PRESETS[preset].gtao.directions },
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
  // The village: the underside of the near house's pent roof (pixel by pixel along the band of
  // the frame it runs along), and points of sky, cloud and far ridges between the straps and wires.
  const EAVES = grid(0.31, 0.47, 0.405, 0.42, 48, 4);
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
  const GROUND = grid(0.06, 0.3, 0.5, 0.58, 6);
  const GROUND_MEAN_DARKENING = 4;

  test('at the village view: an eave underside darkens towards blue, the sky and far band keep their bytes, no scene re-render', async ({
    page,
  }) => {
    const problems = watchProblems(page);
    const points = [...EAVES, ...SKY, ...GROUND];
    const on = await mediumFrame(page, 'village', true, points);
    const off = await mediumFrame(page, 'village', false, points);
    const part = (frame: { pixels: Pixel[] }, from: number, count: number) => frame.pixels.slice(from, from + count);

    expectCreaseDarkens(part(on, 0, EAVES.length), part(off, 0, EAVES.length), 'village eave');
    expect(part(on, EAVES.length, SKY.length), 'the sky and far band, bit for bit').toEqual(part(off, EAVES.length, SKY.length));
    const ground = EAVES.length + SKY.length;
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
