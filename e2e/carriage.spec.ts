import { expect, test, type Page } from '@playwright/test';
import {
  PLATFORM_HEIGHT_M,
  STATION_BOARD_BOTTOM_M,
  STATION_BOARD_HEIGHT_M,
  STATION_BOARD_LATERAL_M,
  STATION_BOARD_OFFSET_M,
  OPENING_DWELL_S,
} from '../src/config';
import { openingStation } from '../src/world/line';
import { departStation } from './ride';
import { RENDER_WAIT } from './timing';

const SEED = 7;

type Pixel = [number, number, number, number];

const luma = ([r, g, b]: Pixel): number => 0.3 * r + 0.59 * g + 0.11 * b;
const chroma = ([r, g, b]: Pixel): number => Math.max(r, g, b) - Math.min(r, g, b);

/** Pixels at fractions of the canvas from the top left, all from one drawn frame. */
const samples = (page: Page, points: readonly (readonly [number, number])[]): Promise<Pixel[]> =>
  page.evaluate((p) => window.__windowSeat!.readPixels(p), points as [number, number][]);

// Where the parts of the commuter-car interior fall in the default 1280 × 720 (16:9) view. The
// unit tests (src/render/Carriage.test.ts) pin the same layout by raycasting.
const AT = {
  /** The off-white wall either side of the window. */
  wall: [
    [0.01, 0.4],
    [0.99, 0.4],
  ],
  /** The ad posters along the top, cut off by the top of the view (poster centres). */
  posters: [
    [0.221, 0.01],
    [0.5, 0.01],
    [0.639, 0.01],
    [0.779, 0.01],
  ],
  /** The bench, off its seams: the backrest, the cushion in the shade by the window's end, and in the sun. */
  backrest: [0.57, 0.72],
  cushion: [0.97, 0.88],
  sunlit: [0.57, 0.87],
  kickPlate: [0.5, 0.99],
  /** The left grab pole, beside the horizon. */
  pole: [0.364, 0.5],
} as const;

