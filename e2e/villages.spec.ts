import { expect, test, type Page } from '@playwright/test';
import { CAMERA_ACROSS_AISLE, CAMERA_FOV_DEG, CAMERA_HEIGHT, CHUNK_LENGTH, MIDDLE_BAND_MAX, TRAVEL_SCREEN_X } from '../src/config';
import { trackRise } from '../src/world/rise';
import { houseCell } from '../src/render/houseAtlas';
import { createHouseGeometry, fillHouses } from '../src/render/villages';
import { biomeWeights } from '../src/world/biomes';
import { generateChunk, type ChunkDescription } from '../src/world/generate';
import type { RoofFinish } from '../src/world/houseLooks';
import { landUseIn, parcelRow } from '../src/world/landuse';
import { FOREST_TREE_TRIANGLES } from './budgets';
import { RENDER_WAIT } from './timing';
import { drawFrozen, expectFrozenFramesIdentical, postersPrinted, SMALL_VIEWPORT, stopLoop, waitFrames } from './views';

// Villages and forests in the window, for the test seed, found through the debug handle (no
// hard-coded distances): frozen in a village, tiled roofs stand where the houses are; frozen in
// a forest, foliage stands where the trees are; frozen where paddies turn into a village, both
// show, field by field. The frozen frames are attached as screenshots.

// Small: what these look for is metres wide, and they draw many frames.
test.use({ viewport: SMALL_VIEWPORT });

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
  await waitFrames(page, 1);
}

/** The middle of the first 400 m with nothing but forest on a seed's line. */
function forestCore(seed: number): number {
  for (let d = 0; d < 30_000; d += 50) {
    if (Array.from({ length: 9 }, (_, i) => biomeWeights(seed, d + i * 50).forest).every((w) => w === 1)) return d + 200;
  }
  throw new Error(`no forest on seed ${seed}'s line`);
}

/** The chunk descriptions around a distance, as far along the line as the middle band can be seen. */
function chunksAround(seed: number, distance: number): ChunkDescription[] {
  const reach = MIDDLE_BAND_MAX * 2;
  const out: ChunkDescription[] = [];
  for (let k = Math.floor((distance - reach) / CHUNK_LENGTH); k * CHUNK_LENGTH < distance + reach; k++) out.push(generateChunk(seed, k));
  return out;
}

/**
 * Where a world point (distance along the line, height, lateral) falls in the frame, as
 * fractions from the top left, for the camera at rest at `distance` (frozen, it barely sways):
 * level, looking out across the aisle, its horizon at `horizonY`.
 */
function project(seed: number, distance: number, horizonY: number, aspect: number, x: number, height: number, lateral: number) {
  const t = Math.tan((CAMERA_FOV_DEG * Math.PI) / 360);
  const depth = lateral + CAMERA_ACROSS_AISLE;
  return {
    // The line runs towards frame left (TRAVEL_SCREEN_X).
    x: 0.5 + (TRAVEL_SCREEN_X * (x - distance)) / depth / (2 * t * aspect),
    y: horizonY - (height - CAMERA_HEIGHT - trackRise(seed, distance)) / depth / (2 * t),
    depth,
  };
}

/** Whether a frame point looks out of the window, clear of the window frame, its mullion and the grab poles. */
function inOpenWindow(p: { x: number; y: number }): boolean {
  if (p.x < 0.06 || p.x > 0.94 || p.y < 0.24 || p.y > 0.58) return false;
  return [0.36, 0.64, 0.905].every((post) => Math.abs(p.x - post) > 0.03);
}

const luma = (p: Pixel): number => p[0] * 0.3 + p[1] * 0.59 + p[2] * 0.11;
/**
 * Dark blue-grey kawara (in the light of golden hour): dark, clearly bluer than red and hardly
 * greener, which the purple far ridges, grass, foliage, plaster and sky are not (roofs in shade read
 * about [42,45,68], down to [39,42,61]; a ridge behind them, before #128, about [134,114,144]; a garden tree's crown
 * in shade behind a roof was [64,85,98], bluer than red but green over it). Bluer by a ratio, not by a
 * number of bytes, which shrinks with the shade's own brightness (#128).
 */
