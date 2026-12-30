import { expect, test, type Page } from '@playwright/test';
import { CAMERA_ACROSS_AISLE, CAMERA_FOV_DEG, CAMERA_HEIGHT, CHUNK_LENGTH, CRUISE_SPEED, MIDDLE_BAND_MAX } from '../src/config';
import { generateChunk, polePosition } from '../src/world/generate';
import { trackRise } from '../src/world/rise';
import { REFERENCE_SEED as SEED } from './budgets';
import { RENDER_WAIT } from './timing';
import { openView, postersPrinted, SMALL_VIEWPORT, stopLoop, waitFrames, watchProblems } from './views';

// The ink lines (#56), at one device px to the CSS px. At Medium, the depth edges
// (render/post/edges.ts) against the same frame without them (the debug handle's setDepthEdges,
// which leaves the hulls they stand in for hidden, so the two differ by the lines alone); and the
// near pole's inverted hull, at Low and Medium, against the same frame without it. The ink is read by
// day, when it is ink all round; at the golden hour the side turned to the low sun is light (#303).

test.use({ viewport: SMALL_VIEWPORT });

/** How much each pixel of a frame is darkened by lines, 0–1, row by row from the top left. */
interface Ink {
  readonly width: number;
  readonly height: number;
  readonly ink: readonly number[];
}

/**
 * The frame drawn with something and then without it: each pixel's share of its brightness the
 * something takes (negative where it adds). As one JSON string: Playwright copies arrays out of
 * the page element by element.
 */
async function inkOf(page: Page, what: 'depth edges' | 'pole outlines'): Promise<Ink> {
  const json = await page.evaluate((subject) => {
    const h = window.__windowSeat!;
    const show = (on: boolean): void => {
      if (subject === 'depth edges') h.setDepthEdges(on);
      else h.setMeshesVisible('pole-outlines', on);
    };
    const { width, height } = h;
    const on = h.sampleGrid(width, height);
    show(false);
    const off = h.sampleGrid(width, height);
    show(true);
    const sum = (g: number[], i: number): number => g[3 * i]! + g[3 * i + 1]! + g[3 * i + 2]!;
    const ink = Array.from({ length: width * height }, (_, i) => Math.round(1e4 * (1 - sum(on, i) / Math.max(sum(off, i), 1))) / 1e4);
    return JSON.stringify({ width, height, ink });
  }, what);
  return JSON.parse(json) as Ink;
}

/** Open the ride frozen at a distance, settled, with the loop stopped: the reads below draw their own frames. */
async function freezeAt(page: Page, distance: number, preset: 'low' | 'medium', extra = ''): Promise<void> {
  await page.goto(`./?seed=${SEED}&freeze=${distance}&quality=${preset}${extra}`);
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 2, null, RENDER_WAIT);
  await postersPrinted(page);
  await waitFrames(page, 2);
  await stopLoop(page);
}

/**
 * The pixels a thing's hull makes lighter and golden, and how many of them lie `away` from the sun: with
 * the thing itself close by on their right, where the golden hour's sun stands, and not on their left.
 */
async function goldOf(page: Page, name: 'crossing-post' | 'fence-posts'): Promise<{ gold: number; away: number; body: number }> {
  return page.evaluate((thing) => {
    const h = window.__windowSeat!;
    const { width, height } = h;
    const whole = h.sampleGrid(width, height);
    h.setMeshesVisible(`outline-${thing}`, false);
    const bare = h.sampleGrid(width, height);
    h.setMeshesVisible(thing, false);
    const gone = h.sampleGrid(width, height);
    h.setMeshesVisible(thing, true);
    h.setMeshesVisible(`outline-${thing}`, true);
    const differs = (i: number): boolean => [0, 1, 2].some((c) => Math.abs(bare[3 * i + c]! - gone[3 * i + c]!) > 8);
    let [gold, away, body] = [0, 0, 0];
    for (let i = 4; i < width * height - 4; i++) {
      if (differs(i)) body++;
      const [r, g, b] = [whole[3 * i]!, whole[3 * i + 1]!, whole[3 * i + 2]!];
      // Light where there was none, and the sun's: ink and what stands behind it are neither.
      if (r - bare[3 * i]! < 24 || r < 170 || r - b < 60 || g < b) continue;
      gold++;
      const near = (side: number): boolean => [1, 2, 3].some((k) => differs(i + side * k));
      if (near(1) && !near(-1)) away++;
    }
    return { gold, away, body };
  }, name);
}

