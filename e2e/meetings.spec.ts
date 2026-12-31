import { expect, test, type Page } from '@playwright/test';
import { MEETING, OTHER_TRAIN_M, STATION_DWELL_S } from '../src/config';
import { REFERENCE_SEED } from '../src/referenceViews';
import type { QualityPreset } from '../src/render/quality';
import { nextStop } from '../src/world/line';
import { meetingAt, type Meeting, type MeetingKind } from '../src/world/meetings';
import { MEETING_TRIANGLES, MEETING_WORST_M } from './budgets';
import { RENDER_WAIT } from './timing';
import { drawFrozen, expectFrozenFramesIdentical, expectWithinBudget, openView, SMALL_VIEWPORT, stopLoop, watchProblems } from './views';

// Another train at a passing loop (#177), as the page draws it: that it comes, and leaves nothing behind, and what a
// frame with one costs. Where it is when, is src/world/meetings.test.ts's.

test.use({ viewport: SMALL_VIEWPORT });

/** The first station on the line with a meeting of a kind. */
function first(kind: MeetingKind): { stop: number; meeting: Meeting } {
  for (let at = 0; ; ) {
    const station = nextStop(REFERENCE_SEED, at);
    at = station.stop;
    const meeting = meetingAt(REFERENCE_SEED, station);
    if (meeting?.kind === kind) return { stop: station.stop, meeting };
  }
}

/** Open the ride before a station and step it to its stop, `stood` seconds into it. */
async function standAt(page: Page, stop: number, stood: number, query = ''): Promise<void> {
  await page.goto(`./?seed=${REFERENCE_SEED}&freeze=${stop - 260}${query}`);
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 2, null, RENDER_WAIT);
  await page.evaluate(
    ([dwell, until]) => {
      const h = window.__windowSeat!;
      for (let i = 0; i < 100 && h.rideState !== 'STOPPED'; i++) h.simulate(1, 0.1, false);
      h.simulate(until - (dwell - h.dwellRemaining), 0.05, false);
    },
    [STATION_DWELL_S, stood] as const,
  );
}

/** The frame as it is, and as it is without a trace of the other train: whether they are the same, and where it is. */
const traces = (page: Page) =>
  page.evaluate(() => {
    const h = window.__windowSeat!;
    const [at, shown] = [h.otherTrain, JSON.stringify(h.frameDigest())];
    const meshes = h.setMeshesVisible('other-train', false);
    const same = shown === JSON.stringify(h.frameDigest());
    h.setMeshesVisible('other-train', true);
    return { ...at, meshes, same };
  });

test('a train that waits at the loop is there as we stop, and leaves nothing behind it', async ({ page }) => {
  const problems = watchProblems(page);
  const { stop, meeting } = first('waits');
  await standAt(page, stop, 1);
  const waiting = await traces(page);
  expect(waiting.kind).toBe('waits');
  expect(waiting.ahead).toBeCloseTo(MEETING.rest.waits, 6);
  expect(waiting.meshes).toBeGreaterThanOrEqual(3);
  expect(waiting.same).toBe(false);
  // Pulled away: its tail is past the window, and the frame is the platform's alone.
  await page.evaluate((s) => window.__windowSeat!.simulate(s, 0.05, false), meeting.at + 11 - 1);
  const gone = await traces(page);
  expect(gone.ahead === null || gone.ahead + OTHER_TRAIN_M < -10).toBe(true);
  expect(gone.same).toBe(true);
  expect(problems).toEqual([]);
  await stopLoop(page);
});

test('a train runs through while we stand; under reduced motion it comes in and stops instead', async ({ page }) => {
  const problems = watchProblems(page);
  const { stop, meeting } = first('through');
  await standAt(page, stop, meeting.at + 1);
  const running = await traces(page);
  expect(running.kind).toBe('through');
  expect(running.ahead).toBeCloseTo(-meeting.speed, 0);
  expect(running.same).toBe(false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await standAt(page, stop, STATION_DWELL_S - 1);
  const standing = await traces(page);
  expect(standing.kind).toBe('stops');
  expect(standing.ahead).toBeCloseTo(MEETING.rest.stops, 6);
  expect(standing.same).toBe(false);
  expect(problems).toEqual([]);
  await stopLoop(page);
});

for (const preset of ['low', 'medium', 'high', 'ultra'] satisfies QualityPreset[]) {
  test(`${preset}: a frame with a train before the window stays within its own budget, and adds no program or texture`, async ({ page }) => {
    if (preset === 'ultra') test.setTimeout(120_000);
    const problems = watchProblems(page);
    await openView(page, 'facing', preset);
    const before = await page.evaluate(() => window.__windowSeat!.renderInfo);
    await page.evaluate((ahead) => window.__windowSeat!.placeOtherTrain(ahead), MEETING_WORST_M);
    const drawn = await drawFrozen(page);
    expectWithinBudget(drawn, preset, 'facing', MEETING_TRIANGLES[preset]);
    expectFrozenFramesIdentical(drawn, `${preset} with another train`);
    expect(drawn.renderInfo.programs).toBe(before.programs);
    expect(drawn.renderInfo.textures).toBe(before.textures);
    expect(drawn.renderInfo.triangles).toBeGreaterThan(before.triangles);
    expect(problems).toEqual([]);
    await stopLoop(page);
  });
}
