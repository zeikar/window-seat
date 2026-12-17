import { expect, test, type Page } from '@playwright/test';
import {
  CHUNK_LENGTH,
  PLATFORM_HEIGHT_M,
  STATION_BOARD_BOTTOM_M,
  STATION_BOARD_HEIGHT_M,
  STATION_BOARD_LATERAL_M,
  STATION_BOARD_OFFSET_M,
  STATION_BOARD_TEXTURES,
  STATION_BOARD_WIDTH_M,
  STATION_ROOF_THICKNESS_M,
} from '../src/config';
import { nextStop } from '../src/world/line';
import { roofTopAt } from '../src/world/stations';
import { RENDER_WAIT } from './timing';
import { SMALL_VIEWPORT } from './views';

// The stations (#27), frozen at seed 7's first stop: the window frames the platform under its
// roof, the name board in the middle (painted in the station-name face once it has loaded), the
// bench and the vending machine, with no seam where a chunk edge cuts the roof. And riding past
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
}

/** Where world points (distance along the line, height, lateral) fall on the canvas now. */
const screenPoints = (page: Page, points: readonly (readonly [number, number, number])[]): Promise<Point[]> =>
  page.evaluate((list) => list.map(([d, h, l]) => window.__windowSeat!.screenPoint(d, h, l)), points as [number, number, number][]);

/** Pixels at fractions of the canvas from the top left, all from one drawn frame. */
const pixels = (page: Page, points: readonly { x: number; y: number }[]): Promise<Pixel[]> =>
  page.evaluate((list) => window.__windowSeat!.readPixels(list), points.map((p) => [p.x, p.y] as [number, number]));

const brightness = (p: Pixel): number => p[0] + p[1] + p[2];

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

test('frozen at the first stop, the window shows the roof and a legible name board', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  const stop = nextStop(SEED, 0).stop;
  await page.goto(`./?seed=${SEED}&freeze=${stop}`);
  await ready(page);
  // The boards are painted again once the station-name face has loaded: wait for it, then for
  // a few more frames (the repaint happens in the next update, the upload in the next draw).
  await expect
    .poll(() => page.evaluate(() => document.fonts.check('700 32px "Window Seat Station"', '駅')), RENDER_WAIT)
    .toBe(true);
  const frames = await page.evaluate(() => window.__windowSeat!.frames);
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.frames), RENDER_WAIT).toBeGreaterThan(frames + 3);
  const height = await page.evaluate(() => window.__windowSeat!.height);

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
  const kanjiPixels = await pixels(page, kanji);
  const panel = await pixels(page, [at(0.08, 0.3), at(0.92, 0.3), at(0.08, 0.6), at(0.92, 0.6)]);
  const panelBrightness = Math.min(...panel.map(brightness));
  expect(panelBrightness, `panel ${JSON.stringify(panel)}`).toBeGreaterThan(450);
  const ink = kanjiPixels.filter((p) => brightness(p) < panelBrightness * 0.5).length;
  const paper = kanjiPixels.filter((p) => brightness(p) > panelBrightness * 0.85).length;
  // Strokes cover a good share of the name's band, and most of it is still the panel.
  expect(ink, `ink ${ink} of ${kanjiPixels.length}`).toBeGreaterThan(kanjiPixels.length * 0.08);
  expect(paper, `paper ${paper} of ${kanjiPixels.length}`).toBeGreaterThan(kanjiPixels.length * 0.4);
  // The stripe along the bottom: the line colour, green.
  for (const p of await pixels(page, [at(0.4, 0.86), at(0.6, 0.86)])) expect(p[1], `stripe ${p}`).toBeGreaterThan(p[0]);

  // The roof: its underside along the top of the window, between the rafters (seen at about
  // 7 m), in the shade: a dark, warm red-brown, far darker than the sky it hides.
  const underside = roofTopAt(ROOF_SAMPLE_LATERAL) - STATION_ROOF_THICKNESS_M - 0.03;
  const roofPoints = await screenPoints(
    page,
    ROOF_SAMPLE_X.map((x) => [stop + x, underside, ROOF_SAMPLE_LATERAL] as const),
  );
  for (const p of roofPoints) expect(p.hidden).toBe(false);
  for (const p of await pixels(page, roofPoints)) {
    expect(brightness(p), `roof ${p}`).toBeLessThan(450);
    expect(p[0], `roof ${p}`).toBeGreaterThan(p[1]);
  }

  // Seed 7's stop is within a metre of a chunk edge, which cuts the platform and the roof in the
  // window. Across the edge (and the two pieces' overlapping ends either side of it), the
  // platform's top and the roof's underside are each one flat colour, with no seam, end face or
  // outline between the two chunks' pieces: a seam darkens or lightens pixels by 15 or more.
  const edge = Math.ceil(stop / CHUNK_LENGTH) * CHUNK_LENGTH;
  expect(edge - stop).toBeLessThan(2);
  const width = await page.evaluate(() => window.__windowSeat!.width);
  const across = await screenPoints(page, [
    ...SEAM_PLATFORM_LATERALS.map((l) => [edge, PLATFORM_HEIGHT_M, l] as const),
    ...SEAM_ROOF_LATERALS.map((l) => [edge, roofTopAt(l) - STATION_ROOF_THICKNESS_M - 0.03, l] as const),
  ]);
  for (const seam of across) {
    expect(seam.hidden).toBe(false);
    const strip = await pixels(
      page,
      Array.from({ length: 2 * SEAM_HALF_WIDTH_PX + 1 }, (_, i) => ({
        x: seam.x + (i - SEAM_HALF_WIDTH_PX) / width,
        y: seam.y,
      })),
    );
    const values = strip.map(brightness);
    expect(Math.max(...values) - Math.min(...values), `across the edge: ${JSON.stringify(strip)}`).toBeLessThan(6);
  }

  const shot = await page.screenshot({ path: testInfo.outputPath('seed-7-station.png') });
  await testInfo.attach('seed-7-station', { body: shot, contentType: 'image/png' });
  expect(errors).toEqual([]);
});

