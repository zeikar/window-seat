import { expect, test, type Page } from '@playwright/test';
import {
  CHUNK_LENGTH,
  FACING,
  LOOP_TRACK_SPACING_M,
  PLATFORM_COPING_M,
  PLATFORM_EDGE_LATERAL_M,
  PLATFORM_HEIGHT_M,
  PLATFORM_SLAB_M,
  PLATFORM_TACTILE_M,
  STATION_BOARD_BOTTOM_M,
  STATION_BOARD_HEIGHT_M,
  STATION_BOARD_LATERAL_M,
  STATION_BOARD_OFFSET_M,
  STATION_BOARD_WIDTH_M,
  STATION_EXIT_OFFSET_M,
  STATION_ROOF_THICKNESS_M,
  STATION_SHEET_THICKNESS_M,
} from '../src/config';
import { nextStop } from '../src/world/line';
import { roofTopAt } from '../src/world/stations';
import { RENDER_WAIT } from './timing';
import { COUNTS_VIEWPORT, firstFrameResources, keepFirstFrameResources, postersPrinted, SMALL_VIEWPORT, stopLoop, waitFrames } from './views';

// The stations (#27), frozen at seed 7's first stop: the window frames the platform under its
// roof, the name board in the middle (painted in the station-name face once it has loaded), the
// bench and the vending machine, with no seam where a chunk edge cuts the roof. Where the doors open
// on the left, it frames the platform across the passing loop (#168). Its tactile paving
// is yellow along the platform's edge and on the path to the exit (#69). And riding past
// several stations keeps the renderer's resources steady: props and boards are refilled in
// their slots' pools.

type Pixel = [number, number, number, number];
type Point = { x: number; y: number; hidden: boolean };

const SEED = 7;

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

/** Where world points (distance along the line, height, lateral) fall on the canvas now. */
const screenPoints = (page: Page, points: readonly (readonly [number, number, number])[]): Promise<Point[]> =>
  page.evaluate((list) => list.map(([d, h, l]) => window.__windowSeat!.screenPoint(d, h, l)), points as [number, number, number][]);

/**
 * Pixels at fractions of the canvas from the top left, all from one drawn frame. As one JSON
 * string each way: Playwright copies an array out of the page (and into it) element by element.
 */
const pixels = async (page: Page, points: readonly { x: number; y: number }[]): Promise<Pixel[]> =>
  JSON.parse(
    await page.evaluate((list) => JSON.stringify(window.__windowSeat!.readPixels(JSON.parse(list))), JSON.stringify(points.map((p) => [p.x, p.y]))),
  ) as Pixel[];

const brightness = (p: Pixel): number => p[0] + p[1] + p[2];
const chroma = ([r, g, b]: Pixel): number => Math.max(r, g, b) - Math.min(r, g, b);
/** The hue (degrees) of a colour whose red is its largest channel: reds, oranges and yellows. */
const warmHue = ([r, g, b]: Pixel): number => (60 * (g - b)) / Math.max(r - b, 1);

/**
 * Where to look for the roof's underside: along the line from the stop (between the rafters,
 * clear of the grab poles and the mullion) and its lateral distance (m).
 */
const ROOF_SAMPLE_X = [-3.8, -0.6, 2.7];
const ROOF_SAMPLE_LATERAL = 5.8;
/**
 * Where to look across the chunk edge near seed 7's stop: laterals (m) on the platform's top and
 * on the roof's underside, clear of the bench, the board's posts and the rafters.
 */
const SEAM_PLATFORM_LATERALS = [5.0, 5.1, 5.2, 5.3, 5.4, 5.5];
const SEAM_ROOF_LATERALS = [4.5, 4.75, 5.0, 5.25, 5.5];
/** Pixels either side of the edge to look along: past both pieces' overlapping ends. */
const SEAM_HALF_WIDTH_PX = 7;
/** How far (of 765) the joint at the edge may lie outside its neighbours' range of brightness: their wear. */
const SEAM_TOLERANCE = 25;

