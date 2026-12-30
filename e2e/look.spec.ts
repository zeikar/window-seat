import { expect, test, type Page } from '@playwright/test';
import { GOLDEN_HOUR } from '../src/palette';
import { createGradeUniforms, gradeColor } from '../src/render/post/grade';
import { BAKE_WALL_CLOCK_SLACK, MAP_BAKE_BUDGET_MS, STARTUP_BAKE_BUDGET_MS } from './budgets';
import { expectSurfaceProbe } from './surfaceProbe';
import { RENDER_WAIT } from './timing';
import { COUNTS_VIEWPORT, openView, resizeTo, SMALL_VIEWPORT, stopLoop, UNGRADED, watchProblems } from './views';

type Pixel = [number, number, number, number];

const hue = ([r, g, b]: Pixel): number => {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
};
const chroma = ([r, g, b]: Pixel): number => Math.max(r, g, b) - Math.min(r, g, b);

/**
 * Load the app and let it run: the page's errors and its WebGL and shader messages, collected
 * from the start, and the loop stopped after its first frames. Every read below draws its own
 * frame, and would otherwise wait behind one of the loop's. Each looks at a share of the canvas, wide sky or
 * a surface apart, so all is drawn small, and the first frames smallest.
 */
async function loadAndHold(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    const text = msg.text();
    // Three.js reports shader compile and link failures, and WebGL its errors, on the console.
    // Driver performance notes (a read-back stalls the GPU) are not errors.
    if (/GL Driver Message \(OpenGL, Performance/.test(text)) return;
    if (msg.type() === 'error' || /webgl|shader|three\./i.test(text)) {
      problems.push(`${msg.type()}: ${text}`);
    }
  });

  await page.setViewportSize(COUNTS_VIEWPORT);
  await page.goto('./?time=golden');
  await expect.poll(() => page.evaluate(() => window.__windowSeat?.frames ?? 0), RENDER_WAIT).toBeGreaterThan(10);
  await stopLoop(page);
  await resizeTo(page, SMALL_VIEWPORT);
  return problems;
}