test('riding past several stations leaves renderer resources at a steady level', async ({ page }) => {
  const errors = collectErrors(page);
  // Counts only: draw small, so the many frames below stay cheap on SwiftShader.
  await page.setViewportSize(SMALL_VIEWPORT);
  await page.goto(`./?seed=${SEED}&freeze=0`);
  await ready(page);
  const stops: number[] = [];
  for (let after = 0; stops.length < 7; ) {
    after = nextStop(SEED, after).stop;
    stops.push(after);
  }
  const memory = () => page.evaluate(() => window.__windowSeat!.memory);
  // A frame every 100 m (fastForward waits for the GPU to finish them before it returns).
  const forwardTo = (d: number) =>
    page.evaluate((to) => window.__windowSeat!.fastForward(to - window.__windowSeat!.distance, 100), d);

  const start = await memory();
  // Through the first three stations, so the pools are warm: every slot has held a chunk, and
  // the board texture and the vending face have been drawn (uploaded the first time).
  await forwardTo(stops[2]! + 300);
  const warmed = await memory();
  await forwardTo(stops[4]! + 300);
  const later = await memory();
  await forwardTo(stops[6]! + 300);
  const latest = await memory();
  const stats = await page.evaluate(() => window.__windowSeat!.world);
  expect(stats.builds.near).toBeGreaterThan(stops[6]! / 200);

  // Steady once warm. The station layer adds exactly its board textures and the vending
  // machine's face, and no shader program of its own.
  expect(later).toEqual(warmed);
  expect(latest).toEqual(warmed);
  expect(warmed.textures).toBe(start.textures + STATION_BOARD_TEXTURES + 1);
  expect(warmed.programs).toBe(start.programs);
  expect(errors).toEqual([]);
});