/** Where seed 7's crossing at 5.2 km stands in the open window (m), and its fence in the shade of a hill by a portal. */
const CROSSING_VIEW = 5188;
const SHADED_FENCE_VIEW = 3374;

for (const view of ['paddies', 'interior'] as const) {
  test(`at Medium, no line falls on the sky, clouds, ridges, wires, water, rice, poles or the carriage: ${view} is byte for byte as without the edges`, async ({ page }) => {
    const problems = watchProblems(page);
    await openView(page, view, 'medium');
    const { inked, plain, on, off } = await page.evaluate(() => {
      const h = window.__windowSeat!;
      const on = h.pipeline.edges;
      const inked = h.frameDigest();
      h.setDepthEdges(false);
      return { inked, plain: h.frameDigest(), on, off: h.pipeline.edges };
    });
    expect([on, off]).toEqual([true, false]);
    expect(inked).toEqual(plain);
    expect(problems).toEqual([]);
  });
}

test('at Medium, the coast’s only lines are on its sea wall, and none lightens anything', async ({ page }) => {
  await openView(page, 'coast', 'medium');
  await stopLoop(page);
  const { width, height, ink } = await inkOf(page, 'depth edges');
  const horizon = (await page.evaluate(() => window.__windowSeat!.horizonY)) * height;
  const rows = ink.flatMap((v, i) => (v !== 0 ? [Math.floor(i / width)] : []));
  expect(rows.length, 'the wall is inked').toBeGreaterThan(width / 2);
  // Clear of the sky, the ridges and the sea, whose glints lie between the horizon and the beach.
  expect(Math.min(...rows)).toBeGreaterThan(horizon + height * 0.08);
  expect(ink.filter((v) => v < 0)).toEqual([]);
});

/** A frozen view of a hamlet of seed 7, where a house's ridge 32 m out and two about 130 m out stand clear of what is before them. */
const HAMLET_VIEW = 17_075;

/**
 * The houses' roof ridges in the open window that no nearer house or tree covers, as where the
 * middle of each stands in the world and how deep into the view (m).
 */
function clearRidges(distance: number): { at: [number, number, number]; depth: number }[] {
  const t = 2 * Math.tan((CAMERA_FOV_DEG * Math.PI) / 360);
  const aspect = 16 / 9;
  const eye = CAMERA_HEIGHT + trackRise(SEED, distance);
  const boxes: { left: number; right: number; near: number; top: number; at?: [number, number, number] }[] = [];
  const reach = MIDDLE_BAND_MAX * 1.4;
  for (let k = Math.floor((distance - reach) / CHUNK_LENGTH); k * CHUNK_LENGTH < distance + reach; k++) {
    const chunk = generateChunk(SEED, k);
    const add = (x: number, lateral: number, halfX: number, halfLateral: number, height: number, at?: [number, number, number]): void => {
      const depths = [lateral - halfLateral, lateral + halfLateral].map((l) => l + CAMERA_ACROSS_AISLE);
      // The line runs towards frame left.
      const xs = depths.flatMap((z) => [x - halfX, x + halfX].map((e) => 0.5 - (chunk.start + e - distance) / z / t / aspect));
      const top = Math.max(...depths.map((z) => (height - eye) / z / t));
      boxes.push({ left: Math.min(...xs), right: Math.max(...xs), near: depths[0]!, top, ...(at ? { at } : {}) });
    };
    // With their eaves and ridge caps, a little over the walls' size.
    for (const h of chunk.middle.houses) add(h.x, h.lateral, h.halfX + 0.8, h.halfLateral + 0.8, h.height + 0.3, [chunk.start + h.x, h.height, h.lateral]);
    for (const tree of chunk.middle.trees) add(tree.x, tree.lateral, tree.crown, tree.crown, tree.height);
  }
  return boxes.flatMap((b) => {
    if (!b.at) return [];
    const depth = b.at[2] + CAMERA_ACROSS_AISLE;
    const x = 0.5 - (b.at[0] - distance) / depth / t / aspect;
    const up = (b.at[1] - eye) / depth / t;
    // Clear of the window frame and the two grab poles.
    if (x < 0.1 || x > 0.9 || [0.36, 0.64].some((post) => Math.abs(x - post) < 0.03)) return [];
    if (boxes.some((o) => o !== b && o.left < x + 0.004 && o.right > x - 0.004 && o.top > up - 0.012)) return [];
    return [{ at: b.at, depth }];
  });
}

