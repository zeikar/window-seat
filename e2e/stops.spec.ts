import { expect, test, type Page } from '@playwright/test';
import {
  CRUISE_SPEED,
  STATION_BRAKE_DECEL,
  STATION_DWELL_S,
  STATION_SPACING_MAX_M,
  WINDOW_HALF_WIDTH_M,
} from '../src/config';
import { nextFeature } from '../src/world/line';
import { RENDER_WAIT } from './timing';
import { COUNTS_VIEWPORT, SMALL_VIEWPORT } from './views';

// Station stops: the ride brakes into the first station for the test seed, stands for the
// dwell and departs again. Every wait on the ride is debug-driven: `simulate` steps the real
// ride and world by a fixed dt, so nothing depends on the browser's frame rate, and nothing
// sleeps on the wall clock.

const SEED = 7;
/** Step of the simulation (s): the frame clock's dt cap. */
const DT = 0.1;
/** Simulated time from 100 m before the braking point to standing at the platform (s). */
const ARRIVAL_S = 36;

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

/** The seed's first station, and a distance 100 m before its braking point at cruise speed: asked of the world, not of a page loaded for it. */
function firstStation(): { start: number; end: number; stop: number; before: number } {
  const station = nextFeature(SEED, 'station', 0);
  if (station?.kind !== 'station') throw new Error('no station on the line');
  const { start, end, stop } = station;
  return { start, end, stop, before: stop - CRUISE_SPEED ** 2 / (2 * STATION_BRAKE_DECEL) - 100 };
}

const simulate = (page: Page, seconds: number) =>
  page.evaluate(([s, dt]) => window.__windowSeat!.simulate(s, dt), [seconds, DT] as const);

test('at the first station the ride brakes, stops with the window on the platform, then departs', async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  const station = firstStation();

  // States and distances only (the screenshot is for people): draw small.
  await page.setViewportSize(SMALL_VIEWPORT);
  await page.goto(`./?seed=${SEED}&freeze=${station.before}`);
  await ready(page);
  const start = await page.evaluate(() => {
    const h = window.__windowSeat!;
    return { state: h.rideState, distance: h.distance, speed: h.speed };
  });
  expect(start).toEqual({ state: 'RUNNING', distance: station.before, speed: CRUISE_SPEED });

  // 6 s to the braking point and about 28 s braking: stopped after about 34 s, with most of
  // the dwell still to come.
  const arrival = await simulate(page, ARRIVAL_S);
  expect(arrival.map((s) => s.state)).toEqual(['RUNNING', 'BRAKING', 'STOPPED']);
  const brakingAt = arrival[1]!.distance;
  expect(brakingAt).toBeGreaterThan(station.before + 90);
  expect(brakingAt).toBeLessThan(station.stop - 200);
  const stopped = await page.evaluate(() => {
    const h = window.__windowSeat!;
    return { state: h.rideState, distance: h.distance, speed: h.speed, nextStop: h.nextStop };
  });
  expect(stopped.state).toBe('STOPPED');
  expect(stopped.speed).toBe(0);
  expect(stopped.nextStop).toEqual({ start: station.start, end: station.end, stop: station.stop });
  // The window's centre at the platform's middle, and the whole window on the platform.
  expect(Math.abs(stopped.distance - station.stop)).toBeLessThan(1e-6);
  expect(stopped.distance - WINDOW_HALF_WIDTH_M).toBeGreaterThanOrEqual(station.start);
  expect(stopped.distance + WINDOW_HALF_WIDTH_M).toBeLessThanOrEqual(station.end);

  const shot = await page.screenshot({ path: testInfo.outputPath('seed-7-stopped.png') });
  await testInfo.attach('seed-7-stopped', { body: shot, contentType: 'image/png' });

  // Standing: the distance holds and the speed stays 0 for the dwell.
  const standing = await simulate(page, STATION_DWELL_S / 2);
  expect(standing.map((s) => s.state)).toEqual(['STOPPED']);
  expect(await page.evaluate(() => [window.__windowSeat!.distance, window.__windowSeat!.speed])).toEqual([
    stopped.distance,
    0,
  ]);

  // Then it departs, accelerates back to the target speed and runs on towards the next station.
  const departure = await simulate(page, STATION_DWELL_S / 2 + 40);
  expect(departure.map((s) => s.state)).toEqual(['STOPPED', 'DEPARTING', 'RUNNING']);
  const after = await page.evaluate(() => {
    const h = window.__windowSeat!;
    return { state: h.rideState, distance: h.distance, speed: h.speed, target: h.targetSpeed, nextStop: h.nextStop };
  });
  expect(after.state).toBe('RUNNING');
  expect(after.speed).toBe(after.target);
  expect(after.distance).toBeGreaterThan(station.end);
  expect(after.nextStop!.stop).toBeGreaterThan(station.end);
  expect(errors).toEqual([]);
});

