import { expect, test, type Page } from '@playwright/test';

// The streamed world: the seed in the URL, deterministic frozen frames, no leak from chunk
// churn, and the golden-hour look.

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
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0)).toBeGreaterThan(2);
}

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
  const shoot = async (query: string, name: string): Promise<number[]> => {
    await page.goto(`./${query}`);
    await ready(page);
    const pixels = await grid(page);
    const shot = await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
    await testInfo.attach(name, { body: shot, contentType: 'image/png' });
    return pixels;
  };
  const a = await shoot('?seed=4242&freeze=1500', 'seed-4242-a');
  const b = await shoot('?seed=4242&freeze=1500', 'seed-4242-b');
  const c = await shoot('?seed=777&freeze=1500', 'seed-777');

  const same = diff(a, b);
  const different = diff(a, c);
  expect(same.max, JSON.stringify(same)).toBeLessThanOrEqual(SAME_MAX);
  expect(different.mean, JSON.stringify(different)).toBeGreaterThan(DIFFERENT_MEAN);
  expect(errors).toEqual([]);
});

test('frozen, the ride holds its distance and every frame is the same', async ({ page }) => {
  await page.goto('./?seed=9&freeze=1234.5');
  await ready(page);
  const first = await grid(page);
  const frames = await page.evaluate(() => window.__windowSeat!.frames);
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.frames)).toBeGreaterThan(frames + 5);
  expect(await page.evaluate(() => window.__windowSeat!.distance)).toBe(1234.5);
  expect(diff(await grid(page), first).max).toBe(0);
});

test('the ride moves the world on its own when not frozen', async ({ page }) => {
  await page.goto('./?seed=9');
  await ready(page);
  const start = await page.evaluate(() => window.__windowSeat!.distance);
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.distance)).toBeGreaterThan(start + 5);
});

test('fast-forwarding several kilometres leaves renderer resources at a steady level', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await page.goto('./?seed=31337&freeze=0');
  await ready(page);
  const memory = () => page.evaluate(() => window.__windowSeat!.memory);
  const forward = (metres: number) => page.evaluate((m) => window.__windowSeat!.fastForward(m, 100), metres);

  const start = await memory();
  // Long enough to cycle every slot of every band through several chunks.
  await forward(6000);
  const warmed = await memory();
  await forward(6000);
  const later = await memory();
  await forward(6000);
  const latest = await memory();

  expect(await page.evaluate(() => window.__windowSeat!.distance)).toBe(18_000);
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
  const slots = stats.slots.near + stats.slots.middle + stats.slots.far;
  expect(warmed.geometries).toBeLessThanOrEqual(start.geometries + 2 * slots);
  expect(errors).toEqual([]);
});

test('golden hour: paddies, poles with wires, embankment and far ridges', async ({ page }, testInfo) => {
  const problems = collectErrors(page);
  page.on('console', (msg) => {
    if (/GL Driver Message \(OpenGL, Performance/.test(msg.text())) return;
    if (/webgl|shader|three\./i.test(msg.text())) problems.push(`${msg.type()}: ${msg.text()}`);
  });
  // A pole of seed 7 stands a few metres to the right of the window here.
  await page.goto('./?seed=7&freeze=1000');
  await ready(page);

  const pixel = (x: number, y: number) =>
    page.evaluate(([px, py]) => window.__windowSeat!.readPixel(px, py), [x, y] as const);
  // The lower half is ground (green grass, or paddy water mirroring the warm sky), not sky.
  const ground = await pixel(0.1, 0.9);
  expect(ground[1], `grass ${ground}`).toBeGreaterThan(ground[2]);
  // Just below the horizon, the far silhouettes stand against the sky: darker than the sky above.
  const ridge = await pixel(0.3, 0.47);
  const skyAbove = await pixel(0.3, 0.2);
  expect(ridge[0] + ridge[1] + ridge[2], `ridge ${ridge} sky ${skyAbove}`).toBeLessThan(skyAbove[0] + skyAbove[1] + skyAbove[2]);

  const screenshot = await page.screenshot({ path: testInfo.outputPath('golden-hour-chunks.png') });
  await testInfo.attach('golden-hour-chunks', { body: screenshot, contentType: 'image/png' });
  expect(problems).toEqual([]);
});