const kawaraLike = (p: Pixel): boolean => luma(p) < 105 && p[2] >= p[0] * 1.45 && p[1] - p[0] < 12;
/** Whether a pixel reads as a roof of its house's finish (#68): each kawara and sheet its own hue. */
const ROOF_LIKE: Readonly<Record<RoofFinish, (p: Pixel) => boolean>> = {
  ibushi: kawaraLike,
  // By a ratio in the shade, as the kawara's.
  silver: (p) => luma(p) < 150 && p[2] - p[0] >= Math.min(10, p[0] * 0.15),
  brown: (p) => luma(p) < 105 && p[0] - p[1] >= 15,
  tinRed: (p) => luma(p) < 110 && p[0] - p[1] >= Math.min(20, p[1] * 0.3),
  // Never redder than it is green, as the land and the sky behind it are, and blue, as the grass isn't.
  tinBlue: (p) => luma(p) < 140 && p[1] >= p[0] && p[2] - p[0] >= 15,
};
const roofLike = (p: Pixel, i: number, points: readonly { roof: RoofFinish }[]): boolean => ROOF_LIKE[points[i]!.roof](p);
/**
 * How many of `points` read as roof: half of them (a nearer house may hide one: in the line's
 * mirror image, #92, two of seed 7's six village roofs in the open window stand behind nearer
 * houses), and at least `least`.
 */
const roofsNeeded = (points: readonly unknown[], least: number): number => Math.max(least, Math.ceil(points.length * 0.5));

/** The pixels at frame points, from a frame drawn now. */
const pixelsAt = (page: Page, points: readonly { x: number; y: number }[]): Promise<Pixel[]> =>
  page.evaluate((pts) => window.__windowSeat!.readPixels(pts) as Pixel[], points.map((p) => [p.x, p.y] as const));

/**
 * Hide the houses (and their outlines) and read the same points again: what stands behind the
 * roofs must not read as roof, or the check above proves nothing.
 */
async function behindRoofs(page: Page, points: readonly { x: number; y: number }[]): Promise<Pixel[]> {
  expect(await page.evaluate(() => window.__windowSeat!.setMeshesVisible('houses-', false))).toBeGreaterThan(0);
  const pixels = await pixelsAt(page, points);
  await page.evaluate(() => window.__windowSeat!.setMeshesVisible('houses-', true));
  return pixels;
}
/** Dark foliage, greener than red (cedars in shadow lean blue), not sky or plaster. */
const foliageLike = (p: Pixel): boolean => luma(p) < 150 && p[1] > p[0] + 4;

/**
 * Frozen at `distance`: the frame size and horizon, with the haze (#53) and the colour
 * grade (#59) taken away. The checks here tell tile and leaf by their own colours as lit, which
 * the haze shifts towards the sky's with distance, and the grade towards its split tones; {@link
 * shoot} puts both back for the picture.
 */
async function look(page: Page, distance: number, seed: number): Promise<{ aspect: number; horizonY: number }> {
  await page.goto(`./?seed=${seed}&freeze=${distance}`);
  await ready(page);
  expect(await page.evaluate(() => window.__windowSeat!.distance)).toBe(distance);
  await page.evaluate(() => {
    window.__windowSeat!.setHazeVisible(false);
    window.__windowSeat!.setGradeVisible(false);
  });
  return page.evaluate(() => ({ aspect: window.__windowSeat!.cameraAspect, horizonY: window.__windowSeat!.horizonY }));
}

/**
 * The roofs of the houses in the open window, nearer than `depth`, as frame points: houses
 * whose roof slopes towards the window (a hipped roof always; a gabled one when its ridge runs
 * along the line, not showing its plastered gable end).
 */
function roofPoints(chunks: ChunkDescription[], distance: number, frame: { aspect: number; horizonY: number }, depth = 110) {
  return chunks.flatMap((c) =>
    c.middle.houses
      .filter((h) => h.type === 'hipped' || Math.abs(Math.sin(h.rotation)) < 0.5)
      // Just under the ridge, above the house's middle: on the slope facing the window.
      .map((h) => ({ roof: h.look.roof, ...project(c.seed, distance, frame.horizonY, frame.aspect, c.start + h.x, h.height - 0.9, h.lateral) }))
      .filter((p) => p.depth < depth && inOpenWindow(p)),
  );
}

