import { expect, test } from '@playwright/test';
import { REFERENCE_SEED } from '../src/referenceViews';
import { PRESETS, type QualityPreset } from '../src/render/quality';
import { nextStop } from '../src/world/line';
import { stationLook } from '../src/world/stationLooks';
import { greatTreeOf, stationKnoll } from '../src/world/stations';
import { budgetOverruns, RENDER_BUDGETS, SKY_LIGHT_RENDER_TARGETS } from './budgets';
import { expectPlatformShadows } from './shadowProbe';
import { expectSurfaceProbe } from './surfaceProbe';
import { RENDER_WAIT } from './timing';
import { drawFrozen, expectFrozenFramesIdentical, expectWithinBudget, openView, SMALL_VIEWPORT, stopLoop, VIEW_NAMES, watchProblems } from './views';

// Smoke tests of the presets above Low (#48), at every reference view of e2e/budgets.ts:
// `?quality=medium|high|ultra` at 640×360, frozen, a few frames each. Each draws through its
// HDR target with its MSAA samples and no WebGL, shader or page error, draws into exactly its
// render targets, stays within its render budget (programs among the counts), keeps its sky
// light's targets (#54), and frozen frames are pixel-identical. Low's views are checked with its
// screenshots (e2e/screens.spec.ts). At High's first view, the surface material is also probed
// against its CPU mirror; at Medium's station, the sun's cast shadows on it are read on and off.
// The file's name puts it late in the order CI's shards split (playwright.config.ts).
// The effects are compared with the frame without them in e2e/bloom.spec.ts (bloom, shafts) and
// e2e/withoutEffects.spec.ts (GTAO, the grass).

test.use({ viewport: SMALL_VIEWPORT });

/** The first stop on the line under a great tree with a rise behind it. */
function underTree(): number {
  for (let at = 0; ; ) {
    const { segment, stop } = nextStop(REFERENCE_SEED, at);
    const look = stationLook(REFERENCE_SEED, segment);
    if (greatTreeOf(REFERENCE_SEED, segment, look) && stationKnoll(REFERENCE_SEED, segment, stop, look)) return stop;
    at = stop;
  }
}

const PRESETS_ABOVE_LOW: readonly QualityPreset[] = ['medium', 'high', 'ultra'];

for (const preset of PRESETS_ABOVE_LOW) {
  test.describe(`?quality=${preset}`, () => {
    for (const view of VIEW_NAMES) {
      test(`at the ${view} view: draws without errors, within its render budget, frozen frames identical`, async ({ page }) => {
        // Ultra's grass (#64, up to 1.45 M triangles) is vertex-shaded on the CPU by SwiftShader:
        // its views take 18–35 s on CI, so they get CI's 120 s everywhere.
        if (preset === 'ultra') test.setTimeout(120_000);
        const problems = watchProblems(page);
        await openView(page, view, preset);
        const drawn = await drawFrozen(page);
        expect(drawn.pipeline).toMatchObject({
          path: PRESETS[preset].renderPath,
          samples: PRESETS[preset].msaaSamples,
          ao: { resolution: PRESETS[preset].gtao.resolution, directions: PRESETS[preset].gtao.directions },
          bloom: { levels: PRESETS[preset].bloom.levels },
          shafts: PRESETS[preset].shafts.resolution > 0 ? { resolution: PRESETS[preset].shafts.resolution, taps: PRESETS[preset].shafts.taps } : null,
          lens: {
            vignette: PRESETS[preset].grade.vignette,
            chromaticAberration: PRESETS[preset].grade.chromaticAberration,
          },
        });
        expectWithinBudget(drawn, preset, view);
        // The sky light keeps its capture, its PMREM and its SH (src/render/light/ibl.ts).
        expect(drawn.skyLight).toMatchObject({
          mode: 'gpu',
          size: PRESETS[preset].pmremSize,
          pending: false,
          renderTargets: SKY_LIGHT_RENDER_TARGETS[preset],
        });
        expectFrozenFramesIdentical(drawn, `${preset} at ${view}`);
        // The surface material at High's defines (the sky's environment specular) against its
        // CPU mirror, once (Low's: e2e/look.spec.ts).
        if (preset === 'high' && view === VIEW_NAMES[0]) await expectSurfaceProbe(page, 'High');
        // The sun's cast shadows on the surface material (the platform's concrete), on and off,
        // in this page load (the ground's: e2e/shadows.spec.ts).
        if (preset === 'medium' && view === 'station') await expectPlatformShadows(page);
        expect(problems).toEqual([]);
        await stopLoop(page);
      });
    }
  });
}

// The night's lamps, stars and the carriage in the glass (#139) on the HDR path; Low's are in e2e/screens.spec.ts.
test('High at the village view by night: draws without errors, within its render budget, frozen frames identical', async ({ page }) => {
  const problems = watchProblems(page);
  await openView(page, 'village', 'high', 'time=night');
  const drawn = await drawFrozen(page);
  expectWithinBudget(drawn, 'high', 'village');
  expectFrozenFramesIdentical(drawn, 'high at village by night');
  expect(problems).toEqual([]);
  await stopLoop(page);
});

// A stop under a great tree with a rise and its stair (#300), the shader of whose leaves' light lies on all of the platform: none of the reference views has one. At their hour, when the sun shafts are drawn too.
for (const preset of ['low', 'high'] satisfies QualityPreset[]) {
  test(`${preset}: a stop under a great tree draws without errors, within the station view's render budget and with its programs and textures, frozen frames identical`, async ({ page }) => {
    const problems = watchProblems(page);
    await openView(page, 'station', preset);
    const before = await page.evaluate(() => window.__windowSeat!.renderInfo);
    await page.goto(`./?seed=${REFERENCE_SEED}&time=golden&freeze=${underTree()}&quality=${preset}`);
    await page.waitForFunction(() => (window.__windowSeat?.frames ?? 0) > 2, null, RENDER_WAIT);
    const drawn = await drawFrozen(page);
    // The trees' triangles have an allowance for the reference views alone: most of them here are the hedges and woods of the village about it.
    const { calls, triangles, programs, textures, renderTargets, grassTriangles, treeTriangles } = drawn.renderInfo;
    const counts = { calls, triangles: triangles - grassTriangles - treeTriangles, programs, textures, renderTargets };
    expect(budgetOverruns(counts, RENDER_BUDGETS[preset].station)).toEqual([]);
    expectFrozenFramesIdentical(drawn, `${preset} under a great tree`);
    expect([programs, textures]).toEqual([before.programs, before.textures]);
    expect(problems).toEqual([]);
    await stopLoop(page);
  });
}
