import { expect, test, type Page } from '@playwright/test';
import { nextFeature } from '../src/world/line';
import { tunnelDarkness, tunnelLampPositions } from '../src/world/tunnel';
import { RENDER_WAIT } from './timing';
import { COUNTS_VIEWPORT, firstFrameResources, keepFirstFrameResources, postersPrinted, SMALL_VIEWPORT, waitFrames } from './views';

// Tunnels seen from the carriage: frozen deep in the test seed's first tunnel the window is dark,
// with a lamp in view and the interior's faint reflection on the glass; at the portal the view is
// part daylight, part wall; outside a tunnel the frame is exactly the one without the reflection;
// and riding through tunnels leaves the renderer's resources steady.

const SEED = 7;
const GRID = { cols: 80, rows: 45 };
// Small: these read averages over the grid's blocks, and draw many frames.
test.use({ viewport: SMALL_VIEWPORT });
/** Where the resource test counts the pools as warm (m along the test seed's line). */
const WARM_UNTIL = 8000;

/** The window's glass on the default 1280 × 720 view, as fractions from the top left (inside its frame). */
const WINDOW = { x0: 0.06, x1: 0.94, y0: 0.2, y1: 0.64 };
/** Round the middle of the window, clear of the grab poles and the mullion: where a lamp straight out shows. */
const MIDDLE = { x0: 0.4, x1: 0.6, y0: 0.35, y1: 0.64 };

type Region = typeof WINDOW;

const collectErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  return errors;
};

async function open(page: Page, query: string): Promise<void> {
  await page.goto(`./?seed=${SEED}&${query}`);
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(2);
  await postersPrinted(page);
  await waitFrames(page, 2);
}

/** Take the frozen ride on to `to` (m) in one stride. A frame of the loop puts the rest of the view there: the carriage's light, the sky. */
async function moveTo(page: Page, to: number): Promise<void> {
  await page.evaluate((d) => {
    const h = window.__windowSeat!;
    h.fastForward(d - h.distance, d - h.distance);
  }, to);
  await waitFrames(page, 1);
}

/** The frame as block averages (see DebugHandle.sampleGrid). */
const grid = (page: Page): Promise<number[]> =>
  page.evaluate(([c, r]) => window.__windowSeat!.sampleGrid(c, r), [GRID.cols, GRID.rows] as const);

/** The luminance of every block whose centre lies in a region. */
function blocks(g: number[], region: Region): number[] {
  const out: number[] = [];
  for (let r = 0; r < GRID.rows; r++) {
    for (let c = 0; c < GRID.cols; c++) {
      const x = (c + 0.5) / GRID.cols;
      const y = (r + 0.5) / GRID.rows;
      if (x < region.x0 || x > region.x1 || y < region.y0 || y > region.y1) continue;
      const i = (r * GRID.cols + c) * 3;
      out.push(0.2126 * (g[i] ?? 0) + 0.7152 * (g[i + 1] ?? 0) + 0.0722 * (g[i + 2] ?? 0));
    }
  }
  return out;
}

const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
const median = (v: number[]): number => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0;

/** Mean absolute channel difference between two grids, over the blocks in a region. */
function regionDiff(a: number[], b: number[], region: Region): number {
  let sum = 0;
  let n = 0;
  for (let r = 0; r < GRID.rows; r++) {
    for (let c = 0; c < GRID.cols; c++) {
      const x = (c + 0.5) / GRID.cols;
      const y = (r + 0.5) / GRID.rows;
      if (x < region.x0 || x > region.x1 || y < region.y0 || y > region.y1) continue;
      for (let k = 0; k < 3; k++) {
        const i = (r * GRID.cols + c) * 3 + k;
        sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
        n++;
      }
    }
  }
  return sum / n;
}

/** The test seed's first tunnel, from the line's schedule (world/line.ts). */
function firstTunnel(): { start: number; end: number } {
  const tunnel = nextFeature(SEED, 'tunnel', 0);
  expect(tunnel?.kind).toBe('tunnel');
  return { start: tunnel!.start, end: tunnel!.end };
}

