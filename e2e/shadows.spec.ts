import { expect, test, type Page } from '@playwright/test';
import { Vector3 } from 'three';
import { CHUNK_LENGTH, MIDDLE_BAND_MAX, TRAVEL_SCREEN_X } from '../src/config';
import { GOLDEN_HOUR } from '../src/palette';
import { sunDirection } from '../src/render/toon';
import { generateChunk } from '../src/world/generate';
import { landUseAt } from '../src/world/landuse';
import type { House } from '../src/world/villages';
import { REFERENCE_SEED, REFERENCE_VIEWS } from './budgets';
import { openView, SMALL_VIEWPORT, stopLoop, watchProblems } from './views';

// The sun's cast shadows (#55) at Medium, frozen in the village reference view, found through
// the line's own description (no hard-coded pixels): the ground a house shades, seen from the
// window, is in the shadow band (darker and bluer than the nearest lit ground of the same surface); with
// the cast shadows off, or the houses hidden, the same pixel is lit; and moving the sun
// (`setSunElevation`) moves the shadow with it.

test.use({ viewport: SMALL_VIEWPORT });

type Pixel = [number, number, number];
/** A whole frame's sRGB bytes, `r, g, b` pixel by pixel from the top left. */
type Frame = readonly number[];
/** The same frozen frame with the cast shadows on and off, and with the houses (and their outlines) hidden. */
type Frames = { on: Frame; off: Frame; unhoused: Frame };
type Point = { x: number; y: number };
/** A point on the ground: metres along the line, and out from the track. */
type Ground = { at: number; lateral: number };

const luma = (p: Pixel): number => p[0] * 0.3 + p[1] * 0.59 + p[2] * 0.11;
/** Blue's share of the colour: the shadow band is lit by the sky, through the palette's shadow tint. */
const blueness = (p: Pixel): number => p[2] / Math.max(1, p[0] + p[1] + p[2]);
/** Two reads of a pixel alike, but for rounding (a frozen frame redraws byte for byte). */
const same = (a: Pixel, b: Pixel): boolean => a.every((v, i) => Math.abs(v - b[i]!) <= 2);

/** Out of the window, below the houses' bases' horizon and above the fence, clear of the grab poles and the mullion. */
function onOpenGround(p: Point): boolean {
  if (p.x < 0.06 || p.x > 0.94 || p.y < 0.47 || p.y > 0.6) return false;
  return [0.36, 0.64, 0.905].every((post) => Math.abs(p.x - post) > 0.03);
}

/** The village view's houses, nearest first, and where the frozen ride stands. */
function villageHouses(): { distance: number; houses: (House & { at: number })[] } {
  const distance = REFERENCE_VIEWS.village.freeze;
  const houses: (House & { at: number })[] = [];
  for (let k = Math.floor((distance - MIDDLE_BAND_MAX) / CHUNK_LENGTH); k * CHUNK_LENGTH < distance + MIDDLE_BAND_MAX; k++) {
    const chunk = generateChunk(REFERENCE_SEED, k);
    for (const h of chunk.middle.houses) houses.push({ ...h, at: chunk.start + h.x });
  }
  return { distance, houses: houses.sort((a, b) => a.lateral - b.lateral) };
}

/**
 * Where a house's shadow falls for a sun elevation, on the ground: the house's centre a fraction
 * of the way up its ridge (inside its walls and roof whatever its shape or turn, for 0.6 to 0.9)
 * projected down along the sunlight. The world's z is −lateral, and its x runs the line's way
 * times TRAVEL_SCREEN_X (the line runs towards frame left).
 */
function shadowOnGround(house: House & { at: number }, elevationDeg: number, up = 0.6): Ground {
  const s = sunDirection({ sunAzimuthDeg: GOLDEN_HOUR.sunAzimuthDeg, sunElevationDeg: elevationDeg }, new Vector3());
  const h = house.height * up;
  return { at: house.at - TRAVEL_SCREEN_X * (s.x / s.y) * h, lateral: house.lateral + (s.z / s.y) * h };
}

/** Where ground points (metres along the line, lateral) fall in the frame, and whether the carriage hides them. */
const screenPoints = (page: Page, ground: readonly Ground[]) =>
  page.evaluate((pts) => pts.map(([d, l]) => window.__windowSeat!.screenPoint(d!, 0, l!)), ground.map((g) => [g.at, g.lateral]));
/**
 * Pixels either side of a point that its read takes in: the mean of a square 2·BLOCK + 1 a
 * side, about half a metre of ground at the village's shadows, well inside a house's shadow.
 */