test.describe('at 720p', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  for (const hour of ['day', 'golden'] as const) {
    test(`at Medium, a house’s silhouette is a line of 3 px or less, all but gone far down the hamlet, ${hour === 'day' ? 'ink by day' : 'its ridge no ink but light at the golden hour'}`, async ({ page }, testInfo) => {
      const problems = watchProblems(page);
      await freezeAt(page, HAMLET_VIEW, 'medium', `&time=${hour}`);
      const { width, height, ink } = await inkOf(page, 'depth edges');
      const ridges = clearRidges(HAMLET_VIEW);
      const lines: { depth: number; px: number; peak: number; ink: number }[] = [];
      for (const { at, depth } of ridges) {
        const p = await page.evaluate((q) => window.__windowSeat!.screenPoint(...q), at);
        expect(p.hidden).toBe(false);
        const x = Math.round(p.x * width);
        const y = Math.round(p.y * height);
        // Down across the ridge from the sky, from a metre above it: the first line met.
        const metre = height / (2 * depth * Math.tan((CAMERA_FOV_DEG * Math.PI) / 360));
        const column = Array.from({ length: Math.ceil(2 * metre) }, (_, i) => ink[(y - Math.ceil(metre) + i) * width + x]!);
        const from = column.findIndex((v) => Math.abs(v) > 0.005);
        const run = from < 0 ? [] : column.slice(from, column.findIndex((v, i) => i > from && Math.abs(v) <= 0.005));
        lines.push({ depth: Math.round(depth), px: run.length, peak: Math.max(0, ...run.map((v) => (hour === 'day' ? v : Math.abs(v)))), ink: Math.max(0, ...run) });
      }
      const detail = JSON.stringify(lines);
      await testInfo.attach('hamlet', { body: await page.screenshot({ path: testInfo.outputPath('hamlet.png') }), contentType: 'image/png' });
      const near = lines.filter((l) => l.depth < 60);
      const far = lines.filter((l) => l.depth > 125);
      expect(near.length, detail).toBeGreaterThanOrEqual(1);
      expect(far.length, detail).toBeGreaterThanOrEqual(2);
      for (const l of lines) expect(l.px, detail).toBeLessThanOrEqual(3);
      for (const l of near) {
        expect(l.px, detail).toBeGreaterThanOrEqual(1);
        if (hour === 'day') expect(l.peak, detail).toBeGreaterThan(0.15);
        else expect(l.ink, detail).toBeLessThan(0.1);
      }
      // The lines are gone at EDGE_FADE_FAR_M (140 m): short of it, a hundredth or two of the colour.
      // A line of light stands out more from what it lies on than the ink does.
      for (const l of far) expect(l.peak, detail).toBeLessThan(hour === 'day' ? 0.03 : 0.06);
      expect(problems).toEqual([]);
    });
  }

  for (const [preset, hour] of [['low', 'day'], ['medium', 'day'], ['low', 'golden'], ['medium', 'golden']] as const) {
    test(`at ${preset}, a pole’s outline shows on both sides, 3 px or less each, ${hour === 'day' ? 'ink by day' : 'light on the low sun’s at the golden hour'}`, async ({ page }) => {
      const problems = watchProblems(page);
      // A pole in the open pane left of the first grab pole, against the sky. Without the ambient
      // occlusion, which takes 2% off the pole beside its hull, about what counts as a line here.
      const across = 12 + CAMERA_ACROSS_AISLE;
      const pole = polePosition(SEED, 11);
      await freezeAt(page, pole - 0.25 * 2 * Math.tan((CAMERA_FOV_DEG * Math.PI) / 360) * (16 / 9) * across, preset, `&ao=0&time=${hour}`);
      const { width, height, ink } = await inkOf(page, 'pole outlines');
      const poles = await page.evaluate(() => window.__windowSeat!.nearPoles(5));
      const at = poles.find((p) => Math.abs(p.x - 0.25) < 0.05);
      expect(at, JSON.stringify(poles.slice(0, 3))).toBeDefined();
      const x = Math.round(at!.x * width);
      const y = Math.round(at!.y * height);
      const row = Array.from({ length: 61 }, (_, i) => ink[y * width + x - 30 + i]!);
      const detail = row.map((v) => Math.round(100 * v)).join(' ');
      const inked = row.flatMap((v, i) => (Math.abs(v) > 0.02 ? [i] : []));
      const left = inked.filter((i) => i < 30);
      const right = inked.filter((i) => i > 30);
      for (const side of [left, right]) {
        expect(side.length, detail).toBeGreaterThanOrEqual(1);
        expect(side.length, detail).toBeLessThanOrEqual(3);
        // The sun stands off frame right: the edge there takes nothing from what is behind it.
        if (hour === 'golden' && side === right) expect(Math.max(...side.map((i) => row[i]!)), detail).toBeLessThan(0);
        else expect(Math.max(...side.map((i) => row[i]!)), detail).toBeGreaterThan(0.1);
      }
      expect(problems).toEqual([]);
    });
  }

  test('at Medium, the light on a crossing’s outlines keeps to the low sun’s side as the train goes by, frame by frame (#303)', async ({ page }) => {
    const problems = watchProblems(page);
    const shares: number[] = [];
    const golds: string[] = [];
    // Seed 7's crossing in the open window, a frame at cruising speed after another.
    await page.goto(`./?seed=7&freeze=${CROSSING_VIEW}&quality=medium&time=golden&weather=clear`);
    await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 2, null, RENDER_WAIT);
    await stopLoop(page);
    for (let i = 0; i < 4; i++) {
      if (i > 0) await page.evaluate((m) => window.__windowSeat!.fastForward(m, m), CRUISE_SPEED / 60);
      const sides = await goldOf(page, 'crossing-post');
      const detail = `frame ${i}: ${JSON.stringify(sides)}`;
      expect(sides.gold, detail).toBeGreaterThan(40);
      golds.push(JSON.stringify(sides));
      // Hardly any of it on an edge that has the thing itself on its sunny side: the lamps' round crowns alone, the
      // same few pixels in every frame.
      shares.push(sides.away / sides.gold);
      expect(shares[i], detail).toBeLessThan(0.08);
    }
    expect(Math.max(...shares) - Math.min(...shares), golds.join(' ')).toBeLessThan(0.03);
    expect(new Set(golds).size, 'the train has moved').toBeGreaterThan(1);
    expect(problems).toEqual([]);
  });

  test('at Medium, a fence’s posts take no gold in the shade of a hill, and keep their ink (#303)', async ({ page }) => {
    const problems = watchProblems(page);
    await page.goto(`./?seed=7&freeze=${SHADED_FENCE_VIEW}&quality=medium&time=golden&weather=clear`);
    await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 2, null, RENDER_WAIT);
    await stopLoop(page);
    const posts = await goldOf(page, 'fence-posts');
    expect(posts.body, JSON.stringify(posts)).toBeGreaterThan(200);
    expect(posts.gold, JSON.stringify(posts)).toBe(0);
    expect(problems).toEqual([]);
  });
});