test('frozen at the first stop, the window shows the roof and a legible name board', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  const stop = nextStop(SEED, 0).stop;
  await page.goto(`./?seed=${SEED}&freeze=${stop}`);
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 2, null, RENDER_WAIT);
  // The boards are painted again once the station-name face has loaded: wait for it, then for
  // a few more frames (the repaint happens in the next update, the upload in the next draw).
  await page.waitForFunction(() => document.fonts.check('700 32px "Window Seat Station"', '駅'), null, RENDER_WAIT);
  await waitFrames(page, 4);
  // Nothing below needs the loop (each read of pixels draws its own frame), and every call would
  // wait behind the frames it goes on drawing: a second or more each on CI.
  await stopLoop(page);
  const { width, height } = await page.evaluate(() => ({ width: window.__windowSeat!.width, height: window.__windowSeat!.height }));

  // The main board, in the middle of the window: its panel's corners on the canvas. The train
  // travels towards frame left, so the board's end further along the line is on the left.
  const bottom = PLATFORM_HEIGHT_M + STATION_BOARD_BOTTOM_M;
  const board = stop + STATION_BOARD_OFFSET_M;
  const [topLeft, bottomRight] = (await screenPoints(page, [
    [board + STATION_BOARD_WIDTH_M / 2, bottom + STATION_BOARD_HEIGHT_M, STATION_BOARD_LATERAL_M],
    [board - STATION_BOARD_WIDTH_M / 2, bottom, STATION_BOARD_LATERAL_M],
  ])) as [Point, Point];
  expect(topLeft.x).toBeLessThan(bottomRight.x);
  // Not mirrored: the world is drawn as a mirror image along the line (its board mesh's world
  // matrix has determinant −1), and the board's face counter-mirrors its texture, so the painted
  // board runs from its left edge (u = 0) to its right edge (u = 1) left to right on screen.
  const face = await page.evaluate(() => window.__windowSeat!.boardFace());
  expect(face, 'a board face is built').not.toBeNull();
  expect(face!.determinant).toBeCloseTo(-1, 6);
  expect(face!.left, JSON.stringify(face)).toBeLessThan(face!.right);
  expect(face!.left).toBeCloseTo(topLeft.x, 2);
  expect(face!.right).toBeCloseTo(bottomRight.x, 2);
  const at = (u: number, v: number) => ({
    x: topLeft.x + (bottomRight.x - topLeft.x) * u,
    y: topLeft.y + (bottomRight.y - topLeft.y) * v,
  });
  // Inside the window, clear of the grab pole and the mullion, and big enough to read at 720p.
  expect(topLeft.hidden || bottomRight.hidden).toBe(false);
  expect(topLeft.x).toBeGreaterThan(0.37);
  expect(bottomRight.x).toBeLessThan(0.635);
  expect((bottomRight.y - topLeft.y) * height).toBeGreaterThan(90);

  // The name's band: light panel round dark ink strokes (the kanji, about 40 px tall).
  const kanji: { x: number; y: number }[] = [];
  for (let i = 0; i < 40; i++) for (let j = 0; j < 12; j++) kanji.push(at(0.25 + (i / 39) * 0.5, 0.1 + (j / 11) * 0.34));
  const panelPoints = [at(0.08, 0.3), at(0.92, 0.3), at(0.08, 0.6), at(0.92, 0.6)];
  const boardPixels = await pixels(page, [...kanji, ...panelPoints, at(0.4, 0.86), at(0.6, 0.86)]);
  const kanjiPixels = boardPixels.slice(0, kanji.length);
  const panel = boardPixels.slice(kanji.length, kanji.length + panelPoints.length);
  const stripe = boardPixels.slice(kanji.length + panelPoints.length);
  const panelBrightness = Math.min(...panel.map(brightness));
  // It hangs in the roof's shade: white there is a cool white, light but well under the sky, and
  // never violet (#128: its chroma was about twice this). Its name stands out against it, below.
  expect(panelBrightness, `panel ${JSON.stringify(panel)}`).toBeGreaterThan(380);
  for (const p of panel) expect(chroma(p), `panel ${p}`).toBeLessThan(45);
  const ink = kanjiPixels.filter((p) => brightness(p) < panelBrightness * 0.5).length;
  const paper = kanjiPixels.filter((p) => brightness(p) > panelBrightness * 0.85).length;
  // Strokes cover a good share of the name's band, and most of it is still the panel.
  expect(ink, `ink ${ink} of ${kanjiPixels.length}`).toBeGreaterThan(kanjiPixels.length * 0.08);
  expect(paper, `paper ${paper} of ${kanjiPixels.length}`).toBeGreaterThan(kanjiPixels.length * 0.4);
  // The stripe along the bottom: the line colour, green.
  expect(stripe).toHaveLength(2);
  for (const p of stripe) expect(p[1], `stripe ${p}`).toBeGreaterThan(p[0]);

  // The roof: its underside along the top of the window, between the rafters (seen at about
  // 7 m), in the shade: a dark, warm red-brown, far darker than the sky it hides.
  const underside = roofTopAt(ROOF_SAMPLE_LATERAL) - STATION_ROOF_THICKNESS_M - 0.03;
  const roofPoints = await screenPoints(
    page,
    ROOF_SAMPLE_X.map((x) => [stop + x, underside, ROOF_SAMPLE_LATERAL] as const),
  );
  for (const p of roofPoints) expect(p.hidden).toBe(false);
  for (const p of await pixels(page, roofPoints)) {
    expect(brightness(p), `roof ${p}`).toBeLessThan(panelBrightness * 0.6);
    expect(p[0], `roof ${p}`).toBeGreaterThan(p[1]);
  }

  // Seed 7's stop is within a metre of a chunk edge, which cuts the platform and the roof in the
  // window, at a joint between two slabs and a lap between two roof sheets. That joint looks like
  // the next ones either side, inside the chunks: nothing shows through it, and no end face or
  // outline stands along it (a gap, or an outline, is darker or lighter by far more).
  const edge = Math.ceil(stop / CHUNK_LENGTH) * CHUNK_LENGTH;
  expect(edge - stop).toBeLessThan(2);
  const laterals = [
    ...SEAM_PLATFORM_LATERALS.map((l) => [PLATFORM_HEIGHT_M, l] as const),
    ...SEAM_ROOF_LATERALS.map((l) => [roofTopAt(l) - STATION_SHEET_THICKNESS_M, l] as const),
  ];
  const joints = [edge, edge - PLATFORM_SLAB_M, edge + PLATFORM_SLAB_M];
  const across = await screenPoints(page, joints.flatMap((d) => laterals.map(([h, l]) => [d, h, l] as const)));
  for (const seam of across) expect(seam.hidden).toBe(false);
  const length = 2 * SEAM_HALF_WIDTH_PX + 1;
  const strips = await pixels(
    page,
    across.flatMap((seam) => Array.from({ length }, (_, i) => ({ x: seam.x + (i - SEAM_HALF_WIDTH_PX) / width, y: seam.y }))),
  );
  expect(strips).toHaveLength(across.length * length);
  /** The darkest and the lightest pixel across joint `j` over a surface's laterals. */
  const range = (j: number, from: number, to: number): [number, number] => {
    const values = strips.slice((j * laterals.length + from) * length, (j * laterals.length + to) * length).map(brightness);
    return [Math.min(...values), Math.max(...values)];
  };
  for (const [name, from, to] of [
    ['platform', 0, SEAM_PLATFORM_LATERALS.length],
    ['roof', SEAM_PLATFORM_LATERALS.length, laterals.length],
  ] as const) {
    const [seam, before, after] = [range(0, from, to), range(1, from, to), range(2, from, to)];
    const where = `${name}: across the edge ${seam}, the joints either side ${before} and ${after}`;
    expect(seam[0], where).toBeGreaterThan(Math.min(before[0], after[0]) - SEAM_TOLERANCE);
    expect(seam[1], where).toBeLessThan(Math.max(before[1], after[1]) + SEAM_TOLERANCE);
  }

  const shot = await page.screenshot({ path: testInfo.outputPath('seed-7-station.png') });
  await testInfo.attach('seed-7-station', { body: shot, contentType: 'image/png' });
  expect(errors).toEqual([]);
});