test('the golden-hour sky renders with clouds and no WebGL errors', async ({ page }, testInfo) => {
  const problems = await loadAndHold(page);
  const state = await page.evaluate(() => {
    const h = window.__windowSeat;
    return h && { clouds: h.clouds, cloudsInView: h.cloudsInView, bakes: h.bakes, lutBakes: h.gradeLut.bakes };
  });
  expect(state?.clouds).toBeGreaterThan(0);
  expect(state?.cloudsInView).toBeGreaterThan(0);
  // The textures were painted exactly once, at startup, however many frames have run.
  expect(state?.bakes).toBe(1);
  // Nor does Low bake the grade's LUT (#59): it has no final pass to read it.
  expect(state?.lutBakes).toBe(0);

  // The sky is seen through the carriage window: the camera looks level, so the horizon is
  // straight out, a little above the canvas's middle. The streamed world's ridges stand there,
  // so look at the sky alone.
  await page.evaluate(() => window.__windowSeat!.setWorldVisible(false));
  const horizonY = await page.evaluate(() => window.__windowSeat!.horizonY);

  // Just above the horizon (below every cloud's base): warm, saturated amber / peach / rose,
  // frame right (towards the sun) included. The painted sky (#134) keeps it: its art direction
  // pulls the hue to the palette's horizon colours.
  const expectWarmHorizon = async (where: string): Promise<void> => {
    const across = [0.2, 0.5, 0.8];
    const pixels = await page.evaluate((points) => window.__windowSeat!.readPixels(points), across.map((x): [number, number] => [x, horizonY - 0.01]));
    for (const [i, x] of across.entries()) {
      const pixel = pixels[i]!;
      expect(pixel[0], `${where}, horizon at ${x}: ${pixel}`).toBeGreaterThan(pixel[2]);
      expect(chroma(pixel), `${where}, horizon at ${x}: ${pixel}`).toBeGreaterThan(40);
    }
  };
  await expectWarmHorizon('the palette’s sun');
  // Higher up, in the top of the big window (the high sky is above it, behind the luggage
  // rack and ads): the palette's cool tones, the blue-violet of the upper sky and the
  // lavender of the cloud undersides, somewhere across it.
  const grid: [number, number][] = [];
  for (let y = 0.16; y < horizonY - 0.06; y += 0.015) for (let x = 0.06; x < 0.95; x += 0.02) grid.push([x, y]);
  const upperWindow = await page.evaluate((points) => window.__windowSeat!.readPixels(points), grid);
  const cool = upperWindow.filter((p) => p[2] > p[0] && hue(p) > 200 && hue(p) < 290 && chroma(p) > 40);
  expect(cool.length, `upper window: ${JSON.stringify(upperWindow.slice(0, 40))}`).toBeGreaterThan(5);

  // The upper sky, which the carriage's ceiling and ads hide from the real view: rendered off
  // screen from the eye, 35–65° up, out of the window and turned either way along the line. It
  // is the palette's clear blue-violet everywhere (its skyUpper and skyTop, hue about 227–236),
  // not the warm low sky and not grey. Turned 60° along the line it faces the sun's azimuth
  // (PLAN §6, "The sun"), 38° below it: the painted dome's glow pulled it towards violet and
  // paler there (#50 relaxed the bounds for it), but the painted sky (#134) keeps its hue
  // pulled to the palette's upper sky, so every yaw holds the original bounds again.
  const expectBlueVioletUpperSky = async (where: string): Promise<void> => {
    for (const yaw of [0, -60, 60]) {
      const upper = await page.evaluate((y) => window.__windowSeat!.probeSky(50, y), yaw);
      expect(upper).toHaveLength(16);
      for (const p of upper) {
        const at = `${where}, sky 50° up, yaw ${yaw}: ${p}`;
        expect(p[2], at).toBeGreaterThan(p[0] + 40);
        expect(p[2], at).toBeGreaterThan(p[1] + 30);
        expect(hue(p), at).toBeGreaterThan(215);
        expect(hue(p), at).toBeLessThan(255);
        expect(chroma(p), at).toBeGreaterThan(60);
      }
    }
  };
  await expectBlueVioletUpperSky('the palette’s sun');

  // And with the sun where it stood before #50 (azimuth 22°, elevation 9°: lower, and nearer
  // the frame's middle), through the debug hooks: the same warm horizon and blue-violet upper
  // sky, as the atmosphere is meant to hold its look wherever the sun goes.
  const palette = await page.evaluate(() => window.__windowSeat!.atmosphere);
  await page.evaluate(() => {
    window.__windowSeat!.setSunAzimuth(22);
    window.__windowSeat!.setSunElevation(9);
  });
  await expectWarmHorizon('the sun at 22°/9°');
  await expectBlueVioletUpperSky('the sun at 22°/9°');
  await page.evaluate(([az, el]) => {
    window.__windowSeat!.setSunAzimuth(az);
    window.__windowSeat!.setSunElevation(el);
  }, [palette.sunAzimuthDeg, palette.sunElevationDeg] as const);

  await page.evaluate(() => {
    window.__windowSeat!.setWorldVisible(true);
    window.__windowSeat!.readPixel(0.5, 0.5);
  });
  const screenshot = await page.screenshot({
    fullPage: true,
    path: testInfo.outputPath('golden-hour-sky.png'),
  });
  await testInfo.attach('golden-hour-sky', { body: screenshot, contentType: 'image/png' });

  expect(problems).toEqual([]);
});