async function shoot(page: Page, testInfo: import('@playwright/test').TestInfo, name: string): Promise<void> {
  await page.evaluate(() => {
    window.__windowSeat!.setHazeVisible(true);
    window.__windowSeat!.setGradeVisible(true);
  });
  const shot = await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  await page.evaluate(() => {
    window.__windowSeat!.setHazeVisible(false);
    window.__windowSeat!.setGradeVisible(false);
  });
  await testInfo.attach(name, { body: shot, contentType: 'image/png' });
}

test('frozen in a village, tiled roofs stand where the houses are', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  const seed = 7;
  await page.goto(`./?seed=${seed}&freeze=0`);
  await ready(page);
  // Stations stand in villages: look out a little past the first one.
  const station = await page.evaluate(() => window.__windowSeat!.nextFeature('station', 0));
  expect(station?.kind).toBe('station');
  const distance = Math.round(station!.end + 70);
  expect(await page.evaluate((d) => window.__windowSeat!.biomeAt(d).village, distance)).toBe(1);

  const frame = await look(page, distance, seed);
  const points = roofPoints(chunksAround(seed, distance), distance, frame);
  expect(points.length, 'houses in view').toBeGreaterThanOrEqual(4);
  const pixels = await pixelsAt(page, points);
  const needed = roofsNeeded(points, 3);
  expect(pixels.filter((p, i) => roofLike(p, i, points)).length, JSON.stringify(points.map((p, i) => [p.roof, pixels[i]]))).toBeGreaterThanOrEqual(needed);
  await shoot(page, testInfo, 'seed-7-village');
  const behind = await behindRoofs(page, points);
  expect(behind.filter((p, i) => roofLike(p, i, points)).length, JSON.stringify(behind)).toBeLessThan(needed);
  expect(errors).toEqual([]);
});

test('frozen in a forest, foliage stands where the trees are', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  const seed = 7;
  await page.goto(`./?seed=${seed}&freeze=0`);
  await ready(page);
  // The first forest core: 400 m with nothing but forest, early on the line.
  const distance = await page.evaluate(() => {
    const h = window.__windowSeat!;
    for (let d = 0; d < 30_000; d += 50) {
      let core = true;
      for (let e = 0; e <= 400 && core; e += 50) core = h.biomeAt(d + e).forest === 1;
      if (core) return d + 200;
    }
    return null;
  });
  expect(distance).not.toBeNull();

  const frame = await look(page, distance!, seed);
  const crowns = chunksAround(seed, distance!).flatMap((c) =>
    c.middle.trees
      .map((t) => project(c.seed, distance!, frame.horizonY, frame.aspect, c.start + t.x, t.height * 0.7, t.lateral))
      .filter((p) => p.depth < 110 && inOpenWindow(p)),
  );
  expect(crowns.length, 'trees in view').toBeGreaterThanOrEqual(20);
  const pixels = await pixelsAt(page, crowns);
  await shoot(page, testInfo, 'seed-7-forest');
  // Painted leaves run from cool shade to gold in the sun, so what tells them is that the point is
  // another colour without the trees; those in shade are still leaf-coloured.
  expect(await page.evaluate(() => window.__windowSeat!.setMeshesVisible('trees-', false))).toBeGreaterThan(0);
  const bare = await pixelsAt(page, crowns);
  const drawn = pixels.filter((p, i) => Math.abs(p[0] - bare[i]![0]) + Math.abs(p[1] - bare[i]![1]) + Math.abs(p[2] - bare[i]![2]) > 12);
  expect(drawn.length, JSON.stringify(pixels.slice(0, 20))).toBeGreaterThanOrEqual(Math.ceil(crowns.length * 0.8));
  expect(drawn.filter(foliageLike).length, JSON.stringify(drawn.slice(0, 20))).toBeGreaterThanOrEqual(Math.ceil(crowns.length * 0.4));
  expect(errors).toEqual([]);
});