test('at a stop with the doors on the left, the name board across the passing loop is whole in the window and legible', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  let station = nextStop(SEED, 0);
  while (station.doors === 'right') station = nextStop(SEED, station.stop);
  await page.goto(`./?seed=${SEED}&freeze=${station.stop}`);
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 2, null, RENDER_WAIT);
  await page.waitForFunction(() => document.fonts.check('700 32px "Window Seat Station"', '駅'), null, RENDER_WAIT);
  await waitFrames(page, 4);
  await stopLoop(page);
  const height = await page.evaluate(() => window.__windowSeat!.height);
  const bottom = PLATFORM_HEIGHT_M + STATION_BOARD_BOTTOM_M;
  const lateral = LOOP_TRACK_SPACING_M + FACING.boardM;
  const board = station.stop + STATION_BOARD_OFFSET_M;
  const [topLeft, bottomRight] = (await screenPoints(page, [
    [board + STATION_BOARD_WIDTH_M / 2, bottom + STATION_BOARD_HEIGHT_M, lateral],
    [board - STATION_BOARD_WIDTH_M / 2, bottom, lateral],
  ])) as [Point, Point];
  expect(topLeft.hidden || bottomRight.hidden).toBe(false);
  // Between the grab pole and the mullion. Its kanji are 0.4 of its height: 27 px at 720p, where the reading below them still shows.
  expect(topLeft.x).toBeGreaterThan(0.37);
  expect(bottomRight.x).toBeLessThan(0.635);
  expect((bottomRight.y - topLeft.y) * height).toBeGreaterThan(66);
  const at = (u: number, v: number) => ({ x: topLeft.x + (bottomRight.x - topLeft.x) * u, y: topLeft.y + (bottomRight.y - topLeft.y) * v });
  const kanji: { x: number; y: number }[] = [];
  for (let i = 0; i < 40; i++) for (let j = 0; j < 12; j++) kanji.push(at(0.25 + (i / 39) * 0.5, 0.1 + (j / 11) * 0.34));
  const seen = await pixels(page, [...kanji, at(0.08, 0.3), at(0.92, 0.3), at(0.08, 0.6), at(0.92, 0.6)]);
  const panel = Math.min(...seen.slice(kanji.length).map(brightness));
  const name = seen.slice(0, kanji.length).map(brightness);
  // Dark strokes on a light panel, as on the other platform's board above.
  expect(panel).toBeGreaterThan(380);
  expect(name.filter((b) => b < panel * 0.5).length, 'ink').toBeGreaterThan(kanji.length * 0.08);
  expect(name.filter((b) => b > panel * 0.85).length, 'paper').toBeGreaterThan(kanji.length * 0.4);
  await testInfo.attach('seed-7-doors-left', { body: await page.screenshot(), contentType: 'image/png' });
  expect(errors).toEqual([]);
});

