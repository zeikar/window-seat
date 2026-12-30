import { expect, test, type Page } from '@playwright/test';
import {
  CRUISE_SPEED,
  OPENING_DWELL_S,
  OPENING_STOP_BY_S,
  OPENING_STRETCH_M,
  STATION_BRAKE_DECEL,
  STATION_DEPART_ACCEL,
  STATION_DWELL_S,
  WINDOW_HALF_WIDTH_M,
} from '../src/config';
import type { SimulatedState } from '../src/debug';
import { biomeWeights } from '../src/world/biomes';
import { nextFeature } from '../src/world/line';
import { RENDER_WAIT } from './timing';
import { SMALL_VIEWPORT } from './views';

// The line's layout through the debug handle: features and biomes for the test seed, found
// without hard-coded distances; a frozen view at a crossing; and the first five minutes of the
// ride from where the page opens it, stepped by the debug handle's simulation (so no wait depends on the frame rate).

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

test('the debug handle finds the next feature of each kind and the biome mix for the seed', async ({ page }) => {
  await page.goto('./?seed=7&freeze=0');
  await ready(page);
  const layout = await page.evaluate(() => {
    const h = window.__windowSeat!;
    return {
      crossing: h.nextFeature('crossing', 0),
      tunnel: h.nextFeature('tunnel', 0),
      station: h.nextFeature('station', 0),
      atStart: h.biomeAt(0),
    };
  });
  const { crossing, tunnel, station, atStart } = layout;
  expect(crossing?.kind).toBe('crossing');
  // The page's line is the generator's, which the tests may so ask themselves.
  expect(crossing).toEqual(nextFeature(7, 'crossing', 0));
  expect(station).toEqual(nextFeature(7, 'station', 0));
  expect(atStart).toEqual(biomeWeights(7, 0));
  expect(tunnel?.kind).toBe('tunnel');
  expect(station?.kind).toBe('station');
  // The opening: a crossing, then a tunnel, then the first stop, all within the opening stretch.
  expect(crossing!.start).toBeGreaterThan(0);
  expect(tunnel!.start).toBeGreaterThan(crossing!.end);
  expect(station!.start).toBeGreaterThan(tunnel!.end);
  const stop = station!.kind === 'station' ? station!.stop : Number.NaN;
  expect(stop).toBeGreaterThan(station!.start);
  expect(stop).toBeLessThan(OPENING_STRETCH_M);
  const sum = Object.values(atStart).reduce((a, b) => a + b, 0);
  expect(sum).toBeCloseTo(1, 9);
  expect(await page.evaluate((d) => window.__windowSeat!.biomeAt(d).village, stop)).toBe(1);
  // Asking again gives the same answer, and an unknown kind is refused.
  expect(await page.evaluate(() => window.__windowSeat!.nextFeature('crossing', 0))).toEqual(crossing);
  const refused = await page.evaluate(() => {
    try {
      window.__windowSeat!.nextFeature('castle' as never, 0);
      return null;
    } catch (e) {
      return e instanceof RangeError ? 'RangeError' : String(e);
    }
  });
  expect(refused).toBe('RangeError');
});

test('frozen at a crossing, the view draws and no near pole stands on the road', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  const crossing = nextFeature(7, 'crossing', 0);
  expect(crossing?.kind).toBe('crossing');
  const centre = (crossing!.start + crossing!.end) / 2;

  // Where the poles stand is a share of the canvas, the same at any size of the shape (the screenshot is for people).
  await page.setViewportSize(SMALL_VIEWPORT);
  await page.goto(`./?seed=7&freeze=${centre}`);
  await ready(page);
  expect(await page.evaluate(() => window.__windowSeat!.distance)).toBe(centre);
  // The road runs straight out of the window, across the middle of the view (its edges about
  // 0.06 of the width either side at the poles' depth). The poles either side stand clear of
  // the whole crossing (about 0.15 either side at 1280 × 720), and the line of poles carries on.
  const poles = await page.evaluate(() => window.__windowSeat!.nearPoles(2));
  expect(poles.length, JSON.stringify(poles)).toBeGreaterThan(0);
  for (const p of poles) expect(Math.abs(p.x - 0.5), JSON.stringify(poles)).toBeGreaterThan(0.1);

  const shot = await page.screenshot({ path: testInfo.outputPath('seed-7-crossing.png') });
  await testInfo.attach('seed-7-crossing', { body: shot, contentType: 'image/png' });
  expect(errors).toEqual([]);
});