// #136: one painted card a tree on Low, two near by from Medium up.
for (const preset of ['low', 'high'] as const) {
  test(`frozen in a forest on ${preset}, its trees hold still, within their allowance`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await page.goto(`./?seed=7&freeze=${forestCore(7)}&quality=${preset}`);
    await ready(page);
    const drawn = await drawFrozen(page);
    expect(drawn.quality.preset).toBe(preset);
    expectFrozenFramesIdentical(drawn, `the forest on ${preset}`);
    const { treeTriangles } = drawn.renderInfo;
    // The forest is there: a card a tree on Low, and from Medium up the near crowns and the shadows too.
    expect(treeTriangles).toBeGreaterThan({ low: 2_500, high: 8_000 }[preset]);
    expect(treeTriangles, JSON.stringify(drawn.renderInfo)).toBeLessThanOrEqual(FOREST_TREE_TRIANGLES[preset]);
    await stopLoop(page);
    const shot = await page.screenshot({ path: testInfo.outputPath(`seed-7-forest-${preset}.png`) });
    await testInfo.attach(`seed-7-forest-${preset}`, { body: shot, contentType: 'image/png' });
    expect(errors).toEqual([]);
  });
}

test('where paddies turn into a village, fields and houses mix field by field, with no seam', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  const seed = 7;
  await page.goto(`./?seed=${seed}&freeze=0`);
  await ready(page);
  // The first transition between paddies and a village after the first station: a place in it
  // where both weigh at least 0.3, looking straight out over a rice paddy in the nearest row.
  const station = await page.evaluate(() => window.__windowSeat!.nextFeature('station', 0));
  const candidates = await page.evaluate((from) => {
    const h = window.__windowSeat!;
    const out: number[] = [];
    for (let d = from; d < from + 60_000 && out.length < 200; d += 10) {
      const w = h.biomeAt(d);
      if (w.paddies >= 0.3 && w.village >= 0.3) out.push(d);
    }
    return out;
  }, Math.round(station!.end));
  // Two of its houses' roofs show there: they stand along the hamlets' lanes (#98), so at some
  // such places the open window looks between them.
  const rest = await page.evaluate(() => ({ aspect: window.__windowSeat!.cameraAspect, horizonY: window.__windowSeat!.horizonY }));
  const distance = candidates.find((d) => {
    const chunks = chunksAround(seed, d);
    const overPaddy = chunks.some((c) =>
      c.middle.groundStrips.some((s) => s.row === 0 && s.cover === 'paddy' && c.start + s.x0 < d - 10 && c.start + s.x1 > d + 10),
    );
    return overPaddy && roofPoints(chunks, d, rest, 140).length >= 2;
  });
  expect(distance, `candidates ${candidates}`).toBeDefined();

  const frame = await look(page, distance!, seed);
  const chunks = chunksAround(seed, distance!);
  // Along each row of blocks in view, the hamlets' parcels (its lots, and its land without any)
  // alternate with paddies and dry fields: the land use mixes block by block rather than
  // switching once at a seam.
  const t = Math.tan((CAMERA_FOV_DEG * Math.PI) / 360) * frame.aspect;
  let switches = 0;
  let villageFields = 0;
  let farmFields = 0;
  for (let row = 0; row < 3; row++) {
    const parcels = landUseIn(seed, distance! - MIDDLE_BAND_MAX * 2, distance! + MIDDLE_BAND_MAX * 2)
      .parcels.filter((p) => parcelRow(p) === row)
      .filter((p) => {
        const reach = (p.lateral1 + CAMERA_ACROSS_AISLE) * t;
        return p.x1 > distance! - reach && p.x0 < distance! + reach;
      })
      .sort((a, b) => a.x0 - b.x0);
    const village = parcels.map((p) => p.kind === 'hamlet');
    villageFields += village.filter(Boolean).length;
    farmFields += parcels.filter((p) => p.kind === 'paddy' || p.kind === 'field').length;
    for (let i = 1; i < village.length; i++) if (village[i] !== village[i - 1]) switches++;
  }
  expect(villageFields).toBeGreaterThan(0);
  expect(farmFields).toBeGreaterThan(0);
  expect(switches).toBeGreaterThanOrEqual(3);
  // And the houses on its hamlet parcels are drawn.
  const points = roofPoints(chunks, distance!, frame, 140);
  expect(points.length, 'houses in view').toBeGreaterThanOrEqual(2);
  const pixels = await pixelsAt(page, points);
  const needed = roofsNeeded(points, 2);
  expect(pixels.filter((p, i) => roofLike(p, i, points)).length, JSON.stringify(points.map((p, i) => [p.roof, pixels[i]]))).toBeGreaterThanOrEqual(needed);
  await shoot(page, testInfo, 'seed-7-village-transition');
  const behind = await behindRoofs(page, points);
  expect(behind.filter((p, i) => roofLike(p, i, points)).length, JSON.stringify(behind)).toBeLessThan(needed);
  expect(errors).toEqual([]);
});