test('the tactile paving is yellow along the platform edge, and on the path to the exit through the window', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize(SMALL_VIEWPORT);
  const stop = nextStop(SEED, 0).stop;
  await page.goto(`./?seed=${SEED}&freeze=${stop}`);
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 2, null, RENDER_WAIT);
  await stopLoop(page);
  // From the seat the bench's back hides the platform's edge, at the stop and all the way in, but
  // the guide path across the platform shows its end by the railing.
  const paving = PLATFORM_EDGE_LATERAL_M + PLATFORM_COPING_M + PLATFORM_TACTILE_M / 2;
  const path = [5.2, 5.4, 5.6, 5.8].map((l) => [stop + STATION_EXIT_OFFSET_M, PLATFORM_HEIGHT_M, l] as const);
  const edge = Array.from({ length: 24 }, (_, i) => [stop - 1.6 + i * 0.13, PLATFORM_HEIGHT_M, paving] as const);
  const line = Array.from({ length: 12 }, (_, i) => [stop - 1.6 + i * 0.26, PLATFORM_HEIGHT_M, PLATFORM_EDGE_LATERAL_M + 0.2] as const);
  const pathPoints = await screenPoints(page, path);
  for (const p of pathPoints) expect(p.hidden).toBe(false);
  const edgePoints = await screenPoints(page, [...edge, ...line]);
  for (const p of edgePoints) expect([p.x > 0, p.x < 1, p.y > 0, p.y < 1], JSON.stringify(p)).toEqual([true, true, true, true]);
  const seen = await pixels(page, pathPoints);
  // With the carriage out of the way, the edge itself.
  await page.evaluate(() => window.__windowSeat!.setCarriageVisible(false));
  const bare = await pixels(page, edgePoints);
  for (const [i, p] of [...seen, ...bare.slice(0, edge.length)].entries()) {
    const where = `${i < seen.length ? 'path' : 'edge'} ${i}: ${p}`;
    expect(p[0], where).toBe(Math.max(p[0], p[1], p[2]));
    expect(warmHue(p), where).toBeGreaterThan(40);
    expect(warmHue(p), where).toBeLessThan(65);
    expect(chroma(p), where).toBeGreaterThan(60);
  }
  // The line along the edge is white beside it: lighter in blue, and barely coloured.
  const median = (list: Pixel[], of: (p: Pixel) => number): number => list.map(of).sort((a, b) => a - b)[Math.floor(list.length / 2)]!;
  const [yellow, white] = [bare.slice(0, edge.length), bare.slice(edge.length)];
  expect(median(white, (p) => p[2]), JSON.stringify(white)).toBeGreaterThan(median(yellow, (p) => p[2]) + 40);
  expect(median(white, chroma)).toBeLessThan(median(yellow, chroma) * 0.7);
  expect(errors).toEqual([]);
});