test('the surfaces draw as their CPU mirror, and their maps bake once, at the switch to Medium', async ({ page }, testInfo) => {
  const problems = await loadAndHold(page);
  // Low draws every surface flat, so its startup paints and bakes no normal and ORM maps (#51):
  // they are baked when a preset first draws them (below).
  const lowBake = await page.evaluate(() => window.__windowSeat!.bakeTimes);
  expect(lowBake.mapsMs).toBe(0);
  expect(lowBake.paintMs).toBeLessThanOrEqual(STARTUP_BAKE_BUDGET_MS);

  // The surface material on the GPU, against its CPU mirror (e2e/surfaceProbe.ts). High's
  // variants are probed by e2e/visualPresets.spec.ts.
  await expectSurfaceProbe(page, 'Low');

  // Q to Medium, the first preset that draws the maps: they are baked at the switch, once.
  // Reported (the CI log and the test's annotations), and annotated over their budget. Their
  // time is wall clock on a shared runner, which a loaded runner stretches to twice the budget
  // and more (#89), so here it is held only to BAKE_WALL_CLOCK_SLACK times it, against a bake
  // gone badly wrong. The budgets themselves, the maps' and the painting and the maps' together
  // within the startup's (PLAN §6), are tracked on the median of several loads by the timing
  // job (e2e/bake-times.trend.ts).
  const bake = await page.evaluate(() => {
    const h = window.__windowSeat!;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ' }));
    h.readPixel(0.5, 0.5);
    return { preset: h.quality.preset, bakes: h.bakes, lutBakes: h.gradeLut.bakes, lutMs: h.gradeLut.bakeMs, ...h.bakeTimes };
  });
  expect(bake.preset).toBe('medium');
  expect(bake.bakes).toBe(1);
  // The grade's LUT (#59) too: baked at the switch, once.
  expect(bake.lutBakes).toBe(1);
  const report = `painting ${bake.paintMs.toFixed(1)} ms, normal and ORM maps ${bake.mapsMs.toFixed(1)} ms, grading LUT ${bake.lutMs.toFixed(1)} ms`;
  console.log(`startup bake: ${report}`);
  testInfo.annotations.push({ type: 'startup bake', description: report });
  if (bake.mapsMs > MAP_BAKE_BUDGET_MS) {
    testInfo.annotations.push({ type: 'over budget', description: `maps ${bake.mapsMs.toFixed(1)} ms > ${MAP_BAKE_BUDGET_MS} ms` });
  }
  expect(bake.mapsMs, report).toBeGreaterThan(0);
  expect(bake.mapsMs, report).toBeLessThanOrEqual(MAP_BAKE_BUDGET_MS * BAKE_WALL_CLOCK_SLACK);

  expect(problems).toEqual([]);
});

/**
 * The luma (sRGB bytes) of the top band of the widest cumulus at the paddies view with the
 * palette's flat cloud colours, before the clouds were lit (main at 04d0ff8, measured the same
 * way on the same pixels at Low and at High: 236.3 and 235.1). The clouds keep their sunlit,
 * cream tops at least this bright, within {@link TOP_LUMA_SLACK}. Since they are painted as masses
 * of light and shade (#134), that is the lit quarter of the sunny half's tops, not the mean of all.
 */
const UNLIT_TOP_LUMA = 235;
const TOP_LUMA_SLACK = 4;

/**
 * The clouds (#60, #134) on a frozen view, the sky alone (no world, no carriage): a cumulus's
 * sun-facing rim (the sun is off frame right) is brighter than its centre, its underside is
 * bluer than its top (the sky's light below, the warm sun above), its tops on the sun's side are
 * brighter than on the other, and where they are lit as bright as the flat cream tops it had
 * before it was lit (#60's review). The cumulus's pixels are told
 * from the sky's by drawing the frame with the cumulus layer and without it. Returns the numbers.
 */