const BLOCK = 4;
/**
 * Each point's colour: the mean over the pixels round it, so grass reads at its clumps' scale.
 * One pixel of it is a single blade or the ground between, whichever the clumps' grid puts
 * there, and a blade's shadow band is darker or lighter than the ground's by its own shading:
 * a single pixel's darkening ran from 5 to 14 in luma where the mean's is 9 to 10 (#96's land
 * use moved the grid under one house's shadow).
 */
function pixelsAt(frame: Frame, points: readonly Point[], by = BLOCK): Pixel[] {
  const { width, height } = SMALL_VIEWPORT;
  const clamp = (v: number, size: number): number => Math.min(Math.max(v, 0), size - 1);
  return points.map((p) => {
    const [cx, cy] = [Math.floor(p.x * width), Math.floor(p.y * height)];
    const sum: Pixel = [0, 0, 0];
    for (let y = cy - by; y <= cy + by; y++) {
      for (let x = cx - by; x <= cx + by; x++) {
        const i = (clamp(y, height) * width + clamp(x, width)) * 3;
        for (const c of [0, 1, 2] as const) sum[c] += frame[i + c]!;
      }
    }
    return sum.map((v) => Math.round(v / (2 * by + 1) ** 2)) as Pixel;
  });
}

/** The ground in each house's shadow that the window shows: its place on the ground and in the frame. */
async function shadedGround(page: Page, elevationDeg: number, up = 0.6): Promise<{ house: House & { at: number }; ground: Ground; point: Point }[]> {
  const houses = villageHouses().houses;
  const ground = houses.map((h) => shadowOnGround(h, elevationDeg, up));
  const points = await screenPoints(page, ground);
  return houses
    .map((house, i) => ({ house, ground: ground[i]!, point: { x: points[i]!.x, y: points[i]!.y }, hidden: points[i]!.hidden }))
    .filter((s) => s.ground.lateral > 8 && !s.hidden && onOpenGround(s.point))
    .map(({ house, ground: g, point }) => ({ house, ground: g, point }));
}

/**
 * The frame with the cast shadows on and off, and with the houses hidden; shadows and houses back
 * afterwards. Drawn once each and read whole: a frame here takes SwiftShader seconds on a slow
 * runner, so everything a test asks of it comes from the one read.
 */
async function readFrames(page: Page): Promise<Frames> {
  // As one string: Playwright copies an array out of the page an element at a time, seconds for a frame's.
  const read = async (): Promise<Frame> =>
    JSON.parse(await page.evaluate(([w, h]) => JSON.stringify(window.__windowSeat!.sampleGrid(w, h)), [SMALL_VIEWPORT.width, SMALL_VIEWPORT.height] as const)) as number[];
  const on = await read();
  await page.evaluate(() => window.__windowSeat!.setSunShadows(false));
  const off = await read();
  await page.evaluate(() => window.__windowSeat!.setSunShadows(true));
  expect(await page.evaluate(() => window.__windowSeat!.setMeshesVisible('houses-', false))).toBeGreaterThan(0);
  const unhoused = await read();
  await page.evaluate(() => window.__windowSeat!.setMeshesVisible('houses-', true));
  return { on, off, unhoused };
}

/** Each point's colour in each of the frames. */
const onOffUnhoused = (frames: Frames, points: readonly Point[], by = BLOCK): { on: Pixel[]; off: Pixel[]; unhoused: Pixel[] } => ({
  on: pixelsAt(frames.on, points, by),
  off: pixelsAt(frames.off, points, by),
  unhoused: pixelsAt(frames.unhoused, points, by),
});

/**
 * The surface the ground is at a point: a lot's yard or its garden (#98), the land use's parcel,
 * road or ditch there, each its own (a parcel's colour is its own shade), or the near band's
 * grass. A house's shadow is compared with lit ground of the same surface.
 */
function surfaceAt({ at, lateral }: Ground): string {
  const item = landUseAt(REFERENCE_SEED, at, lateral);
  if (!item) return 'grass';
  if (!('lot' in item) || !item.lot) return `${item.kind} ${item.id}`;
  const { yard } = item.lot;
  const inYard = yard && at >= yard.x0 && at < yard.x1 && lateral >= yard.lateral0 && lateral < yard.lateral1;
  return `${inYard ? 'yard' : 'garden'} ${item.id}`;
}
/** Whether the ground is one surface for `by` m all round a point, so its pixels read that alone. */
const evenGround = (g: Ground, by = 0.6): boolean =>
  [-by, by].every((d) => surfaceAt({ at: g.at + d, lateral: g.lateral }) === surfaceAt(g) && surfaceAt({ at: g.at, lateral: g.lateral + d }) === surfaceAt(g));