test('riding past several stations leaves renderer resources at a steady level', async ({ page }) => {
  const errors = collectErrors(page);
  // Counts only: draw small, so the many frames below stay cheap on SwiftShader.
  await page.setViewportSize(COUNTS_VIEWPORT);
  const stops: number[] = [];
  for (let after = 0; stops.length < 7; ) {
    after = nextStop(SEED, after).stop;
    stops.push(after);
  }
  await keepFirstFrameResources(page);
  await page.goto(`./?seed=${SEED}&freeze=0`);
  await ready(page);
  const memory = () => page.evaluate(() => window.__windowSeat!.memory);
  // A frame every 100 m (fastForward waits for the GPU to finish them before it returns).
  const forwardTo = (d: number) =>
    page.evaluate((to) => window.__windowSeat!.fastForward(to - window.__windowSeat!.distance, 100), d);

  const start = await firstFrameResources(page);
  // Through the first three stations, so the pools are warm: every slot has held a chunk.
  await forwardTo(stops[2]! + 300);
  const warmed = await memory();
  await forwardTo(stops[4]! + 300);
  const later = await memory();
  await forwardTo(stops[6]! + 300);
  const latest = await memory();
  const stats = await page.evaluate(() => window.__windowSeat!.world);
  expect(stats.builds.near).toBeGreaterThan(stops[6]! / 200);

  // Steady once warm, and every texture and program made by the first frame (#42).
  expect(later).toEqual(warmed);
  expect(latest).toEqual(warmed);
  expect(warmed.textures).toBe(start.textures);
  expect(warmed.programs).toBe(start.programs);
  expect(errors).toEqual([]);
});
