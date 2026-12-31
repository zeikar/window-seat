import { expect, test, type Page } from '@playwright/test';
import {
  CROSSING_ARM_RADIUS,
  CROSSING_BARRIER_PIVOT_HEIGHT,
  CROSSING_BLINK_PERIOD_S,
  CROSSING_LAMP_HEIGHT,
  CRUISE_SPEED,
} from '../src/config';
import { CROSSING_ARM_LENGTH, CROSSING_LAMP_OFFSETS, crossingSignal } from '../src/world/crossings';
import { nextFeature } from '../src/world/line';
import { RENDER_WAIT } from './timing';
import { holdLoop, SMALL_VIEWPORT, UNGRADED, waitFrames } from './views';

// A level crossing seen from the window, frozen for the test seed: the lamps alternate red,
// half a blink period apart, and the barrier is down across the road, its post on the road's
// screen-right edge (the left of the traffic coming towards the track: #96). Where the post,
// the lamps and the arm fall on the canvas comes from the crossing's layout (world/crossings.ts)
// through the debug handle, so nothing here hard-codes a distance or a pixel.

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

/** A lit lamp: a clear, bright red. */
const isLit = ([r, g, b]: Pixel): boolean => r > 200 && g < 90 && b < 90;
/** An unlit lamp: a dark red lens, far dimmer than a lit one. */
const isUnlit = ([r, g, b]: Pixel): boolean => r < 140 && r >= g && r >= b - 20;
/**
 * The barrier's stripes: yellow (in shade, a deep yellow, about (165, 133, 94)) or black (in
 * shade, a dark blue-black, about (60, 60, 102), the sky's reflection on its paint and the sky
 * light in its shadow band (#54) lifting its blue; the lane behind, which the ground draws
 * (#96), is a lighter grey, about (108–110, 95–98, 109–110)). The black's limit of 115 keeps
 * out the brighter fields and sky, and its red under 90 keeps the lane's (108 and up) out.
 * The paint is redder than it is green, which keeps out grass in the low sun (#59), about
 * (115, 116, 55).
 */
const isStripe = ([r, g, b]: Pixel): boolean =>
  (r > 110 && r > b + 60 && g > b + 30 && r - g > 10 && r - g < 90) || (Math.max(r, g, b) < 115 && b >= r && r < 90);