/** A lit ground point: where it is in the frame, and its colour. */
type Lit = { point: Point; pixel: Pixel };

/**
 * The nearest lit ground to each shaded ground point, of the same surface, or null: on a grid
 * over the ground along the line (past the end of a low sun's long shadow) and across it, an
 * open-window point that neither the cast shadows nor the houses change. A hamlet's houses stand
 * close along their lanes (#98), so level with one's shadow the ground is often another's; the
 * ground is flat, so lit by the sun alike a few metres nearer or further out. The grid is fine:
 * little of that ground is wholly lit, and on a 1.5 m one the best match lay half in a shadow's edge.
 */
async function litGround(page: Page, frames: Frames, shaded: readonly Ground[]): Promise<(Lit | null)[]> {
  const STEP = 0.5;
  const away = (a: Ground, b: Ground): number => Math.hypot(a.at - b.at, a.lateral - b.lateral);
  const grid = new Map<string, Ground>();
  for (const s of shaded) {
    for (let k = -90; k <= 90; k++) {
      for (let l = -18; l <= 18; l++) {
        const g = { at: (Math.round(s.at / STEP) + k) * STEP, lateral: (Math.round(s.lateral / STEP) + l) * STEP };
        if (surfaceAt(g) === surfaceAt(s) && evenGround(g)) grid.set(`${g.at} ${g.lateral}`, g);
      }
    }
  }
  const ground = [...grid.values()];
  const shown = (await screenPoints(page, ground)).flatMap((p, i) => (!p.hidden && onOpenGround(p) ? [{ ground: ground[i]!, point: { x: p.x, y: p.y } }] : []));
  const lit = (points: readonly Point[], by: number): (Pixel | null)[] => {
    const { on, off, unhoused } = onOffUnhoused(frames, points, by);
    return on.map((pixel, i) => (same(pixel, off[i]!) && same(pixel, unhoused[i]!) ? pixel : null));
  };
  // All of it a pixel each, then the mean round the nearest that pass to each shaded point: a good many,
  // as what stands in the yards (#222) is in the houses' own mesh, and covers or shades some of it.
  const single = lit(shown.map((s) => s.point), 0);
  const open = shown.filter((_, i) => single[i]);
  const nearest = shaded.map((s) =>
    open
      .filter((o) => surfaceAt(o.ground) === surfaceAt(s))
      .sort((a, b) => away(a.ground, s) - away(b.ground, s))
      .slice(0, 96)
      .map((o) => o.point),
  );
  const means = lit(nearest.flat(), BLOCK);
  let read = 0;
  return nearest.map((points) => {
    const pixels = means.slice(read, (read += points.length));
    const i = pixels.findIndex((p) => p !== null);
    return i < 0 ? null : { point: points[i]!, pixel: pixels[i]! };
  });
}

/**
 * Hide what else stands among the houses, and its shadows: the hamlets' garden trees and the
 * orchards and groves among them (#97), which shade most of the ground between the houses at
 * golden hour, leaving no lit ground beside a house's shadow, and the lots' block walls and hedges
 * (#99), which stand in front of the yards a house's shadow falls on, so its pixels would read a
 * wall's face. Only the houses cast then.
 */
async function hideAllButHouses(page: Page): Promise<void> {
  for (const name of ['trees-', 'hamlet-boundaries']) {
    expect(await page.evaluate((prefix) => window.__windowSeat!.setMeshesVisible(prefix, false), name), name).toBeGreaterThan(0);
  }
}

