import { expect, test, type Page } from '@playwright/test';
import { CAMERA_ACROSS_AISLE, WIRE_ATTACH_HEIGHTS } from '../src/config';
import { TREE_KINDS } from '../src/world/forests';
import { departStation } from './ride';
import { RENDER_WAIT } from './timing';
import { COUNTS_VIEWPORT, firstFrameResources, keepFirstFrameResources, postersPrinted, resizeTo, SMALL_VIEWPORT, stopLoop, waitFrames } from './views';

// The streamed world seen from the carriage: the seed in the URL, deterministic frozen frames,
// the scenery moving through the window, no leak from chunk churn, and the golden-hour look.

type Pixel = [number, number, number, number];

const GRID = { cols: 80, rows: 45 };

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

/**
 * Open a frozen view to be looked at at 1280 × 720, with the loop stopped: the page settles small, and each read below
 * draws its own frame at that size.
 */
async function openAt720(page: Page, query: string): Promise<void> {
  await page.setViewportSize(COUNTS_VIEWPORT);
  await page.goto(`./${query}`);
  await ready(page);
  await stopLoop(page);
  await resizeTo(page, { width: 1280, height: 720 });
}

/** Pixels at fractions of the canvas from the top left, all from one drawn frame. */
const samples = (page: Page, points: readonly (readonly [number, number])[]): Promise<Pixel[]> =>
  page.evaluate((p) => window.__windowSeat!.readPixels(p), points as [number, number][]);

/** Sum of absolute channel differences. */
const distance = (a: Pixel, b: Pixel): number => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

/** Interior points of the default 1280 × 720 view (see carriage.spec.ts): wall, ads, bench, kick plate. */
const INTERIOR: [number, number][] = [
  [0.01, 0.4],
  [0.99, 0.4],
  [0.221, 0.01],
  [0.5, 0.01],
  [0.779, 0.01],
  [0.5, 0.75],
  [0.5, 0.88],
  [0.5, 0.99],
];

/** The frame as block averages (see DebugHandle.sampleGrid). */
const grid = (page: Page): Promise<number[]> =>
  page.evaluate(([c, r]) => window.__windowSeat!.sampleGrid(c, r), [GRID.cols, GRID.rows] as const);

/** Mean and largest absolute channel difference between two grids. */
function diff(a: number[], b: number[]): { mean: number; max: number } {
  expect(a.length).toBe(b.length);
  let sum = 0;
  let max = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs((a[i] ?? 0) - (b[i] ?? 0));
    sum += d;
    max = Math.max(max, d);
  }
  return { mean: sum / a.length, max };
}

/** Same seed and freeze: equal within this (8-bit channel levels, block averaged). */
const SAME_MAX = 2;
/** A different seed: the mean channel difference exceeds this. */
const DIFFERENT_MEAN = 4;

test('loading without a seed writes ?seed= into the URL, and reloading it renders the same line', async ({ page }) => {
  // Two loads, compared as block averages: drawn small, like the next test's.
  await page.setViewportSize(SMALL_VIEWPORT);
  const errors = collectErrors(page);
  await page.goto('./?freeze=800');
  await ready(page);
  const url = new URL(page.url());
  const seed = url.searchParams.get('seed');
  expect(seed).toMatch(/^\d+$/);
  expect(url.searchParams.get('freeze')).toBe('800');
  expect(await page.evaluate(() => window.__windowSeat?.seed)).toBe(Number(seed));
  const first = await grid(page);

  await page.reload();
  await ready(page);
  expect(page.url()).toBe(url.href);
  expect(await page.evaluate(() => window.__windowSeat?.seed)).toBe(Number(seed));
  expect(diff(await grid(page), first).max).toBeLessThanOrEqual(SAME_MAX);
  expect(errors).toEqual([]);
});