test('frozen at a crossing, its lamps alternate red half a period apart and its barrier is down', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  // What is read is large enough there: a lamp is 9 px across, and the arm over 3 px thick, read at its middle.
  await page.setViewportSize(SMALL_VIEWPORT);
  const crossing = nextFeature(7, 'crossing', 0);
  expect(crossing?.kind).toBe('crossing');
  if (crossing?.kind !== 'crossing') return;
  const signal = crossingSignal(crossing.roadStart, crossing.roadEnd);

  // Freeze with the barrier (post to arm tip) a little left of the middle: half a period of
  // riding on (at the ride's speed, which holds: no station is near) carries it as far right of
  // the middle (the train travels towards frame left), still in the window, and the train is
  // passing the crossing all the while.
  const speed = CRUISE_SPEED;
  const halfPeriod = CROSSING_BLINK_PERIOD_S / 2;
  const at = (signal.postX + signal.tipX) / 2 - (halfPeriod * speed) / 2;
  // Ungraded: the arm's stripes, the lamps and the fields are told apart by their colours.
  await page.goto(`./?seed=7&freeze=${at}&${UNGRADED}`);
  await ready(page);
  // Every read draws its own frame.
  const loop = await holdLoop(page);

  // The lamps' lenses, facing the train, and points along the lowered arm.
  const lamps = () =>
    page.evaluate(
      ([points]) => points.map(([x, h, l]) => window.__windowSeat!.screenPoint(x, h, l)),
      [CROSSING_LAMP_OFFSETS.map((dx) => [signal.postX + dx, CROSSING_LAMP_HEIGHT, signal.postLateral - 0.05] as const)] as const,
    );
  /** Points along the lowered arm, `above` metres over its middle. */
  const arm = (above = 0) =>
    page.evaluate(
      ([points]) => points.map(([x, h, l]) => window.__windowSeat!.screenPoint(x, h, l)),
      [
        Array.from({ length: 9 }, (_, i) => [
          signal.pivotX + CROSSING_ARM_LENGTH * (0.1 + 0.1 * i),
          CROSSING_BARRIER_PIVOT_HEIGHT + above,
          signal.armLateral - CROSSING_ARM_RADIUS * 0.5,
        ] as const),
      ] as const,
    );
  const read = (points: { x: number; y: number }[]) =>
    page.evaluate((p) => window.__windowSeat!.readPixels(p.map((q) => [q.x, q.y] as const)), points) as Promise<Pixel[]>;

  const shown = (points: { x: number; y: number; hidden: boolean }[]) =>
    points.filter((p) => !p.hidden && p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1);
  const expectBarrierDown = async (): Promise<void> => {
    const points = shown(await arm());
    expect(points.length).toBeGreaterThanOrEqual(5);
    const pixels = await read(points);
    const stripes = pixels.filter(isStripe).length;
    expect(stripes, JSON.stringify(pixels)).toBeGreaterThanOrEqual(Math.ceil(points.length * 0.8));
    // Just above the arm is the road and the fields, not stripes: what the arm would cross if it were up.
    const over = shown(await arm(CROSSING_ARM_RADIUS + 0.25));
    expect(over.length).toBeGreaterThanOrEqual(5);
    const background = await read(over);
    expect(background.filter(isStripe), JSON.stringify(background)).toEqual([]);
  };

  // The post stands beyond the road's −x edge, which the mirrored world (the train runs towards
  // frame left) shows as the road's screen-right edge: right of both edges, nearest the −x one.
  const [post, edge0, edge1] = await page.evaluate(
    ([points]) => points.map(([x, h, l]) => window.__windowSeat!.screenPoint(x, h, l)),
    [[signal.postX, crossing.roadStart, crossing.roadEnd].map((x) => [x, CROSSING_LAMP_HEIGHT, signal.postLateral] as const)] as const,
  );
  expect(post!.x, JSON.stringify([post, edge0, edge1])).toBeGreaterThan(edge0!.x);
  expect(edge0!.x, JSON.stringify([post, edge0, edge1])).toBeGreaterThan(edge1!.x);

  const before = await lamps();
  for (const p of before) expect(p.hidden, JSON.stringify(before)).toBe(false);
  const [lit0, unlit1] = await read(before);
  expect(isLit(lit0!), JSON.stringify(lit0)).toBe(true);
  expect(isUnlit(unlit1!), JSON.stringify(unlit1)).toBe(true);
  await expectBarrierDown();
  const shot = await page.screenshot({ path: testInfo.outputPath('seed-7-crossing-lamps.png') });
  await testInfo.attach('seed-7-crossing-lamps', { body: shot, contentType: 'image/png' });

  // Half a period of ride on (stepped at the frame clock's largest dt, independent of the browser's frame rate), the
  // other lamp is lit; still frozen, it holds.
  const steps = await page.evaluate((t) => window.__windowSeat!.simulate(t, 0.1), halfPeriod);
  expect(steps.map((s) => s.state)).toEqual(['RUNNING']);
  expect(await page.evaluate(() => window.__windowSeat!.distance)).toBeCloseTo(at + halfPeriod * speed, 3);
  const after = await lamps();
  for (const p of after) expect(p.hidden, JSON.stringify(after)).toBe(false);
  expect(after[0]!.x).toBeGreaterThan(before[0]!.x);
  const [unlit0, lit1] = await read(after);
  expect(isUnlit(unlit0!), JSON.stringify(unlit0)).toBe(true);
  expect(isLit(lit1!), JSON.stringify(lit1)).toBe(true);
  await expectBarrierDown();
  await loop.goOn();
  await waitFrames(page, 2);
  expect(await read(after)).toEqual([unlit0, lit1]);
  const shot2 = await page.screenshot({ path: testInfo.outputPath('seed-7-crossing-lamps-half-period.png') });
  await testInfo.attach('seed-7-crossing-lamps-half-period', { body: shot2, contentType: 'image/png' });
  expect(errors).toEqual([]);
});