test('fast-forwarding away from a stop resets the stop planner', async ({ page }) => {
  const station = firstStation();
  // On Low, and small, as nothing is looked at: the planner is the same on every preset.
  await page.setViewportSize(COUNTS_VIEWPORT);
  await page.goto(`./?seed=${SEED}&freeze=${station.before}&quality=low`);
  await ready(page);
  await simulate(page, ARRIVAL_S);
  expect(await page.evaluate(() => window.__windowSeat!.rideState)).toBe('STOPPED');
  await page.evaluate(() => window.__windowSeat!.fastForward(1000, 100));
  const jumped = await page.evaluate(() => {
    const h = window.__windowSeat!;
    return { state: h.rideState, nextStop: h.nextStop, distance: h.distance };
  });
  // It departs again from the new distance, and plans the first stop beyond it.
  expect(jumped.state).toBe('DEPARTING');
  expect(jumped.nextStop).toBeNull();
  await simulate(page, DT);
  const planned = await page.evaluate(() => window.__windowSeat!.nextStop);
  expect(planned!.stop).toBeGreaterThan(jumped.distance);
  expect(planned!.stop - jumped.distance).toBeLessThan(STATION_SPACING_MAX_M);
});

test('the Wake Lock stays held while the train stands at a station', async ({ page }) => {
  const errors = collectErrors(page);
  // A stubbed Wake Lock that records requests and releases.
  await page.addInitScript(() => {
    const log: string[] = [];
    (window as unknown as { __wakeLog: string[] }).__wakeLog = log;
    const wakeLock = {
      request(type: string) {
        log.push(`request:${type}`);
        const sentinel = Object.assign(new EventTarget(), {
          type,
          released: false,
          release() {
            log.push('release');
            sentinel.released = true;
            return Promise.resolve();
          },
        });
        return Promise.resolve(sentinel);
      },
    };
    Object.defineProperty(Navigator.prototype, 'wakeLock', { configurable: true, get: () => wakeLock });
  });
  const wakeLog = () => page.evaluate(() => (window as unknown as { __wakeLog: string[] }).__wakeLog);

  const station = firstStation();
  // Nothing is looked at.
  await page.setViewportSize(COUNTS_VIEWPORT);
  await page.goto(`./?seed=${SEED}&freeze=${station.before}`);
  await ready(page);
  await expect.poll(wakeLog).toEqual(['request:screen']);

  await simulate(page, ARRIVAL_S);
  expect(await page.evaluate(() => [window.__windowSeat!.rideState, window.__windowSeat!.paused])).toEqual([
    'STOPPED',
    false,
  ]);
  // A few more frames drawn while stopped: the lock is still held, never released.
  const frames = await page.evaluate(() => window.__windowSeat!.frames);
  await expect.poll(() => page.evaluate(() => window.__windowSeat!.frames), RENDER_WAIT).toBeGreaterThan(frames + 3);
  expect(await page.evaluate(() => window.__windowSeat!.rideState)).toBe('STOPPED');
  expect(await wakeLog()).toEqual(['request:screen']);
  expect(errors).toEqual([]);
});
