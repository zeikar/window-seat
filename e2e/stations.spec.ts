import { expect, test, type Page } from '@playwright/test';
import {
  CAMERA_ACROSS_AISLE,
  CAMERA_FOV_DEG,
  CAMERA_HEIGHT,
  PLATFORM_HEIGHT_M,
  STATION_BOARD_BOTTOM_M,
  STATION_BOARD_HEIGHT_M,
  STATION_BOARD_LATERAL_M,
  STATION_BOARD_OFFSET_M,
  STATION_BOARD_TEXTURES,
  STATION_BOARD_WIDTH_M,
  STATION_ROOF_THICKNESS_M,
} from '../src/config';
import { roofTopAt } from '../src/world/stations';
import { RENDER_WAIT } from './timing';

// The stations (#27), frozen at seed 7's first stop: the window frames the platform under its
// roof, the name board in the middle (painted in the station-name face once it has loaded), the
// bench and the vending machine. And riding past several stations keeps the renderer's
// resources steady: boards and props are refilled in their slots' pools.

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

/** The first stop of the page's seed (m). */
async function firstStop(page: Page): Promise<number> {
  const station = await page.evaluate(() => window.__windowSeat!.nextFeature('station', 0));
  expect(station?.kind).toBe('station');
  return station!.kind === 'station' ? station!.stop : Number.NaN;
}

/**
 * Where a point of the world (along the line from the camera, lateral, height above the ground
 * datum) falls on the canvas at rest, as fractions from the top left: the camera's projection,
 * its horizon taken from the page (the lens shift).
 */
function project(view: { width: number; height: number; horizonY: number }, x: number, lateral: number, height: number) {
  const depth = lateral + CAMERA_ACROSS_AISLE;
  const focal = view.height / 2 / Math.tan(((CAMERA_FOV_DEG / 2) * Math.PI) / 180);
  return {
    x: 0.5 + ((x / depth) * focal) / view.width,
    y: view.horizonY - (((height - CAMERA_HEIGHT) / depth) * focal) / view.height,
  };
}

const brightness = (p: Pixel): number => p[0] + p[1] + p[2];

/**
 * Where to look for the roof's underside: along the line from the stop (between the rafters,
 * clear of the grab poles and the mullion) and its lateral distance (m).
 */
const ROOF_SAMPLE_X = [-3.8, -0.6, 2.7];
const ROOF_SAMPLE_LATERAL = 5.8;