test.describe('sun shadows at ?quality=medium, frozen in the village', () => {
  test('a house shades the ground in the shadow band; with cast shadows off, or the houses hidden, the same pixel is lit', async ({ page }) => {
    const problems = watchProblems(page);
    await openView(page, 'village', 'medium');
    // Each frame read below draws itself.
    await stopLoop(page);
    expect(await page.evaluate(() => window.__windowSeat!.sun?.cascades.length)).toBe(1);
    await hideAllButHouses(page);
    // The ground's own colours: the haze (#53) between the eye and it is another colour towards
    // the sun, where a shadow and the lit ground it is compared with stand apart.
    await page.evaluate(() => window.__windowSeat!.setHazeVisible(false));

    // Along each house's shadow, from its walls' to its ridge's: its far end is what reaches past
    // the yards that the houses beside it shade too.
    const candidates: Awaited<ReturnType<typeof shadedGround>> = [];
    for (const up of [0.6, 0.7, 0.8, 0.9]) candidates.push(...(await shadedGround(page, GOLDEN_HOUR.sunElevationDeg, up)));
    const frames = await readFrames(page);
    const reads = onOffUnhoused(frames, candidates.map((s) => s.point));
    // Open ground where the shadow falls: no nearer house in front of it (with the shadows off it
    // reads as with the houses hidden), and no other caster's shadow (a tree's) there.
    const shaded = candidates
      .map((s, i) => ({ ...s, on: reads.on[i]!, off: reads.off[i]!, unhoused: reads.unhoused[i]! }))
      .filter((s) => evenGround(s.ground) && same(s.unhoused, s.off));
    expect(shaded.length, `houses whose shadow falls on open ground in view: ${JSON.stringify(candidates)}`).toBeGreaterThanOrEqual(1);

    const beside = await litGround(page, frames, shaded.map((s) => s.ground));
    let checked = 0;
    for (const [i, s] of shaded.entries()) {
      const where = `house at ${s.house.at.toFixed(1)} m, ${s.house.lateral.toFixed(1)} m out, ${s.house.height.toFixed(1)} m high; frame point ${JSON.stringify(s.point)}`;
      const lit = beside[i];
      if (!lit) continue;
      // In the shadow band: darker and bluer than the lit ground beside it.
      expect(luma(s.on), `${where}: darker than the lit ground ${JSON.stringify(lit)}, read ${s.on}`).toBeLessThan(luma(lit.pixel) - 8);
      expect(blueness(s.on), `${where}: bluer than the lit ground ${JSON.stringify(lit)}, read ${s.on}`).toBeGreaterThan(blueness(lit.pixel) + 0.02);
      // Lit with the cast shadows off, and with the houses hidden: their shadow it was.
      for (const [name, read] of [['cast shadows off', s.off], ['houses hidden', s.unhoused]] as const) {
        expect(luma(read), `${where}: ${name}, read ${read} against ${s.on}`).toBeGreaterThan(luma(s.on) + 8);
        expect(blueness(read), `${where}: ${name}, read ${read} against ${s.on}`).toBeLessThan(blueness(s.on) - 0.02);
      }
      checked++;
    }
    expect(checked, 'shaded points with lit ground beside them').toBeGreaterThanOrEqual(1);
    expect(problems).toEqual([]);
  });

  test('setSunElevation moves the shadows: a higher sun lights the ground the low sun shaded, and shades the ground its own shadow falls on', async ({ page }) => {
    const problems = watchProblems(page);
    await openView(page, 'village', 'medium');
    // Each frame read below draws itself.
    await stopLoop(page);
    await hideAllButHouses(page);
    const shadedBy = async (frames: Frames, elevationDeg: number, up: number) => {
      const candidates = await shadedGround(page, elevationDeg, up);
      const { on, off, unhoused } = onOffUnhoused(frames, candidates.map((s) => s.point));
      // Shaded by a house alone: no other caster's shadow (a tree's) falls there too.
      return candidates.filter((s, i) => evenGround(s.ground) && luma(on[i]!) < luma(off[i]!) - 8 && same(unhoused[i]!, off[i]!));
    };
    // The golden-hour sun's shadows of the houses' upper parts, at their far ends.
    const low = await shadedBy(await readFrames(page), GOLDEN_HOUR.sunElevationDeg, 0.85);
    expect(low.length, 'ground the golden-hour sun\'s house shadows fall on').toBeGreaterThanOrEqual(1);

    // High enough that no house's shadow reaches as far as at 12° (the ridge's reaches 2.7 of its
    // height along the line, the 12° points 3.4), low enough that the shadows still fall clear of
    // the walls.
    const high = 18;
    await page.evaluate((deg) => window.__windowSeat!.setSunElevation(deg), high);
    expect(await page.evaluate(() => window.__windowSeat!.sun?.elevationDeg)).toBe(high);
    // The low sun's long shadows reach further than the high sun's: where they fell is lit now.
    const risen = await readFrames(page);
    const after = onOffUnhoused(risen, low.map((s) => s.point));
    low.forEach((s, i) => {
      expect(same(after.on[i]!, after.off[i]!), `${JSON.stringify(s.point)}: lit at ${high}°, read ${after.on[i]} against ${after.off[i]}`).toBe(true);
    });
    // And the high sun's own, shorter shadows fall on the ground nearer each house.
    const nearer = [...(await shadedBy(risen, high, 0.6)), ...(await shadedBy(risen, high, 0.85))];
    expect(nearer.length, `ground the houses shade at ${high}°`).toBeGreaterThanOrEqual(1);
    expect(problems).toEqual([]);
  });
});