test('deep in the first tunnel the window is dark, a lamp passes and the glass shows the interior', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const tunnel = firstTunnel();
  // The lamp nearest the tunnel's middle, straight out of the window.
  const lamps = tunnelLampPositions(tunnel);
  const middle = (tunnel.start + tunnel.end) / 2;
  const lamp = lamps.reduce((a, b) => (Math.abs(b - middle) < Math.abs(a - middle) ? b : a));
  expect(tunnelDarkness(SEED, lamp)).toBe(1);

  await open(page, `freeze=${lamp}`);
  const inside = await grid(page);
  const shot = await page.screenshot({ path: testInfo.outputPath('seed-7-tunnel-inside.png') });
  await testInfo.attach('seed-7-tunnel-inside', { body: shot, contentType: 'image/png' });

  // Dark: most of the window is the wall, far darker than daylight through it.
  const glass = blocks(inside, WINDOW);
  expect(median(glass), `window median ${median(glass)}`).toBeLessThan(90);
  // A lamp: in the middle of the window, blocks as bright as its fitting, over the dark wall.
  const centre = blocks(inside, MIDDLE);
  expect(Math.max(...centre), `brightest ${Math.max(...centre)}`).toBeGreaterThan(200);
  expect(Math.max(...centre)).toBeGreaterThan(median(glass) + 120);

  // The reflection: the same frame without it differs inside the window, and is darker.
  await open(page, `freeze=${lamp}&reflection=off`);
  const bare = await grid(page);
  const d = regionDiff(inside, bare, WINDOW);
  expect(d, `window difference ${d}`).toBeGreaterThan(3);
  expect(mean(blocks(inside, WINDOW))).toBeGreaterThan(mean(blocks(bare, WINDOW)));
  // Faint: it lifts the dark wall a little, never washes it out.
  expect(median(blocks(inside, WINDOW)) - median(blocks(bare, WINDOW))).toBeLessThan(40);
  // The interior outside the window is not touched.
  expect(regionDiff(inside, bare, { x0: 0, x1: 1, y0: 0.75, y1: 1 })).toBe(0);

  // The live candidate shows the same picture (the straps hold still while frozen).
  await open(page, `freeze=${lamp}&reflection=live`);
  expect(regionDiff(await grid(page), inside, WINDOW)).toBeLessThan(1);
  expect(errors).toEqual([]);
});

test('at a portal the darkening is partial: daylight behind, the wall ahead', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const tunnel = firstTunnel();
  const deep = tunnelLampPositions(tunnel)[2]!;

  // One page, taken on from place to place.
  await open(page, `freeze=${tunnel.start - 60}`);
  const before = await grid(page);
  await moveTo(page, tunnel.start);
  const portal = await grid(page);
  const shot = await page.screenshot({ path: testInfo.outputPath('seed-7-tunnel-portal.png') });
  await testInfo.attach('seed-7-tunnel-portal', { body: shot, contentType: 'image/png' });
  expect(tunnelDarkness(SEED, tunnel.start)).toBeCloseTo(0.5, 9);

  await moveTo(page, deep + 6);
  const inside = await grid(page);

  // The window's back half (behind the portal, to the right: the train travels towards frame
  // left) still sees daylight, its front half the wall.
  const back = mean(blocks(portal, { ...WINDOW, x0: 0.7 }));
  const front = mean(blocks(portal, { ...WINDOW, x1: 0.3 }));
  expect(back, `back ${back} front ${front}`).toBeGreaterThan(front + 30);
  // As a whole, darker than in daylight and lighter than deep inside.
  const day = mean(blocks(before, WINDOW));
  const dark = mean(blocks(inside, WINDOW));
  const partial = mean(blocks(portal, WINDOW));
  expect(partial, `day ${day} portal ${partial} inside ${dark}`).toBeLessThan(day - 5);
  expect(partial, `day ${day} portal ${partial} inside ${dark}`).toBeGreaterThan(dark + 5);
  expect(errors).toEqual([]);
});

test('outside a tunnel the frame is exactly the one without the reflection', async ({ page }) => {
  const tunnel = firstTunnel();
  const places = [tunnel.start - 40, tunnel.end + 40] as const;
  for (const at of places) expect(tunnelDarkness(SEED, at)).toBe(0);
  // Before the tunnel, and past it once the reflection has shown inside: two pages, the same way each.
  const ride = async (query: string): Promise<number[][]> => {
    await open(page, `freeze=${places[0]}${query}`);
    // The far trees' pictures, one a frame, would change an edge between two pages.
    await page.evaluate(() => window.__windowSeat!.paintTrees());
    const before = await grid(page);
    await moveTo(page, (tunnel.start + tunnel.end) / 2);
    await moveTo(page, places[1]);
    return [before, await grid(page)];
  };
  const withReflection = await ride('');
  const without = await ride('&reflection=off');
  for (const [i, at] of places.entries()) expect(regionDiff(withReflection[i]!, without[i]!, { x0: 0, x1: 1, y0: 0, y1: 1 }), `at ${at}`).toBe(0);
});