test('from load, the first five minutes pass a crossing, a tunnel and a village and stop at a station, the window on the platform', async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  // States and distances only (the screenshots are for people): draw small, so the frames
  // drawn between the legs stay cheap on SwiftShader.
  await page.setViewportSize(SMALL_VIEWPORT);
  // An ordinary ride, not a frozen one, from where the page opens it. After its first few frames the page's own
  // loop is held (e2e/views.ts, stopLoop), once the frame under way is over: from there only the simulation goes on.
  await page.addInitScript(() => {
    const hold = (): void => {
      if ((window.__windowSeat?.frames ?? 0) <= 2) return void requestAnimationFrame(hold);
      const next = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = () => 0;
      next(() => next(() => Object.assign(window, { __held: true })));
    };
    requestAnimationFrame(hold);
  });
  // Its hour is held too: as the day passed, each simulated step would paint a new sky that nobody sees, 45 s of them.
  await page.goto('./?seed=7&time=golden');
  await expect.poll(() => page.evaluate(() => '__held' in window), RENDER_WAIT).toBe(true);
  const now = () =>
    page.evaluate(() => {
      const h = window.__windowSeat!;
      return { state: h.rideState, distance: h.distance, speed: h.speed };
    });
  // Standing at a station, its opening dwell hardly begun.
  const opening = await now();
  const dwell = await page.evaluate(() => window.__windowSeat!.dwellRemaining);
  expect(opening).toMatchObject({ state: 'STOPPED', speed: 0 });
  expect(dwell).toBeGreaterThan(OPENING_DWELL_S - 1);

  // The line ahead, from the debug handle: the first crossing, tunnel and station beyond the opening one, and
  // the first stretch of coast after that.
  const line = await page.evaluate((from) => {
    const h = window.__windowSeat!;
    const station = h.nextFeature('station', from);
    let coastStart = Number.NaN;
    let coastEnd = Number.NaN;
    for (let d = station?.end ?? 0; d < 6000; d += 10) {
      const coast = h.biomeAt(d).coast === 1;
      if (coast && Number.isNaN(coastStart)) coastStart = d;
      if (!coast && !Number.isNaN(coastStart)) {
        coastEnd = d;
        break;
      }
    }
    return { crossing: h.nextFeature('crossing', from), tunnel: h.nextFeature('tunnel', from), station, coastStart, coastEnd };
  }, opening.distance);
  const { crossing, tunnel, station } = line;
  expect(crossing?.kind).toBe('crossing');
  expect(tunnel?.kind).toBe('tunnel');
  expect(station?.kind).toBe('station');
  const stop = station!.kind === 'station' ? station!.stop : Number.NaN;
  expect(line.coastEnd).toBeGreaterThan(line.coastStart);

  // The whole ride is OPENING_STOP_BY_S (300 s) of simulated time, in legs that end where there
  // is something to look at, stepped at the frame clock's dt cap. Each leg's state changes are kept, on the ride's clock.
  let elapsed = OPENING_DWELL_S - dwell;
  const changes: SimulatedState[] = [];
  const ride = async (seconds: number, shot?: string): Promise<SimulatedState[]> => {
    expect(seconds).toBeGreaterThan(0);
    const leg = await page.evaluate((s) => window.__windowSeat!.simulate(s, 0.1, false), seconds);
    // The first entry is the state the leg started in, already kept.
    changes.push(...leg.slice(changes.length === 0 ? 0 : 1).map((c) => ({ ...c, time: elapsed + c.time })));
    elapsed += seconds;
    // A read back draws the stepped state and waits for the GPU to finish it.
    await page.evaluate(() => window.__windowSeat!.readPixel(0.5, 0.5));
    if (shot) {
      const image = await page.screenshot({ path: testInfo.outputPath(`${shot}.png`) });
      await testInfo.attach(shot, { body: image, contentType: 'image/png' });
    }
    return leg;
  };
  /** Seconds to run at cruise speed from the current distance to `to`. */
  const cruiseTo = async (to: number) => (to - (await now()).distance) / CRUISE_SPEED;

  // Away from the station, up to cruise speed.
  const away = await ride(dwell + CRUISE_SPEED / STATION_DEPART_ACCEL + 1);
  expect(away.map((c) => c.state)).toEqual(['STOPPED', 'DEPARTING', 'RUNNING']);
  expect((await now()).speed).toBe(CRUISE_SPEED);

  // On the level crossing, running at cruise speed.
  const crossingMiddle = (crossing!.start + crossing!.end) / 2;
  await ride(await cruiseTo(crossingMiddle), 'line-seed-7-crossing');
  const atCrossing = await now();
  expect(atCrossing.state).toBe('RUNNING');
  expect(atCrossing.distance).toBeCloseTo(crossingMiddle, 3);

  // Deep in the tunnel.
  const tunnelMiddle = (tunnel!.start + tunnel!.end) / 2;
  await ride(await cruiseTo(tunnelMiddle), 'line-seed-7-tunnel');
  const inTunnel = await now();
  expect(inTunnel.state).toBe('RUNNING');
  expect(inTunnel.distance).toBeCloseTo(tunnelMiddle, 3);

  // Into the village and the station: braking from where the braking distance at cruise speed
  // is left to the stop, taking CRUISE_SPEED / STATION_BRAKE_DECEL to stop, then halfway
  // through the dwell.
  const brakingPoint = stop - CRUISE_SPEED ** 2 / (2 * STATION_BRAKE_DECEL);
  const arrival = await ride(
    (await cruiseTo(brakingPoint)) + CRUISE_SPEED / STATION_BRAKE_DECEL + STATION_DWELL_S / 2,
    'line-seed-7-station-stop',
  );
  expect(arrival.map((c) => c.state)).toEqual(['RUNNING', 'BRAKING', 'STOPPED']);
  const stopped = await now();
  expect(stopped.state).toBe('STOPPED');
  expect(stopped.speed).toBe(0);
  // The window's centre at the platform's middle, and the whole window on the platform.
  expect(Math.abs(stopped.distance - stop)).toBeLessThan(1e-6);
  expect(stopped.distance - WINDOW_HALF_WIDTH_M).toBeGreaterThanOrEqual(station!.start);
  expect(stopped.distance + WINDOW_HALF_WIDTH_M).toBeLessThanOrEqual(station!.end);
  // The station stands in a village: the ride came through the village to reach it.
  const village = await page.evaluate(
    ([a, b]) => [window.__windowSeat!.biomeAt(a).village, window.__windowSeat!.biomeAt(b).village],
    [station!.start, stopped.distance] as const,
  );
  expect(village).toEqual([1, 1]);

  // Out of the station again, back up to cruise speed.
  const departure = await ride(STATION_DWELL_S / 2 + CRUISE_SPEED / STATION_DEPART_ACCEL + 2);
  expect(departure.map((c) => c.state)).toEqual(['STOPPED', 'DEPARTING', 'RUNNING']);
  expect((await now()).speed).toBe(CRUISE_SPEED);

  // On to the end of the five minutes.
  const rest = OPENING_STOP_BY_S - elapsed;
  expect(rest).toBeGreaterThan(0);
  await ride(rest);
  expect(elapsed).toBeCloseTo(OPENING_STOP_BY_S, 9);

  // In order: the crossing and the tunnel passed, then the stop in the village, all inside the
  // five minutes with room for the dwell, and then running on again.
  expect(changes.map((c) => c.state)).toEqual(['STOPPED', 'DEPARTING', 'RUNNING', 'BRAKING', 'STOPPED', 'DEPARTING', 'RUNNING']);
  const stoppedAt = changes[4]!;
  expect(stoppedAt.time + STATION_DWELL_S).toBeLessThanOrEqual(OPENING_STOP_BY_S);
  expect(crossing!.end).toBeLessThan(stoppedAt.distance);
  expect(tunnel!.end).toBeLessThan(stoppedAt.distance);
  expect((await now()).state).toBe('RUNNING');

  // And along the coast, which seed 7 comes to next.
  await ride(await cruiseTo((line.coastStart + line.coastEnd) / 2), 'line-seed-7-coast');
  const onCoast = await now();
  expect(onCoast.state).toBe('RUNNING');
  expect(await page.evaluate((d) => window.__windowSeat!.biomeAt(d).coast, onCoast.distance)).toBe(1);
  expect(errors).toEqual([]);
});