test('frozen at the first stop, the window shows the roof and a legible name board', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await page.goto('./?seed=7&freeze=0');
  await ready(page);
  const stop = await firstStop(page);

  await page.goto(`./?seed=7&freeze=${stop}`);
  await ready(page);
  // The boards are painted again once the station-name face has loaded: wait for it, then for
  // a few more frames (the repaint happens in the next update, the upload in the next draw).
  await expect
    .poll(() => page.evaluate(() => document.fonts.check('700 32px "Window Seat Station"', '駅')), RENDER_WAIT)
    .toBe(true);
  const frames = await page.evaluate(() => window.__windowSeat!.frames);
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.frames), RENDER_WAIT).toBeGreaterThan(frames + 3);
  const view = await page.evaluate(() => {
    const h = window.__windowSeat!;
    return { width: h.width, height: h.height, horizonY: h.horizonY };
  });

  // The main board, in the middle of the window: its panel's corners on the canvas.
  const bottom = PLATFORM_HEIGHT_M + STATION_BOARD_BOTTOM_M;
  const topLeft = project(view, STATION_BOARD_OFFSET_M - STATION_BOARD_WIDTH_M / 2, STATION_BOARD_LATERAL_M, bottom + STATION_BOARD_HEIGHT_M);
  const bottomRight = project(view, STATION_BOARD_OFFSET_M + STATION_BOARD_WIDTH_M / 2, STATION_BOARD_LATERAL_M, bottom);
  const at = (u: number, v: number): [number, number] => [
    topLeft.x + (bottomRight.x - topLeft.x) * u,
    topLeft.y + (bottomRight.y - topLeft.y) * v,
  ];
  // Inside the window, clear of the grab pole and the mullion, and big enough to read at 720p.
  expect(topLeft.x).toBeGreaterThan(0.37);
  expect(bottomRight.x).toBeLessThan(0.635);
  expect((bottomRight.y - topLeft.y) * view.height).toBeGreaterThan(90);

  // The name's band: light panel round dark ink strokes (the kanji, about 40 px tall).
  const kanji: [number, number][] = [];
  for (let i = 0; i < 40; i++) for (let j = 0; j < 12; j++) kanji.push(at(0.25 + (i / 39) * 0.5, 0.1 + (j / 11) * 0.34));
  const kanjiPixels = await page.evaluate((p) => window.__windowSeat!.readPixels(p), kanji);
  const panel = await page.evaluate((p) => window.__windowSeat!.readPixels(p), [at(0.08, 0.3), at(0.92, 0.3), at(0.08, 0.6), at(0.92, 0.6)]);
  const panelBrightness = Math.min(...panel.map(brightness));
  expect(panelBrightness, `panel ${JSON.stringify(panel)}`).toBeGreaterThan(450);
  const ink = kanjiPixels.filter((p) => brightness(p) < panelBrightness * 0.5).length;
  const paper = kanjiPixels.filter((p) => brightness(p) > panelBrightness * 0.85).length;
  // Strokes cover a good share of the name's band, and most of it is still the panel.
  expect(ink, `ink ${ink} of ${kanjiPixels.length}`).toBeGreaterThan(kanjiPixels.length * 0.08);
  expect(paper, `paper ${paper} of ${kanjiPixels.length}`).toBeGreaterThan(kanjiPixels.length * 0.4);
  // The stripe along the bottom: the line colour, green.
  const stripe = await page.evaluate((p) => window.__windowSeat!.readPixels(p), [at(0.4, 0.86), at(0.6, 0.86)]);
  for (const p of stripe) expect(p[1], `stripe ${p}`).toBeGreaterThan(p[0]);

  // The roof: its underside along the top of the window, between the rafters (seen at about
  // 7 m), in the shade: a dark, warm red-brown, far darker than the sky it hides.
  const underside = roofTopAt(ROOF_SAMPLE_LATERAL) - STATION_ROOF_THICKNESS_M - 0.03;
  const roofPoints = ROOF_SAMPLE_X.map((x) => {
    const p = project(view, x, ROOF_SAMPLE_LATERAL, underside);
    return [p.x, p.y] as [number, number];
  });
  const roof = await page.evaluate((p) => window.__windowSeat!.readPixels(p), roofPoints);
  for (const p of roof) {
    expect(brightness(p), `roof ${p}`).toBeLessThan(450);
    expect(p[0], `roof ${p}`).toBeGreaterThan(p[1]);
  }

  const shot = await page.screenshot({ path: testInfo.outputPath('seed-7-station.png') });
  await testInfo.attach('seed-7-station', { body: shot, contentType: 'image/png' });
  expect(errors).toEqual([]);
});

test('riding past several stations leaves renderer resources at a steady level', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await page.goto('./?seed=7&freeze=0');
  await ready(page);
  const stops = await page.evaluate(() => {
    const h = window.__windowSeat!;
    const out: number[] = [];
    let from = 0;
    for (let i = 0; i < 7; i++) {
      const f = h.nextFeature('station', from);
      if (!f || f.kind !== 'station') break;
      out.push(f.stop);
      from = f.end;
    }
    return out;
  });
  expect(stops.length).toBe(7);
  const memory = () => page.evaluate(() => window.__windowSeat!.memory);
  // Each fast-forward draws a frame every 100 m; reading a pixel back afterwards waits for the
  // GPU to finish them, so no backlog of software-rendered frames outlives the test.
  const forwardTo = (d: number) =>
    page.evaluate((to) => {
      const h = window.__windowSeat!;
      h.fastForward(to - h.distance, 100);
      h.readPixel(0.5, 0.5);
    }, d);

  const start = await memory();
  // Through the first three stations, so the pools are warm: every slot has held a chunk, and
  // each pooled board texture has shown a station (it is uploaded the first time it is drawn).
  await forwardTo(stops[2]! + 300);
  const warmed = await memory();
  await forwardTo(stops[4]! + 300);
  const later = await memory();
  await forwardTo(stops[6]! + 300);
  const latest = await memory();
  const stats = await page.evaluate(() => window.__windowSeat!.world);
  expect(stats.builds.near).toBeGreaterThan(stops[6]! / 200);

  // Steady once warm, and the station layer's textures are bounded by its pool: the board
  // textures and the vending machine's face.
  expect(later).toEqual(warmed);
  expect(latest).toEqual(warmed);
  expect(warmed.textures).toBeLessThanOrEqual(start.textures + STATION_BOARD_TEXTURES + 1);
  expect(warmed.programs).toBeLessThanOrEqual(start.programs + 1);
  expect(errors).toEqual([]);
});