test('the same seed and freeze distance render the same frame; another seed differs', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  // Three loads, compared as block averages: draw small, so they stay cheap on SwiftShader (#78).
  await page.setViewportSize(SMALL_VIEWPORT);
  const shoot = async (query: string, name: string): Promise<number[]> => {
    await page.goto(`./${query}`);
    await ready(page);
    const pixels = await grid(page);
    const shot = await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
    await testInfo.attach(name, { body: shot, contentType: 'image/png' });
    return pixels;
  };
  // In the opening paddies, which every seed has (world/biomes.ts), laid out field by field
  // from the seed. How far two seeds' frames lie apart there varies with the pair (2.6 to 6.3
  // from 4242's, over ten of them): seed 2's is well clear of DIFFERENT_MEAN.
  const a = await shoot('?seed=4242&freeze=300', 'seed-4242-a');
  const b = await shoot('?seed=4242&freeze=300', 'seed-4242-b');
  const c = await shoot('?seed=2&freeze=300', 'seed-2');

  const same = diff(a, b);
  const different = diff(a, c);
  expect(same.max, JSON.stringify(same)).toBeLessThanOrEqual(SAME_MAX);
  expect(different.mean, JSON.stringify(different)).toBeGreaterThan(DIFFERENT_MEAN);
  expect(errors).toEqual([]);
});

test('frozen, the ride, the carriage and the sky hold still and every frame is the same', async ({ page }) => {
  await page.setViewportSize(SMALL_VIEWPORT);
  await page.goto('./?seed=9&freeze=1234.5');
  await ready(page);
  const pose = () =>
    page.evaluate(() => {
      const h = window.__windowSeat!;
      return { distance: h.distance, speed: h.speed, roll: h.roll, heave: h.heave, nod: h.nod, straps: h.strapSwing };
    });
  const first = await grid(page);
  const before = await pose();
  const frames = await page.evaluate(() => window.__windowSeat!.frames);
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.frames), RENDER_WAIT).toBeGreaterThan(frames + 5);
  // Time is frozen at its source, so nothing driven by dt moved: not the ride, the sway, the
  // straps or the clouds.
  expect(before.distance).toBe(1234.5);
  expect(await pose()).toEqual(before);
  expect(diff(await grid(page), first).max).toBe(0);
});

test('the scenery moves through the window while the interior holds still', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await page.setViewportSize(SMALL_VIEWPORT);
  // Seed 7 has a pole standing in the left of the window here.
  await page.goto('./?seed=7&freeze=1000');
  await ready(page);
  // A pole's shaft 2 m up, seen against the fields; the nearest one inside the window.
  const pole = async () => {
    const poles = await page.evaluate(() => window.__windowSeat!.nearPoles(2));
    const inWindow = poles.find((p) => p.x > 0.15 && p.x < 0.55);
    expect(inWindow, JSON.stringify(poles.slice(0, 4))).toBeDefined();
    return inWindow!;
  };
  const p0 = await pole();
  const [at0, beside0, ...interior0] = await samples(page, [[p0.x, p0.y], [p0.x + 0.03, p0.y], ...INTERIOR]);
  // The pole stands out from the fields beside it.
  expect(distance(at0!, beside0!), `pole ${at0} beside ${beside0}`).toBeGreaterThan(60);

  // One metre further along the line (as a frame or so at speed), swaying and streaming as a
  // ride does, then drawn.
  await page.evaluate(() => window.__windowSeat!.fastForward(1, 0.5));
  expect(await page.evaluate(() => window.__windowSeat!.distance)).toBe(1001);
  const p1 = await pole();
  // The world moves against the direction of travel (frame left): the pole, about 13 m from the
  // eye, slides right across the window by about 58 px at 720p.
  const moved = (p1.x - p0.x) * 1280;
  expect(moved, `pole moved ${moved} px`).toBeGreaterThan(30);
  expect(moved).toBeLessThan(120);
  const [at1, old1, ...interior1] = await samples(page, [[p1.x, p1.y], [p0.x, p0.y], ...INTERIOR]);
  // The pole is drawn where it went, and where it stood the fields show through again.
  expect(distance(at1!, at0!), `pole ${at0} → ${at1}`).toBeLessThan(30);
  expect(distance(old1!, at0!), `where the pole stood: ${at0} → ${old1}`).toBeGreaterThan(60);
  // The interior rides with the camera: not a level changes on screen.
  interior1.forEach((p, i) => {
    expect(distance(p, interior0[i]!), `interior at ${INTERIOR[i]}: ${interior0[i]} → ${p}`).toBeLessThanOrEqual(6);
  });

  const shot = await page.screenshot({ path: testInfo.outputPath('scenery-moved.png') });
  await testInfo.attach('scenery-moved', { body: shot, contentType: 'image/png' });
  expect(errors).toEqual([]);
});