test('the low sun rims a grab pole’s edge at Medium, and in a tunnel the rim is gone', async ({ page }) => {
  const errors = collectErrors(page);
  await open(page, 'freeze=500&quality=medium');
  const lamps = tunnelLampPositions(firstTunnel());
  // Between two lamps, deep inside.
  const deep = (lamps[2]! + lamps[3]!) / 2;
  expect(tunnelDarkness(SEED, deep)).toBe(1);
  // The left pole over the fields, darker than it, just below the horizon: its columns, from its
  // middle to its edge on the sun's side, each averaged down a few rows.
  const read = await page.evaluate(async (metres) => {
    const h = window.__windowSeat!;
    const across = (): number[] =>
      Array.from({ length: 4 }, (_, i) => 232.5 + i).map((x) => {
        const rows = h.readPixels([166.5, 170.5, 174.5, 178.5, 182.5].map((y) => [x / 640, y / 360] as [number, number]));
        return rows.reduce((sum, [r, g, b]) => sum + 0.3 * r + 0.59 * g + 0.11 * b, 0) / rows.length;
      });
    const day = across();
    h.fastForward(metres, metres);
    return JSON.stringify({ day, dark: across(), distance: h.distance });
  }, deep - 500);
  const { day, dark, distance } = JSON.parse(read) as { day: number[]; dark: number[]; distance: number };
  expect(distance).toBeCloseTo(deep, 3);
  const rim = (columns: number[]): number => Math.max(...columns.slice(2)) - columns[0]!;
  expect(rim(day), read).toBeGreaterThan(25);
  expect(rim(dark), read).toBeLessThan(8);
  expect(errors).toEqual([]);
});

test('riding through tunnels leaves renderer resources steady', async ({ page }) => {
  const errors = collectErrors(page);
  // Counts only: draw small, so the many frames below stay cheap on SwiftShader.
  await page.setViewportSize(COUNTS_VIEWPORT);
  await keepFirstFrameResources(page);
  await open(page, 'freeze=0');
  const memory = () => page.evaluate(() => window.__windowSeat!.memory);
  const forward = (to: number): Promise<void> => page.evaluate((m) => window.__windowSeat!.fastForward(m - window.__windowSeat!.distance, 100), to);
  const start = await firstFrameResources(page);

  // Stop at the first tunnel's portals, then through it: its shared parts were uploaded at the
  // start (render/tunnelLayers.ts, Primer), and the reflection's target and every program exist
  // from the start, so it adds no texture and no program.
  const first = firstTunnel();
  await forward(first.start);
  await forward(first.end);
  const throughFirst = await memory();
  expect(throughFirst.textures).toBe(start.textures);
  expect(throughFirst.programs).toBe(start.programs);
  // On long enough to cycle every slot of every band, past the stations and villages whose
  // parts upload when first in view.
  await forward(WARM_UNTIL);
  const warmed = await memory();
  // Then on through the next tunnel and past it, drawing every step: nothing more.
  const next = nextFeature(SEED, 'tunnel', WARM_UNTIL);
  expect(next?.kind).toBe('tunnel');
  await forward(next!.end + 400);
  const later = await memory();
  expect(later).toEqual(warmed);
  // And past the first station: every program and texture was made by the first frame (#42).
  expect(warmed.programs).toBe(start.programs);
  expect(warmed.textures).toBe(start.textures);

  // Switched to Medium inside the next tunnel, whose wall hides the middle band, every program and
  // texture is made at the switch, the hill's and the leaves' shadow programs too: neither the next
  // frame nor the first one out of the tunnel, with both in view, makes any.
  const third = nextFeature(SEED, 'tunnel', next!.end + 400)!;
  const seen = await page.evaluate(({ inside, outside }) => {
    const h = window.__windowSeat!;
    const jump = (to: number) => h.fastForward(to - h.distance, to - h.distance);
    const made = () => ({ programs: h.memory.programs, textures: h.memory.textures });
    jump(inside);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ' }));
    const atSwitch = made();
    h.readPixel(0.5, 0.5);
    const next = made();
    jump(outside);
    return { preset: h.quality.preset, atSwitch, next, out: made() };
  }, { inside: (third.start + third.end) / 2, outside: third.end + 40 });
  expect(seen.preset).toBe('medium');
  expect(seen.next).toEqual(seen.atSwitch);
  expect(seen.out).toEqual(seen.atSwitch);
  expect(errors).toEqual([]);
});