async function expectLitCumulus(page: Page, where: string): Promise<CloudLight> {
  await page.evaluate(() => {
    window.__windowSeat!.setWorldVisible(false);
    window.__windowSeat!.setCarriageVisible(false);
  });
  const cols = 320;
  const rows = 180;
  const grid = () => page.evaluate(([c, r]) => window.__windowSeat!.sampleGrid(c, r), [cols, rows] as const);
  const lit = await grid();
  await page.evaluate(() => window.__windowSeat!.setCloudsVisible(false));
  const sky = await grid();
  await page.evaluate(() => window.__windowSeat!.setCloudsVisible(true));
  const boxes = await page.evaluate(() => window.__windowSeat!.cloudBoxes());

  const at = (x: number, y: number): Pixel => {
    const i = (y * cols + x) * 3;
    return [lit[i]!, lit[i + 1]!, lit[i + 2]!, 255];
  };
  const cloud = (x: number, y: number): boolean => {
    const i = (y * cols + x) * 3;
    return Math.abs(lit[i]! - sky[i]!) + Math.abs(lit[i + 1]! - sky[i + 1]!) + Math.abs(lit[i + 2]! - sky[i + 2]!) > 24;
  };
  const luma = ([r, g, b]: Pixel): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const blueness = ([r, g, b]: Pixel): number => b / (r + g + b);
  const mean = (ps: Pixel[], f: (p: Pixel) => number): number => ps.reduce((s, p) => s + f(p), 0) / ps.length;

  // The widest tower wholly on the canvas.
  const box = boxes
    .filter((b) => b.kind === 'tower' && b.x0 > 0.01 && b.x1 < 0.99 && b.y0 > 0.01 && b.y1 < 0.99)
    .sort((a, b) => b.x1 - b.x0 - (a.x1 - a.x0))[0];
  expect(box, `${where}: a cumulus wholly in view: ${JSON.stringify(boxes)}`).toBeTruthy();
  const bx0 = Math.ceil(box!.x0 * cols);
  const bx1 = Math.floor(box!.x1 * cols);
  const by0 = Math.ceil(box!.y0 * rows);
  const by1 = Math.min(Math.floor(box!.baseY * rows), rows - 1);

  // The longest run of the cloud down a column, and along a row inside its box: a row in its
  // body, above the flat base (its lowest 30%), which lies in the cloud's own shadow.
  type Run = { at: number; from: number; to: number };
  let column: Run = { at: 0, from: 0, to: -1 };
  for (let x = bx0; x <= bx1; x++) {
    let from = -1;
    for (let y = by0; y <= by1 + 1; y++) {
      if (y <= by1 && cloud(x, y)) {
        if (from < 0) from = y;
      } else if (from >= 0) {
        if (y - 1 - from > column.to - column.from) column = { at: x, from, to: y - 1 };
        from = -1;
      }
    }
  }
  const bodyTo = Math.min(by1, column.from + Math.round((column.to - column.from + 1) * 0.7));
  let row: Run = { at: 0, from: 0, to: -1 };
  for (let y = by0; y <= bodyTo; y++) {
    let from = -1;
    for (let x = bx0; x <= bx1 + 1; x++) {
      if (x <= bx1 && cloud(x, y)) {
        if (from < 0) from = x;
      } else if (from >= 0) {
        if (x - 1 - from > row.to - row.from) row = { at: y, from, to: x - 1 };
        from = -1;
      }
    }
  }
  const rowLength = row.to - row.from + 1;
  const columnLength = column.to - column.from + 1;
  expect(rowLength, `${where}: the cumulus's widest row`).toBeGreaterThan(30);
  expect(columnLength, `${where}: the cumulus's tallest column`).toBeGreaterThan(12);

  // Along the widest row: the rim on the sun's side (its last few pixels in, frame right) against
  // the row's middle fifth.
  const span = (a: number, b: number, f: (i: number) => Pixel): Pixel[] => Array.from({ length: b - a + 1 }, (_, i) => f(a + i));
  const rim = span(row.to - Math.max(2, Math.round(rowLength * 0.04)), row.to - 1, (x) => at(x, row.at));
  const middle = Math.round((row.from + row.to) / 2);
  const centre = span(middle - Math.round(rowLength * 0.1), middle + Math.round(rowLength * 0.1), (x) => at(x, row.at));
  // Down the tallest column: its lowest fifth (above the feathered base's last pixel) against its
  // highest fifth.
  const fifth = Math.max(2, Math.round(columnLength / 5));
  const top = span(column.from + 1, column.from + fifth, (y) => at(column.at, y));
  const underside = span(column.to - fifth, column.to - 1, (y) => at(column.at, y));
  // Across the whole cloud: every column's top fifth, under its antialiased first pixel.
  const sunny: number[] = [];
  const shady: number[] = [];
  for (let x = bx0; x <= bx1; x++) {
    let y = by0;
    while (y <= by1 && !cloud(x, y)) y++;
    const from = y;
    while (y <= by1 && cloud(x, y)) y++;
    const length = y - from;
    if (length < 5) continue;
    for (let k = 1; k <= Math.max(2, Math.round(length / 5)); k++) (x > (bx0 + bx1) / 2 ? sunny : shady).push(luma(at(x, from + k)));
  }
  for (const half of [sunny, shady]) expect(half.length, `${where}: the cumulus's top band`).toBeGreaterThan(100);
  sunny.sort((a, b) => a - b);
  const average = (vs: number[]): number => vs.reduce((s, v) => s + v, 0) / vs.length;
  const result: CloudLight = {
    topLuma: sunny[Math.floor(sunny.length * 0.75)]!,
    sunnyLuma: average(sunny),
    shadyLuma: average(shady),
    rimLuma: mean(rim, luma),
    centreLuma: mean(centre, luma),
    topBlueness: mean(top, blueness),
    undersideBlueness: mean(underside, blueness),
  };
  const detail = `${where}: ${JSON.stringify({ ...result, box, row, column })}`;
  expect(result.rimLuma, detail).toBeGreaterThan(result.centreLuma + 4);
  expect(result.undersideBlueness, detail).toBeGreaterThan(result.topBlueness + 0.01);
  expect(result.sunnyLuma, detail).toBeGreaterThan(result.shadyLuma + 15);
  expect(result.topLuma, detail).toBeGreaterThanOrEqual(UNLIT_TOP_LUMA - TOP_LUMA_SLACK);

  await page.evaluate(() => {
    window.__windowSeat!.setWorldVisible(true);
    window.__windowSeat!.setCarriageVisible(true);
  });
  return result;
}