test('the ride moves the world on its own when not frozen', async ({ page }) => {
  await page.setViewportSize(SMALL_VIEWPORT);
  await page.goto('./?seed=9');
  await ready(page);
  // It starts standing at a station: ride on through the stop first.
  await departStation(page);
  const start = await page.evaluate(() => window.__windowSeat!.distance);
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.distance), RENDER_WAIT).toBeGreaterThan(start + 5);
});

test('fastForward rejects a step that would never advance', async ({ page }) => {
  // Nothing is looked at.
  await page.setViewportSize(COUNTS_VIEWPORT);
  await page.goto('./?seed=9&freeze=0');
  await ready(page);
  for (const step of [0, -1, Number.NaN]) {
    const error = await page.evaluate((s) => {
      try {
        window.__windowSeat!.fastForward(10, s);
        return null;
      } catch (e) {
        return e instanceof RangeError ? 'RangeError' : String(e);
      }
    }, step);
    expect(error, `step ${step}`).toBe('RangeError');
  }
  expect(await page.evaluate(() => window.__windowSeat!.distance)).toBe(0);
});

/** Every kind of line feature, and the scenery stretches between them (world/line.ts, world/biomes.ts). */
const FEATURE_KINDS = ['station', 'crossing', 'tunnel', 'bridge'] as const;
const STRETCHES = ['village', 'forest', 'river', 'coast'] as const;

test('fast-forwarding several kilometres past every kind of feature leaves renderer resources at a steady level', async ({
  page,
}) => {
  const errors = collectErrors(page);
  // Counts only: draw small, so the many frames below stay cheap on SwiftShader.
  await page.setViewportSize(COUNTS_VIEWPORT);
  // Seed 4914 passes a station, a crossing, a tunnel and a bridge, and village, forest, river
  // and coast stretches, in each of the three 6 km legs below: while the pools warm, and twice
  // more once they are warm.
  await keepFirstFrameResources(page);
  await page.goto('./?seed=4914&freeze=0');
  await ready(page);
  const memory = () => page.evaluate(() => window.__windowSeat!.memory);
  const forward = (metres: number): Promise<void> => page.evaluate((m) => window.__windowSeat!.fastForward(m, 100), metres);
  /** The feature kinds that lie wholly between two distances, and the stretches at full weight there. */
  const passed = (from: number, to: number) =>
    page.evaluate(
      ([a, b, kinds, stretches]) => {
        const h = window.__windowSeat!;
        const features = kinds.filter((k) => {
          const f = h.nextFeature(k, a);
          return f !== null && f.end <= b;
        });
        const biomes = stretches.filter((s) => {
          for (let d = a; d < b; d += 25) if (h.biomeAt(d)[s] === 1) return true;
          return false;
        });
        return { features, biomes };
      },
      [from, to, FEATURE_KINDS, STRETCHES] as const,
    );
  const every = { features: [...FEATURE_KINDS], biomes: [...STRETCHES] };

  const start = await firstFrameResources(page);
  // Long enough to cycle every slot of every band through several chunks.
  await forward(6000);
  const warmed = await memory();
  await forward(6000);
  const later = await memory();
  await forward(6000);
  const latest = await memory();

  expect(await page.evaluate(() => window.__windowSeat!.distance)).toBe(18_000);
  // Each leg passed every kind of feature and every stretch.
  expect(await passed(0, 6000)).toEqual(every);
  expect(await passed(6000, 12_000)).toEqual(every);
  expect(await passed(12_000, 18_000)).toEqual(every);
  const stats = await page.evaluate(() => window.__windowSeat!.world);
  // Chunks churned (each band built many), but only into the fixed pools.
  expect(stats.builds.near).toBeGreaterThan(80);
  expect(stats.builds.far).toBeGreaterThan(10);
  expect(stats.active.near).toBeLessThanOrEqual(stats.slots.near);

  // Steady: no growth after the pools are warm, and the warm level is bounded by the pools.
  expect(later).toEqual(warmed);
  expect(latest).toEqual(warmed);
  expect(warmed.textures).toBe(start.textures);
  expect(warmed.programs).toBe(start.programs);
  // Each slot's own geometries, and the shared ones a start may not have drawn yet: the tree
  // kinds' four (#97), drawn once a wood, an orchard or a grove of each is in view.
  const slots = stats.slots.near + stats.slots.middle + stats.slots.far;
  expect(warmed.geometries).toBeLessThanOrEqual(start.geometries + 2 * slots + TREE_KINDS.length);
  expect(errors).toEqual([]);
});

