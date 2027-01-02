import { expect, test } from '@playwright/test';
import type { QualityPreset } from '../src/render/quality';
import type { Season } from '../src/sim/season';
import { RAIN_TRIANGLES } from './budgets';
import { drawFrozen, expectFrozenFramesIdentical, expectWithinBudget, openView, SMALL_VIEWPORT, stopLoop, watchProblems } from './views';

// The rain in the picture (#190), as the page draws it: what a frame of it costs, and that it leaves nothing behind.
// How the drops run is src/sim/GlassRain.test.ts's; that clear weather draws again as it did, e2e/hour.spec.ts's.

test.use({ viewport: SMALL_VIEWPORT });

const CASES = [['low', 'summer'], ['medium', 'summer'], ['high', 'summer'], ['ultra', 'summer'], ['low', 'winter'], ['high', 'winter']] satisfies [QualityPreset, Season][];
for (const [preset, season] of CASES) {
  const snow = season === 'winter';
  test(`${preset}: a frame in the ${snow ? 'snow that falls in winter (#369)' : 'rain'} is two draws more, stays within its own budget, and adds no program, texture or geometry`, async ({ page }) => {
    if (preset === 'ultra') test.setTimeout(120_000);
    const problems = watchProblems(page);
    await openView(page, 'village', preset, `time=night&season=${season}`);
    const before = await page.evaluate(() => ({ ...window.__windowSeat!.renderInfo, memory: window.__windowSeat!.memory }));
    await page.evaluate(() => window.__windowSeat!.setWeather('rain'));
    await page.waitForFunction(() => !window.__windowSeat!.hour.busy);
    const drawn = await drawFrozen(page);
    expectWithinBudget(drawn, preset, 'village', RAIN_TRIANGLES[preset]);
    expectFrozenFramesIdentical(drawn, `${preset} in the ${snow ? 'snow' : 'rain'}`);
    const { calls, triangles, shadowCalls } = drawn.renderInfo;
    expect(triangles).toBeGreaterThan(before.triangles);
    // No sun, so no shadow, comes through the closed sky.
    // The fireworks far beyond the village (#254), a draw in the clear summer night, are over.
    const fireworks = snow ? 0 : 1;
    expect(calls - shadowCalls).toBe(before.calls - before.shadowCalls - fireworks + 2);
    expect(await page.evaluate(() => window.__windowSeat!.memory)).toEqual(before.memory);
    expect(problems).toEqual([]);
    await stopLoop(page);
  });
}