interface CloudLight {
  /** Of the top fifth of every column on the sun's side: the luma its brightest quarter is above, and the mean. */
  readonly topLuma: number;
  readonly sunnyLuma: number;
  /** The other side's mean. */
  readonly shadyLuma: number;
  readonly rimLuma: number;
  readonly centreLuma: number;
  readonly topBlueness: number;
  readonly undersideBlueness: number;
}

for (const preset of ['low', 'high'] as const) {
  test(`the clouds are lit at ${preset}: a cumulus's sun-facing rim is brighter than its centre, its underside bluer than its top, its lit tops as bright as they were unlit`, async ({
    page,
  }, testInfo) => {
    const problems = watchProblems(page);
    await page.setViewportSize(SMALL_VIEWPORT);
    // Ungraded: the light on the clouds, which the grade then softens on every surface alike.
    // Not at the paddies: a ride's first tower may begin with a slope out past the canvas's side
    // (#274). By this stop it has drifted wholly onto it.
    await openView(page, 'facing', preset === 'low' ? undefined : preset, UNGRADED);
    const light = await expectLitCumulus(page, preset);
    await testInfo.attach(`cloud-light-${preset}`, { body: JSON.stringify(light), contentType: 'application/json' });
    console.log(`cloud light at ${preset}: ${JSON.stringify(light)}`);
    expect(problems).toEqual([]);
  });
}

