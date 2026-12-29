import { expect, test } from '@playwright/test';
import { REFERENCE_SEED } from '../src/referenceViews';
import { sightingsOf } from '../src/world/birds';
import { RENDER_WAIT } from './timing';
import { drawFrozen, expectFrozenFramesIdentical, postersPrinted, SMALL_VIEWPORT, stopLoop, watchProblems } from './views';

// The birds (#198), as the page draws them: there, and what they cost. Which are where is
// src/world/birds.test.ts's.

test.use({ viewport: SMALL_VIEWPORT });

test('egrets stand in the paddy before the window, for one draw and no program or texture', async ({ page }) => {
  const problems = watchProblems(page);
  const egrets = sightingsOf(REFERENCE_SEED, 0).find((s) => s.kind === 'egrets')!;
  await page.goto(`./?seed=${REFERENCE_SEED}&freeze=${Math.round(egrets.at)}&time=day`);
  await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 2, null, RENDER_WAIT);
  await postersPrinted(page);
  const drawn = await drawFrozen(page);
  expectFrozenFramesIdentical(drawn, 'egrets');
  const { meshes, without, same } = await page.evaluate((shown) => {
    const h = window.__windowSeat!;
    const meshes = h.setMeshesVisible('birds', false);
    const same = JSON.stringify(h.frameDigest()) === shown;
    return { meshes, without: h.renderInfo, same };
  }, JSON.stringify(drawn.first));
  expect(meshes).toBe(1);
  expect(same).toBe(false);
  expect(drawn.renderInfo.calls - without.calls).toBe(1);
  expect(drawn.renderInfo.programs).toBe(without.programs);
  expect(drawn.renderInfo.textures).toBe(without.textures);
  expect(problems).toEqual([]);
  await stopLoop(page);
});