test('golden hour through the carriage window: fence, poles with wires, paddies and far ridges', async ({
  page,
}, testInfo) => {
  const problems = collectErrors(page);
  page.on('console', (msg) => {
    if (/GL Driver Message \(OpenGL, Performance/.test(msg.text())) return;
    if (/webgl|shader|three\./i.test(msg.text())) problems.push(`${msg.type()}: ${msg.text()}`);
  });
  // A pole of seed 7 stands in the right of the window here, and a fence runs along the line.
  await openAt720(page, '?seed=7&freeze=1000');

  const pixel = (x: number, y: number) =>
    page.evaluate(([px, py]) => window.__windowSeat!.readPixel(px, py), [x, y] as const);
  // Below the horizon, in the window: the fields, green, not sky.
  const ground = await pixel(0.1, 0.55);
  expect(ground[1], `field ${ground}`).toBeGreaterThan(ground[2]);
  // Just above the horizon, the far silhouettes stand against the sky: darker than the sky above.
  const ridge = await pixel(0.3, 0.36);
  const skyAbove = await pixel(0.3, 0.2);
  expect(ridge[0] + ridge[1] + ridge[2], `ridge ${ridge} sky ${skyAbove}`).toBeLessThan(skyAbove[0] + skyAbove[1] + skyAbove[2]);
  // Under the window, the bench (off its seams): the carriage frames the view.
  const bench = await pixel(0.57, 0.72);
  expect(bench[2], `bench ${bench}`).toBeGreaterThan(bench[0] + 40);

  const screenshot = await page.screenshot({ path: testInfo.outputPath('golden-hour-chunks.png') });
  await testInfo.attach('golden-hour-chunks', { body: screenshot, contentType: 'image/png' });
  expect(problems).toEqual([]);
});

/** A channel's sRGB byte as linear light (0–1). */
const linear = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

/** Relative luminance of an sRGB pixel (linear, 0–1). */
function luminance(p: Pixel): number {
  return 0.2126 * linear(p[0]) + 0.7152 * linear(p[1]) + 0.0722 * linear(p[2]);
}

/**
 * Fixed points on the four far ridge layers at a paddies view (seed 7, 690 m, 1280 × 720), in
 * two groups: each point the middle of a small box ({@link boxLuminance}) inside its layer, on the
 * nearer two where a wooded hill goes dark under its lit crest, nearest layer first; and the sky just above the farthest crest (with the clouds and the wires hidden, and the
 * crowns on the nearer two, which hide each ridge's slope and share its haze).
 */
const RIDGE_COLUMNS: readonly { readonly sky: [number, number]; readonly layers: readonly [number, number][] }[] = [
  {
    sky: [340 / 1280, 226 / 720],
    layers: [
      [100 / 1280, 285 / 720],
      [320 / 1280, 271 / 720],
      [340 / 1280, 251 / 720],
      [340 / 1280, 238 / 720],
    ],
  },
  {
    sky: [400 / 1280, 226 / 720],
    layers: [
      [580 / 1280, 286 / 720],
      [355 / 1280, 271 / 720],
      [400 / 1280, 251 / 720],
      [400 / 1280, 238 / 720],
    ],
  },
];

/**
 * The mean luminance of a box 41 × 5 px (every fourth column) round each of these points, from one
 * drawn frame: the nearer ridges are laid with treetops (#136), so one pixel of them is one tree's
 * light or shade, not its layer's.
 */
async function boxLuminance(page: Page, points: readonly (readonly [number, number])[]): Promise<number[]> {
  const box = Array.from({ length: 55 }, (_, i) => [((i % 11) * 4 - 20) / 1280, (Math.floor(i / 11) - 2) / 720] as const);
  const pixels = await samples(page, points.flatMap(([x, y]) => box.map(([dx, dy]) => [x + dx, y + dy] as const)));
  return points.map((_, i) => pixels.slice(i * box.length, (i + 1) * box.length).reduce((sum, p) => sum + luminance(p), 0) / box.length);
}

/** The least luminance step between two ridge layers: they stay apart, never one flat haze. */
const RIDGE_STEP_MIN = 0.02;

test('the far ridges keep their stepped layers through the atmosphere: brighter from near to far, all darker than the sky', async ({
  page,
}, testInfo) => {
  const problems = collectErrors(page);
  await openAt720(page, '?seed=7&freeze=690');
  // The clear sky behind the farthest ridge, whatever cloud stands or wire hangs there.
  expect(
    await page.evaluate(() => {
      window.__windowSeat!.setCloudsVisible(false);
      return Math.min(window.__windowSeat!.setMeshesVisible('wires', false), window.__windowSeat!.setMeshesVisible('trees-ridge', false));
    }),
  ).toBeGreaterThan(0);
  for (const [c, column] of RIDGE_COLUMNS.entries()) {
    const [sky, ...lum] = await boxLuminance(page, [column.sky, ...column.layers]);
    const where = `column ${c}: layers near → far ${lum.map((l) => l.toFixed(4)).join(', ')}; sky ${sky!.toFixed(4)}`;
    testInfo.annotations.push({ type: 'ridge luminance', description: where });
    for (let i = 1; i < lum.length; i++) expect(lum[i]! - lum[i - 1]!, where).toBeGreaterThan(RIDGE_STEP_MIN);
    // The farthest layer still stands out against the sky behind it (the palette's fogMax).
    expect(sky! - lum[lum.length - 1]!, where).toBeGreaterThan(RIDGE_STEP_MIN);
  }
  // The haze at the tree line's foot is the sky's light in its direction: warmer (red over blue)
  // on the sun's side of the frame, its right, than on the other.
  const [left, right] = await samples(page, [
    [100 / 1280, 300 / 720],
    [1100 / 1280, 300 / 720],
  ]);
  const haze = `haze left ${left!.slice(0, 3)}, right ${right!.slice(0, 3)}`;
  testInfo.annotations.push({ type: 'haze', description: haze });
  expect(right![0]! - right![2]!, haze).toBeGreaterThan(left![0]! - left![2]! + 15);
  const screenshot = await page.screenshot({ path: testInfo.outputPath('ridges.png') });
  await testInfo.attach('ridges', { body: screenshot, contentType: 'image/png' });
  expect(problems).toEqual([]);
});

/**
 * Pairs of boxes ({@link boxLuminance}) at one height on the second ridge layer (seed 7, 5950 m,
 * 1280 × 720): on a wooded hill's side facing the sun, and on the next one's facing away, further to the right.
 * The haze brightens to the right, so only the relief can make the first the brighter.
 */
const RIDGE_SLOPES: readonly { readonly sunward: [number, number]; readonly away: [number, number] }[] = [
  { sunward: [480 / 1280, 270 / 720], away: [640 / 1280, 270 / 720] },
  { sunward: [500 / 1280, 274 / 720], away: [650 / 1280, 274 / 720] },
];

test('the low sun models a tall ridge from Medium up: its slopes facing the sun are brighter than those facing away (#70)', async ({ page }, testInfo) => {
  const problems = collectErrors(page);
  await page.setViewportSize(SMALL_VIEWPORT);
  await page.goto('./?seed=7&freeze=5950&quality=medium');
  await ready(page);
  // The slopes themselves, without the crowns that stand on them.
  expect(await page.evaluate(() => window.__windowSeat!.setMeshesVisible('trees-ridge', false))).toBeGreaterThan(0);
  for (const { sunward, away } of RIDGE_SLOPES) {
    const [lit, shaded] = await boxLuminance(page, [sunward, away]);
    const where = `sunward ${lit!.toFixed(4)}, away ${shaded!.toFixed(4)}`;
    testInfo.annotations.push({ type: 'ridge relief', description: where });
    expect(lit!, where).toBeGreaterThan(shaded! + 0.03);
  }
  expect(problems).toEqual([]);
});

/**
 * Fixed points on the grass and rice at the paddies view (seed 7, 500 m, 1280 × 720), nearest
 * first, each on green ground alike when the haze is taken away.
 */
const MIDDLE_BAND_GREENS: readonly { readonly metres: number; readonly at: [number, number] }[] = [
  { metres: 15, at: [560 / 1280, 462 / 720] },
  { metres: 30, at: [317 / 1280, 397 / 720] },
  { metres: 70, at: [309 / 1280, 337 / 720] },
  { metres: 200, at: [309 / 1280, 309 / 720] },
];

test('the haze steps the middle band back: none on the near ground, more on each row further out', async ({ page }, testInfo) => {
  const problems = collectErrors(page);
  await openAt720(page, '?seed=7&freeze=500');
  const points = MIDDLE_BAND_GREENS.map((g) => g.at);
  const seen = await samples(page, points);
  await page.evaluate(() => window.__windowSeat!.setHazeVisible(false));
  const lit = await samples(page, points);
  // The haze is pink and the ground green, so its blue is what the haze adds to most.
  const added = seen.map((p, i) => p[2]! - lit[i]![2]!);
  const where = MIDDLE_BAND_GREENS.map((g, i) => `${g.metres} m: ${lit[i]!.slice(0, 3)} → ${seen[i]!.slice(0, 3)}`).join('; ');
  testInfo.annotations.push({ type: 'middle band', description: where });
  for (const p of lit) expect(p[1]! - p[2]!, `green ground: ${where}`).toBeGreaterThan(20);
  const [, first, middle, far] = added as [number, number, number, number];
  const near = linear(seen[0]![2]!) - linear(lit[0]![2]!);
  // In light, not bytes: the same haze is more bytes on darker ground. (0.003 until #135: the hour's
  // chosen haze is a clear blue, half as much again of it for the same share of haze.)
  expect(Math.abs(near), where).toBeLessThanOrEqual(0.005);
  expect(first, where).toBeGreaterThan(5);
  // The first row past the near band stays crisp. (Under 20 until #134: the same share of haze, which
  // src/render/atmosphere/aerial.test.ts holds under 6%, is the painted sky's paler light; under 23 until #135, whose haze is a clear blue.)
  expect(first, where).toBeLessThan(31);
  expect(middle, where).toBeGreaterThan(first + 8);
  expect(far, where).toBeGreaterThan(middle + 8);
  expect(problems).toEqual([]);
});

test('at Low, the wires stay whole 100 m away: each unbroken across the view, over the clouds, though a fraction of a pixel wide', async ({ page }) => {
  const problems = collectErrors(page);
  await openAt720(page, '?seed=7&freeze=500&quality=low');
  const seen = JSON.parse(
    await page.evaluate(
      ([lateral, metres]) => {
        const h = window.__windowSeat!;
        // The wires alone against the sky and its clouds, their poles' line moved out from the seat.
        h.setCarriageVisible(false);
        h.setMeshesVisible('', false);
        h.setWorldBack(0);
        const at = h.screenPoint(500, 0, lateral);
        h.setWorldBack(metres);
        const back = h.screenPoint(500, 0, lateral);
        const [cols, rows] = [1280, 720];
        const without = h.sampleGrid(cols, rows);
        h.setMeshesVisible('wires', true);
        const drawn = h.sampleGrid(cols, rows);
        // Per column, the separate wires met going down (the crossarms' pairs draw as one): runs of rows they changed.
        const wires: number[] = [];
        for (let x = Math.ceil(0.27 * cols); x < 0.73 * cols; x++) {
          let runs = 0;
          let inside = false;
          for (let y = 0; y < rows; y++) {
            const i = (y * cols + x) * 3;
            const step = [0, 1, 2].reduce((n, k) => n + Math.abs(without[i + k]! - drawn[i + k]!), 0);
            if (step >= 3 && !inside) runs++;
            inside = step >= 3;
          }
          wires.push(runs);
        }
        return JSON.stringify({ wires, at: at.y, back: back.y });
      },
      [12, 100 - (12 + CAMERA_ACROSS_AISLE)] as const,
    ),
  ) as { wires: number[]; at: number; back: number };
  // The line did move out: the poles' feet stand higher, nearer the horizon.
  expect(seen.back).toBeLessThan(seen.at - 0.1);
  const heights = new Set(WIRE_ATTACH_HEIGHTS).size;
  const whole = seen.wires.filter((n) => n === heights).length / seen.wires.length;
  const tally = JSON.stringify(seen.wires.reduce<Record<number, number>>((t, n) => ({ ...t, [n]: (t[n] ?? 0) + 1 }), {}));
  test.info().annotations.push({ type: 'wires met per column', description: tally });
  expect(whole, `columns by the wires met: ${tally}`).toBeGreaterThanOrEqual(0.95);
  expect(problems).toEqual([]);
});