test('the carriage fills a 32:9 window under a browser’s bars, and a strip of 5:1: the land shows in the window alone', async ({ page }) => {
  const problems = watchProblems(page);
  await page.setViewportSize(SMALL_VIEWPORT);
  await openView(page, 'paddies', undefined, 'time=day');
  await stopLoop(page);
  for (const [width, height] of [
    [1270, 320],
    [1000, 200],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(([w, h]) => window.__windowSeat!.width === w && window.__windowSeat!.height === h, [width, height] as const, RENDER_WAIT);
    // Where the picture changes as the land and the sky are put out, column by column.
    const outside = JSON.parse(
      await page.evaluate(() => {
        const h = window.__windowSeat!;
        const [cols, rows] = [200, 25];
        h.setWorldVisible(true);
        const shown = h.sampleGrid(cols, rows);
        h.setWorldVisible(false);
        const bare = h.sampleGrid(cols, rows);
        h.setWorldVisible(true);
        const changed: number[] = [];
        for (let x = 0; x < cols; x++) {
          let n = 0;
          for (let y = 0; y < rows; y++) for (let c = 0; c < 3; c++) if (Math.abs(shown[(y * cols + x) * 3 + c]! - bare[(y * cols + x) * 3 + c]!) > 2) n++;
          if (n > 0) changed.push((x + 0.5) / cols);
        }
        return JSON.stringify(changed);
      }),
    ) as number[];
    const where = `${width}×${height}: ${outside[0]} to ${outside.at(-1)}`;
    expect(outside.length, where).toBeGreaterThan(60);
    expect(outside[0]!, where).toBeGreaterThan(0.25);
    expect(outside.at(-1)!, where).toBeLessThan(0.75);
  }
  expect(problems).toEqual([]);
});

test("the palette's grade shows the same on both paths: in Low's materials, and on Medium from a LUT baked once", async ({ page }) => {
  const problems = watchProblems(page);
  await page.setViewportSize(SMALL_VIEWPORT);
  await openView(page, 'paddies', 'low');
  const read = () =>
    page.evaluate(() => {
      const h = window.__windowSeat!;
      const graded = h.sampleGrid(64, 36);
      const bakes = h.gradeLut.bakes;
      h.setGradeVisible(false);
      const plain = h.sampleGrid(64, 36);
      h.setGradeVisible(true);
      return JSON.stringify({ preset: h.quality.preset, bakes, ms: h.gradeLut.bakeMs, bakesAfter: h.gradeLut.bakes, graded: [...graded], plain: [...plain] });
    });
  // Every pixel graded is the pixel ungraded put through the formula (render/post/grade.ts): but
  // for the byte each is rounded to and dithered by, and, on Low, what is blended over the graded
  // canvas (the glass, a cloud's edge), a few in a hundred.
  const expectGraded = (json: string, where: string) => {
    const { graded, plain, ...state } = JSON.parse(json) as { preset: string; bakes: number; ms: number; bakesAfter: number; graded: number[]; plain: number[] };
    const grade = createGradeUniforms(GOLDEN_HOUR);
    const off: number[] = [];
    let moved = 0;
    for (let i = 0; i < plain.length; i += 3) {
      const from = plain.slice(i, i + 3) as [number, number, number];
      const to = gradeColor(grade, { r: from[0] / 255, g: from[1] / 255, b: from[2] / 255 }, { r: 0, g: 0, b: 0 });
      const seen = graded.slice(i, i + 3) as [number, number, number];
      off.push(Math.max(Math.abs(seen[0] - to.r * 255), Math.abs(seen[1] - to.g * 255), Math.abs(seen[2] - to.b * 255)));
      moved += Math.max(...from.map((x, c) => Math.abs(x - seen[c]!)));
    }
    off.sort((a, b) => a - b);
    const detail = `${where}: ${JSON.stringify({ ...state, median: off[off.length >> 1], p90: off[Math.floor(off.length * 0.9)], moved: moved / off.length })}`;
    console.log(`grade at ${detail}`);
    expect(off[off.length >> 1], detail).toBeLessThan(2);
    expect(off[Math.floor(off.length * 0.9)], detail).toBeLessThan(4);
    expect(moved / off.length, detail).toBeGreaterThan(3);
    return state;
  };
  // Low has no final pass, so it never bakes the LUT.
  expect(expectGraded(await read(), 'Low')).toMatchObject({ preset: 'low', bakes: 0, bakesAfter: 0 });

  // Q to Medium: baked at the switch, once; then once for each other grade asked for.
  await page.evaluate(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ' })));
  const medium = expectGraded(await read(), 'Medium');
  expect(medium).toMatchObject({ preset: 'medium', bakes: 1, bakesAfter: 3 });
  expect(medium.ms).toBeLessThan(STARTUP_BAKE_BUDGET_MS);
  expect(problems).toEqual([]);
});