test('the panes of the village’s windows hold the sky: brighter and bluer than the walls beside them, at Medium (#68)', async ({ page }) => {
  const errors = collectErrors(page);
  const seed = 7;
  // Looking out at three old houses by the line, their boarded fronts to the window.
  const distance = 2560;
  await page.goto(`./?seed=${seed}&freeze=${distance}&quality=medium`);
  await ready(page);
  await waitFrames(page, 2);
  const frame = await page.evaluate(() => {
    const h = window.__windowSeat!;
    h.setHazeVisible(false);
    return { aspect: h.cameraAspect, horizonY: h.horizonY };
  });
  // Every pane that faces the window, from the houses' own meshes: a point in the glass, high in its
  // second light, and one on the wall to either side of the frame.
  const pairs: { glass: { x: number; y: number }; walls: { x: number; y: number }[] }[] = [];
  const { geometry, writer } = createHouseGeometry();
  const cells = [['sash4', 0.375], ['sash2', 0.27], ['sash2Curtain', 0.4]] as const;
  for (const c of chunksAround(seed, distance)) {
    for (const h of c.middle.houses.filter((o) => o.lateral < 40 && (o.look.walls === 'yakisugi' || o.look.walls === 'boards'))) {
      fillHouses(geometry, writer, [h]);
      for (let i = 0; i + 3 < writer.vertices; i++) {
        for (const [name, across] of cells) {
          const r = houseCell(name);
          // A pane's u has its lamp in its whole part (#139; src/render/surface.ts, lampU), and is as fine as a float then holds.
          const u = writer.uv[i * 2]!;
          if (Math.abs(u - Math.floor(u) - r.u0) > 1e-4 || Math.abs(writer.uv[i * 2 + 1]! - r.v0) > 1e-6 || writer.normal[i * 3 + 2]! < 0.9) continue;
          // The cell's corners in order: its foot's two ends, then its head's.
          const at = (k: number): number[] => [...writer.position.slice((i + k) * 3, (i + k) * 3 + 3)];
          const [a, b, top] = [at(0), at(1), at(2)] as [number[], number[], number[]];
          const point = (u: number, v: number): { x: number; y: number } =>
            project(c.seed, distance, frame.horizonY, frame.aspect, c.start + a[0]! + (b[0]! - a[0]!) * u, a[1]! + (top[1]! - a[1]!) * v, -(a[2]! + (b[2]! - a[2]!) * u));
          const width = Math.hypot(b[0]! - a[0]!, b[2]! - a[2]!);
          const pair = { glass: point(across, 0.75), walls: [point(-0.25 / width, 0.7), point(1 + 0.25 / width, 0.7)] };
          if ([pair.glass, ...pair.walls].every(inOpenWindow)) pairs.push(pair);
        }
      }
    }
  }
  expect(pairs.length, 'panes in view').toBeGreaterThanOrEqual(3);
  const pixels = await pixelsAt(page, pairs.flatMap((p) => [p.glass, ...p.walls]));
  await stopLoop(page);
  const blueness = (p: Pixel): number => p[2] - p[0];
  const read = pairs.map((_, i) => {
    const [glass, left, right] = pixels.slice(i * 3, i * 3 + 3) as [Pixel, Pixel, Pixel];
    // The darker side: the other may be a shutter's box or a post, lit on its edge.
    const wall = luma(left) < luma(right) ? left : right;
    return { glass, wall, sky: luma(glass) > luma(wall) + 15 && blueness(glass) > blueness(wall) + 8 };
  });
  // A porch's post or the washing may stand before one of them.
  expect(read.filter((r) => r.sky).length, JSON.stringify(read)).toBeGreaterThanOrEqual(Math.ceil(read.length * 0.7));
  expect(errors).toEqual([]);
});