test('the ride starts on load with no interaction, and distance increases', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  // It stands for only a few seconds, so the page itself looks once it has drawn a few frames: a
  // slow machine could take longer than that to answer.
  const station = openingStation(SEED);
  await page.addInitScript((boardAt) => {
    const look = (): void => {
      const h = window.__windowSeat;
      if (!h || h.frames <= 5) return void requestAnimationFrame(look);
      (window as { __first?: unknown }).__first = {
        distance: h.distance, speed: h.speed, targetSpeed: h.targetSpeed, paused: h.paused, sway: h.sway, state: h.rideState, dwell: h.dwellRemaining,
        board: h.screenPoint(...boardAt),
      };
    };
    requestAnimationFrame(look);
  }, [station.stop + STATION_BOARD_OFFSET_M, PLATFORM_HEIGHT_M + STATION_BOARD_BOTTOM_M + STATION_BOARD_HEIGHT_M / 2, STATION_BOARD_LATERAL_M - 0.01] as [number, number, number]);
  await page.goto(`./?seed=${SEED}`);
  await expect.poll(() => page.evaluate(() => '__first' in window), RENDER_WAIT).toBe(true);

  const first = await page.evaluate(() => {
    type Handle = NonNullable<typeof window.__windowSeat>;
    return (window as unknown as {
      __first: Pick<Handle, 'distance' | 'speed' | 'targetSpeed' | 'paused' | 'sway'> & { state: string; dwell: number; board: ReturnType<Handle['screenPoint']> };
    }).__first;
  });
  // It starts standing at the line's opening station (PLAN §4): the window at the platform's
  // middle, at rest, with the station's name board in view.
  expect(first.paused).toBe(false);
  expect(first.distance).toBe(station.stop);
  expect(first.state).toBe('STOPPED');
  expect(first.speed).toBe(0);
  // The target is in m/s: the default cruise, about 60 km/h.
  expect(first.targetSpeed).toBeCloseTo(60 / 3.6, 6);
  expect(first.sway).toBe(1);
  const { board } = first;
  expect(board.hidden, JSON.stringify(board)).toBe(false);
  expect(board.x).toBeGreaterThan(0.3);
  expect(board.x).toBeLessThan(0.7);

  // No click, no key: after the dwell it departs on its own, and the distance keeps growing.
  // It leaves when its few seconds are over and no sooner; src/sim/Ride.test.ts holds the moment.
  expect(first.dwell).toBeGreaterThan(OPENING_DWELL_S - 1);
  expect(first.dwell).toBeLessThan(OPENING_DWELL_S);
  // (What is left of it but its last second is stepped by the real simulation: a slow runner takes
  // longer over it than the wait below.)
  await page.evaluate(() => {
    const h = window.__windowSeat!;
    if (h.dwellRemaining > 1) h.simulate(h.dwellRemaining - 1, 0.1);
  });
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.rideState), RENDER_WAIT).toBe('DEPARTING');
  // It pulls away so gently that its first metre takes some twenty frames, which can be too many for a
  // slow runner: two seconds of that are stepped too, and then the page's own frames carry it on by a metre.
  const underWay = await page.evaluate(() => {
    const h = window.__windowSeat!;
    h.simulate(2, 0.1);
    return h.distance;
  });
  expect(underWay).toBeGreaterThan(first.distance);
  await expect
    .poll(() => page.evaluate(() => window.__windowSeat!.distance), RENDER_WAIT)
    .toBeGreaterThan(underWay + 1);
  // ... and the carriage sways with it, and the straps swing.
  await expect
    .poll(
      () => page.evaluate(() => Math.abs(window.__windowSeat!.roll) + Math.abs(window.__windowSeat!.heave)),
      RENDER_WAIT,
    )
    .toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.strapSwing), RENDER_WAIT).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('a commuter-car interior frames a big window onto the moving view', async ({ page }, testInfo) => {
  // Many reads of the picture, each behind a frame: two minutes and more on CI's slowest runners.
  test.setTimeout(240_000);
  const problems: string[] = [];
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    const text = msg.text();
    if (/GL Driver Message \(OpenGL, Performance/.test(text)) return;
    if (msg.type() === 'error' || /webgl|shader|three\./i.test(text)) problems.push(`${msg.type()}: ${text}`);
  });

  await page.goto('./?time=golden');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(10);
  expect(await page.evaluate(() => [window.__windowSeat!.width, window.__windowSeat!.height])).toEqual([1280, 720]);

  const horizonY = await page.evaluate(() => window.__windowSeat!.horizonY);
  // The camera looks level, with the horizon a little above the middle, inside the window.
  expect(horizonY).toBeGreaterThan(0.38);
  expect(horizonY).toBeLessThan(0.44);

  // The streamed world's ridges stand on the horizon; look at the sky alone for its colour.
  await page.evaluate(() => window.__windowSeat!.setWorldVisible(false));
  const [sky, ...interior] = await samples(page, [
    [0.5, horizonY - 0.02],
    ...AT.wall,
    ...AT.posters,
    AT.backrest,
    AT.cushion,
    AT.sunlit,
    AT.kickPlate,
    AT.pole,
  ]);
  const [wallL, wallR, p1, p2, p3, p4, backrest, cushion, sunlit, kick, pole] = interior as Pixel[];

  // Through the window, just above the horizon: the warm sky.
  expect(sky![0], `sky ${sky}`).toBeGreaterThan(sky![2]!);
  expect(luma(sky!)).toBeGreaterThan(150);

  // The wall: off-white or cream, light and nearly neutral, never pink, and calmer than the window.
  for (const [name, p] of [
    ['left wall', wallL],
    ['right wall', wallR],
  ] as const) {
    expect(luma(p!), `${name} ${p}`).toBeGreaterThan(145);
    expect(luma(p!), `${name} ${p}`).toBeLessThan(180);
    // The car is darker than the evening outside (#128).
    expect(luma(p!), `${name} ${p} vs sky ${sky}`).toBeLessThan(luma(sky!) - 10);
    expect(p![0] - p![2], `${name} ${p}`).toBeGreaterThanOrEqual(0);
    expect(p![0] - p![2], `${name} ${p}`).toBeLessThan(40);
    expect(Math.abs(p![0] - p![1]), `${name} ${p}`).toBeLessThan(15);
  }

  // The ads along the top: colourful, and not all the same.
  const posters = [p1, p2, p3, p4] as Pixel[];
  expect(posters.filter((p) => chroma(p) > 60).length, JSON.stringify(posters)).toBeGreaterThanOrEqual(2);
  expect(new Set(posters.map((p) => p.slice(0, 3).join())).size).toBeGreaterThanOrEqual(3);

  // The bench: deep blue moquette, darker than the sky; the cushion catches more light than the
  // backrest.
  for (const [name, p] of [
    ['backrest', backrest],
    ['cushion', cushion],
  ] as const) {
    expect(p![2], `${name} ${p}`).toBeGreaterThan(p![0]! + 40);
    expect(p![2], `${name} ${p}`).toBeGreaterThan(p![1]!);
    expect(luma(p!), `${name} ${p} vs sky ${sky}`).toBeLessThan(luma(sky!) * 0.6);
  }
  expect(luma(cushion!)).toBeGreaterThan(luma(backrest!));
  // The low sun falls across the seats: warmer and lighter there, and still well under the sky. Gold
  // light on blue cloth (#135; until then the cloth stayed blue in it, over its red by 10): a dusky
  // rose, not orange.
  expect(sunlit![0] - sunlit![2], `sunlit ${sunlit} shade ${cushion}`).toBeGreaterThan(cushion![0] - cushion![2] + 10);
  expect(sunlit![0] - sunlit![2], `sunlit ${sunlit}`).toBeLessThan(75);
  expect(luma(sunlit!), `sunlit ${sunlit} shade ${cushion}`).toBeGreaterThan(luma(cushion!) + 15);
  expect(luma(sunlit!), `sunlit ${sunlit} sky ${sky}`).toBeLessThan(luma(sky!) * 0.8);

  // Stainless, nearly grey: a grab pole, light, and the kick plate, in the shade under the bench.
  for (const [name, p, least] of [
    ['kick plate', kick, 80],
    ['pole', pole, 120],
  ] as const) {
    expect(chroma(p!), `${name} ${p}`).toBeLessThan(30);
    expect(luma(p!), `${name} ${p}`).toBeGreaterThan(least);
  }

  await page.evaluate(() => window.__windowSeat!.setWorldVisible(true));
  // The ride starts standing at a station: ride on through the stop first.
  await departStation(page);

  // Riding on, the interior holds still on screen (it rides with the camera) while the view
  // through the window moves against it: the body's roll and the rail-joint knock move the
  // horizon.
  const still: [number, number][] = [...AT.wall, ...AT.posters, AT.backrest, AT.cushion, AT.kickPlate, AT.pole].map(
    ([x, y]) => [x, y],
  );
  const before = await samples(page, still);
  const start = await page.evaluate(() => window.__windowSeat!.distance);
  const horizons: number[] = [];
  await expect
    .poll(async () => {
      const h = await page.evaluate(() => ({ y: window.__windowSeat!.horizonY, d: window.__windowSeat!.distance }));
      horizons.push(h.y);
      return h.d - start;
    }, RENDER_WAIT)
    .toBeGreaterThan(20);
  const after = await samples(page, still);
  after.forEach((p, i) => {
    const q = before[i]!;
    for (let c = 0; c < 3; c++) expect(Math.abs(p[c]! - q[c]!), `interior at ${still[i]}: ${q} → ${p}`).toBeLessThanOrEqual(3);
  });
  const moved = (Math.max(...horizons) - Math.min(...horizons)) * 720;
  expect(moved, `horizon range ${moved} px`).toBeGreaterThanOrEqual(1);

  const screenshot = await page.screenshot({ path: testInfo.outputPath('carriage.png') });
  await testInfo.attach('carriage', { body: screenshot, contentType: 'image/png' });
  expect(problems).toEqual([]);
});
