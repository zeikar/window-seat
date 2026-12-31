import { describe, expect, it } from 'vitest';
import {
  BASELINE_COUNTS,
  BUDGET_FACTORS,
  CI_TREND_REFERENCE,
  CLOUD_LAYERS_TEXTURES,
  budgetOverruns,
  EXPECTED_RENDER_TARGETS,
  FACING_TRIANGLES,
  MEETING_FRAME,
  MEETING_TRIANGLES,
  RAIN_FRAME,
  RAIN_PROGRAMS,
  RAIN_TRIANGLES,
  FIRST_FRAME_TEXTURES,
  GRASS_CALLS_PER_SLOT,
  GRASS_SLOTS_IN_VIEW,
  GRADE_LUT_ADDS,
  GRASS_TRIANGLES,
  GRASS_HIGH_PADDIES_TRIANGLES,
  GRASS_PROGRAMS,
  TREE_TRIANGLES,
  GTAO_ADDS,
  bloomAdds,
  SHAFTS_ADDS,
  MAPS_ADDS,
  MEDIUM_BEFORE_MAPS,
  CARRIAGE_PROGRAMS,
  NEAR_BAND_PROGRAMS,
  frameTimes,
  TREE_PROGRAMS,
  TREE_TEXTURES,
  LOW_PATH_CANDIDATES,
  LOW_P90_BUDGET_FACTOR,
  percentile,
  PAINTED_SKY_ADDS,
  PLACE_FRAME,
  PRE_EPIC_BASELINE,
  RENDER_BUDGETS,
  REFERENCE_SEED,
  SKY_LIGHT_ADDS,
  SKY_LIGHT_RENDER_TARGETS,
  START_PROGRAMS,
  SURFACE_PROGRAMS,
  REFERENCE_VIEWS,
  referenceQuery,
  timesHeldTo,
  type FirstViewName,
  type PlaceCounts,
  type ReferenceViewName,
} from '../e2e/budgets';
import { GRASS, QUALITY_PRESETS } from './config';
import { surfaceDefineCombinations } from './materials';
import { SKY_LIGHT_GPU_TARGETS } from './render/light/ibl';
import { QUALITY_PRESET_NAMES } from './render/quality';
import { CLUMP_TRIANGLES } from './render/vegetation/grass';
import { biomeWeights } from './world/biomes';
import { nextFeature, nextStop } from './world/line';

// The reference views and the pre-epic baseline of e2e/budgets.ts (#46), which later children
// measure against: the views stand where their rules put them on seed 7's line, and the
// baseline covers every view.

const NAMES = Object.keys(REFERENCE_VIEWS) as ReferenceViewName[];
/** The six there were before the platform across the loop (#168), which the older records cover. */
const FIRST_NAMES = NAMES.filter((name): name is FirstViewName => name !== 'facing');

/** The middle of the first stretch of coast alone (as e2e/waterside.spec.ts finds it). */
function coastCore(seed: number): number {
  let from = -1;
  for (let d = 0; d < 100_000; d += 10) {
    const full = biomeWeights(seed, d).coast === 1;
    if (full && from < 0) from = d;
    if (!full && from >= 0) return (from + d) / 2;
  }
  return Number.NaN;
}

describe('reference views', () => {
  it('are the seven views of PLAN §6, at seed 7', () => {
    expect(REFERENCE_SEED).toBe(7);
    expect(NAMES).toEqual(['paddies', 'village', 'station', 'coast', 'portal', 'interior', 'facing']);
    expect(referenceQuery('interior')).toBe('seed=7&freeze=500&view=interior');
    expect(referenceQuery('coast')).toBe('seed=7&freeze=3895');
  });

  it('stand where their rules put them on the line', () => {
    const seed = REFERENCE_SEED;
    expect(biomeWeights(seed, REFERENCE_VIEWS.paddies.freeze).paddies).toBe(1);
    const station = nextStop(seed, 0);
    expect(REFERENCE_VIEWS.station.freeze).toBe(station.stop);
    expect(REFERENCE_VIEWS.village.freeze).toBe(Math.round(station.end + 70));
    expect(biomeWeights(seed, REFERENCE_VIEWS.village.freeze).village).toBe(1);
    expect(REFERENCE_VIEWS.coast.freeze).toBe(coastCore(seed));
    expect(REFERENCE_VIEWS.portal.freeze).toBe(nextFeature(seed, 'tunnel', 0)?.start);
    // The first station with its doors on the left, across its passing loop.
    let facing = station;
    while (facing.doors === 'right') facing = nextStop(seed, facing.stop);
    expect(REFERENCE_VIEWS.facing.freeze).toBe(facing.stop);
    expect(station.doors).toBe('right');
    expect(REFERENCE_VIEWS.interior).toEqual({ freeze: REFERENCE_VIEWS.paddies.freeze, view: 'interior' });
  });
});

describe('pre-epic baseline', () => {
  it('has frame times and renderer counts at every view there was, for the baseline and both Low-path candidates', () => {
    for (const measurement of [PRE_EPIC_BASELINE, LOW_PATH_CANDIDATES.direct, LOW_PATH_CANDIDATES.hdr]) {
      for (const name of FIRST_NAMES) {
        const t = measurement.frameMs[name];
        expect(t.samples, name).toBeGreaterThan(100);
        expect(t.p10, name).toBeGreaterThan(0);
        expect(t.p10, name).toBeLessThanOrEqual(t.p50);
        expect(t.p50, name).toBeLessThanOrEqual(t.p90);
        const c = measurement.counts[name];
        expect(c.calls, name).toBeGreaterThan(0);
        expect(c.triangles, name).toBeGreaterThan(c.calls);
        expect(c.programs, name).toBeGreaterThan(0);
        expect(c.textures, name).toBeGreaterThan(0);
      }
    }
  });

  it('has counts at every reference view, the later one read from the same commit, with the station’s frame times to hold it to', () => {
    expect(Object.keys(BASELINE_COUNTS)).toEqual(NAMES);
    for (const name of FIRST_NAMES) expect(BASELINE_COUNTS[name], name).toEqual(PRE_EPIC_BASELINE.counts[name]);
    expect([BASELINE_COUNTS.facing.programs, BASELINE_COUNTS.facing.textures]).toEqual([PRE_EPIC_BASELINE.counts.station.programs, PRE_EPIC_BASELINE.counts.station.textures]);
    expect(NAMES.map(timesHeldTo)).toEqual([...FIRST_NAMES, 'station']);
  });

  it('draws the direct candidate exactly as the baseline did: the same calls and triangles at every view', () => {
    for (const name of FIRST_NAMES) expect(LOW_PATH_CANDIDATES.direct.counts[name], name).toEqual(PRE_EPIC_BASELINE.counts[name]);
  });

  it('picks the Low path by PLAN §6’s rule: hdr when it costs no more than 8% over the baseline', () => {
    // Geometric means over the six views of the ratio to the baseline, at p50 and p90.
    const cost = (key: 'p50' | 'p90'): number =>
      Math.exp(
        FIRST_NAMES.reduce((sum, n) => sum + Math.log(LOW_PATH_CANDIDATES.hdr.frameMs[n][key] / PRE_EPIC_BASELINE.frameMs[n][key]), 0) /
          FIRST_NAMES.length,
      );
    const withinBudget = cost('p50') <= 1.08 && cost('p90') <= 1.08;
    expect(QUALITY_PRESETS.low.renderPath).toBe(withinBudget ? 'hdr' : 'direct');
  });
});

describe('render budgets', () => {
  it('give every preset a budget at every reference view', () => {
    expect(Object.keys(RENDER_BUDGETS)).toEqual([...QUALITY_PRESET_NAMES]);
    for (const preset of QUALITY_PRESET_NAMES) expect(Object.keys(RENDER_BUDGETS[preset]), preset).toEqual(NAMES);
  });

  it('hold draw calls to PLAN §6’s limits over the pre-epic baseline: Low 1.15×, Medium 2×, High and Ultra 3×', () => {
    for (const name of NAMES) {
      const base = BASELINE_COUNTS[name].calls;
      expect(RENDER_BUDGETS.low[name].calls, name).toBeLessThanOrEqual(base * 1.15);
      expect(RENDER_BUDGETS.medium[name].calls, name).toBeLessThanOrEqual(base * 2);
      expect(RENDER_BUDGETS.high[name].calls, name).toBeLessThanOrEqual(base * 3);
      expect(RENDER_BUDGETS.ultra[name].calls, name).toBeLessThanOrEqual(base * 3);
    }
    expect(QUALITY_PRESET_NAMES.map((preset) => BUDGET_FACTORS[preset].calls)).toEqual([1.15, 2, 3, 3]);
  });

  it('start from the pre-epic baseline: its counts fit every preset but Low’s programs, which are fewer by now, and a higher preset never gets less room', () => {
    for (const name of NAMES) {
      const base = BASELINE_COUNTS[name];
      for (const preset of QUALITY_PRESET_NAMES) {
        const budget = RENDER_BUDGETS[preset][name];
        expect(budgetOverruns({ ...base, renderTargets: 0 }, budget), `${preset} at ${name}`).toEqual(preset === 'low' ? ['programs: 25 > budget 21'] : []);
        expect(budget.renderTargets, preset).toBeGreaterThanOrEqual(EXPECTED_RENDER_TARGETS[preset]);
      }
      for (let i = 1; i < QUALITY_PRESET_NAMES.length; i++) {
        const lower = RENDER_BUDGETS[QUALITY_PRESET_NAMES[i - 1]!][name];
        const higher = RENDER_BUDGETS[QUALITY_PRESET_NAMES[i]!][name];
        for (const key of Object.keys(lower) as (keyof typeof lower)[]) expect(higher[key], `${name} ${key}`).toBeGreaterThanOrEqual(lower[key]);
      }
    }
  });

  it('give Low no render target (no shadows, no post), and every HDR preset its scene target, a shadow map per sun cascade, GTAO’s two, bloom’s levels and the shafts’ two', () => {
    for (const preset of QUALITY_PRESET_NAMES) {
      const { renderPath, shadows, gtao, bloom, shafts } = QUALITY_PRESETS[preset];
      const post =
        (gtao.resolution > 0 ? GTAO_ADDS.renderTargets : 0) +
        (bloom.levels > 0 ? bloomAdds(bloom.levels).renderTargets : 0) +
        (shafts.resolution > 0 ? SHAFTS_ADDS.renderTargets : 0);
      const expected = renderPath === 'hdr' ? 1 + shadows.cascades + post : 0;
      expect(EXPECTED_RENDER_TARGETS[preset], preset).toBe(expected);
    }
    expect(QUALITY_PRESETS.low.shadows.cascades).toBe(0);
    expect(BUDGET_FACTORS.low.renderTargets).toBe(0);
    // Each HDR preset's room is one target per pass of PLAN §6's table, GTAO's two counted as
    // two, bloom's levels as one each and the shafts' two as two, and the one kept for a planar
    // reflection, which nothing draws into (#63).
    for (const preset of QUALITY_PRESET_NAMES) {
      const p = QUALITY_PRESETS[preset];
      if (p.renderPath !== 'hdr') continue;
      const passes =
        1 +
        p.shadows.cascades +
        (p.gtao.resolution > 0 ? GTAO_ADDS.renderTargets : 0) +
        p.bloom.levels +
        (p.shafts.resolution > 0 ? SHAFTS_ADDS.renderTargets : 0) +
        (p.water.reflection > 0 ? 1 : 0);
      expect(BUDGET_FACTORS[preset].renderTargets, preset).toBe(passes);
    }
  });

  it('count bloom’s draws, programs and targets by its levels, and the shafts’ as their two passes', () => {
    expect(bloomAdds(5)).toEqual({ calls: 8, triangles: 8, programs: 2, textures: 5, renderTargets: 5 });
    expect(SHAFTS_ADDS).toEqual({ calls: 2, triangles: 2, programs: 2, textures: 2, renderTargets: 2 });
  });

  it('hold programs and textures to PLAN §6’s limits', () => {
    expect([BUDGET_FACTORS.low.programs, BUDGET_FACTORS.medium.programs, BUDGET_FACTORS.high.programs, BUDGET_FACTORS.ultra.programs]).toEqual([0.84, 1.4, 1.48, 1.48]);
    expect([BUDGET_FACTORS.low.textures, BUDGET_FACTORS.medium.textures, BUDGET_FACTORS.high.textures, BUDGET_FACTORS.ultra.textures]).toEqual([1.25, 2.92, 3.34, 3.42]);
    // High and Ultra hold the maps, the clouds, the post (bloom and the shafts), the sky light, the
    // grass (#64) and the leaf cards (#65), less the near band's (#67), the carriage's (#66) and the
    // painted sky's (#134): 49 programs at every view, less the lighter start's (#316); and the grade's LUT (#59) and every texture
    // from the first frame (#42): 38 textures at the interior on High, 39 on Ultra.
    for (const view of NAMES) {
      expect(RENDER_BUDGETS.high[view].programs, view).toBeGreaterThanOrEqual(49 + START_PROGRAMS.high);
      expect(RENDER_BUDGETS.ultra[view].programs, view).toBeGreaterThanOrEqual(49 + START_PROGRAMS.ultra);
    }
    expect(RENDER_BUDGETS.high.interior.textures).toBeGreaterThanOrEqual(38);
    expect(RENDER_BUDGETS.ultra.interior.textures).toBeGreaterThanOrEqual(39);
  });

  it('record the sky light’s targets: its GPU set on every preset with a PMREM, none on Low', () => {
    for (const preset of QUALITY_PRESET_NAMES) {
      expect(SKY_LIGHT_RENDER_TARGETS[preset], preset).toBe(QUALITY_PRESETS[preset].pmremSize > 0 ? SKY_LIGHT_GPU_TARGETS : 0);
    }
    expect(SKY_LIGHT_RENDER_TARGETS.low).toBe(0);
  });

  it('fit #51’s baked maps, #60’s cloud layers, #58’s bloom, the sky light (#54), the grass (#64), the painted trees (#136), the rain (#190), the lighter start (#316) and the grade’s LUT (#59) on Medium, the preset nearest its budget: its programs and textures with them within its factors, and the factors no higher than needed', () => {
    const bloom = bloomAdds(QUALITY_PRESETS.medium.bloom.levels);
    const programs = (view: FirstViewName): number =>
      MEDIUM_BEFORE_MAPS[view].programs + MAPS_ADDS.programs + bloom.programs + SKY_LIGHT_ADDS[view].programs + GRASS_PROGRAMS + TREE_PROGRAMS + RAIN_PROGRAMS + NEAR_BAND_PROGRAMS + CARRIAGE_PROGRAMS + PAINTED_SKY_ADDS.programs + START_PROGRAMS.medium;
    const textures = (view: FirstViewName): number =>
      MEDIUM_BEFORE_MAPS[view].textures + MAPS_ADDS.textures + CLOUD_LAYERS_TEXTURES[view] + bloom.textures + SKY_LIGHT_ADDS[view].textures + GRADE_LUT_ADDS.textures + FIRST_FRAME_TEXTURES[view] + PAINTED_SKY_ADDS.textures + TREE_TEXTURES;
    for (const view of FIRST_NAMES) {
      const budget = RENDER_BUDGETS.medium[view];
      expect(programs(view), view).toBeLessThanOrEqual(budget.programs);
      expect(textures(view), view).toBeLessThanOrEqual(budget.textures);
    }
    // Raised just so far: 0.05 less of either would not hold them somewhere.
    const base = PRE_EPIC_BASELINE.counts;
    const fits = (programFactor: number, textureFactor: number): boolean =>
      FIRST_NAMES.every(
        (view) =>
          programs(view) <= Math.floor(base[view].programs * programFactor) &&
          textures(view) <= Math.floor(base[view].textures * textureFactor),
      );
    expect(fits(BUDGET_FACTORS.medium.programs - 0.05, BUDGET_FACTORS.medium.textures)).toBe(false);
    expect(fits(BUDGET_FACTORS.medium.programs, BUDGET_FACTORS.medium.textures - 0.05)).toBe(false);
    // The maps add no draw and no target.
    expect([MAPS_ADDS.calls, MAPS_ADDS.triangles, MAPS_ADDS.renderTargets]).toEqual([0, 0, 0]);
  });

  /** A frame's triangles without the grass's and the trees', which have their own allowances. */
  const restOf = (c: PlaceCounts): number => c.triangles - c.grassTriangles - c.treeTriangles;

  it('hold the place’s frame (#94) on every preset at every view: calls, programs, textures and the rest of the triangles within the factors, the grass and the trees within their own allowances', () => {
    for (const preset of QUALITY_PRESET_NAMES) {
      const { after } = PLACE_FRAME[preset];
      for (const view of NAMES) {
        const c = after[view];
        const where = `${preset} ${view}`;
        const measured = { calls: c.calls, triangles: restOf(c), programs: c.programs, textures: c.textures, renderTargets: EXPECTED_RENDER_TARGETS[preset] };
        expect(budgetOverruns(measured, RENDER_BUDGETS[preset][view]), where).toEqual([]);
        expect(restOf(c), where).toBeGreaterThan(0);
        expect(c.grassTriangles, where).toBeLessThanOrEqual(GRASS_TRIANGLES[preset]);
        expect(c.treeTriangles, where).toBeLessThanOrEqual(TREE_TRIANGLES[preset]);
      }
    }
  });

  it('are no higher than that frame needs: Medium’s, High’s and Ultra’s programs to 0.01, their triangles to 0.1, and every preset’s grass and trees to 10 000 (their calls have room on purpose)', () => {
    const base = BASELINE_COUNTS;
    for (const preset of ['medium', 'high', 'ultra'] as const) {
      const after = PLACE_FRAME[preset].after;
      const measured = {
        programs: (view: ReferenceViewName) => after[view].programs,
        triangles: (view: ReferenceViewName) => restOf(after[view]),
      };
      for (const view of NAMES) expect(after[view].calls, `${preset} ${view} calls`).toBeLessThanOrEqual(RENDER_BUDGETS[preset][view].calls);
      for (const [key, step] of [['programs', 0.01], ['triangles', 0.1]] as const) {
        const fits = (factor: number): boolean => NAMES.every((view) => measured[key](view) <= Math.floor(base[view][key] * factor) + (view === 'facing' && key === 'triangles' ? FACING_TRIANGLES[preset] : 0));
        expect(fits(BUDGET_FACTORS[preset][key]), `${preset} ${key}`).toBe(true);
        expect(fits(BUDGET_FACTORS[preset][key] - step), `${preset} ${key}`).toBe(false);
      }
    }
    // The platform across the loop has its own room for the village round it: the least 500 that holds it, none on Low.
    for (const preset of QUALITY_PRESET_NAMES) {
      const over = restOf(PLACE_FRAME[preset].after.facing) - Math.floor(base.facing.triangles * BUDGET_FACTORS[preset].triangles);
      expect(FACING_TRIANGLES[preset], preset).toBe(Math.max(Math.ceil(over / 500), 0) * 500);
    }
    // Another train there (#177) has its own too: the least hundred that holds what it adds by day or by night, over a view that did not change.
    for (const preset of QUALITY_PRESET_NAMES) {
      const { without, with: met, byNight } = MEETING_FRAME[preset];
      expect(without, preset).toBe(restOf(PLACE_FRAME[preset].after.facing));
      expect(MEETING_TRIANGLES[preset], preset).toBe(Math.ceil(Math.max(met - without, byNight) / 100) * 100);
    }
    // The rain (#190) likewise, to the thousand.
    for (const preset of QUALITY_PRESET_NAMES) expect(RAIN_TRIANGLES[preset], preset).toBe(Math.ceil(RAIN_FRAME[preset] / 1000) * 1000);
    for (const preset of QUALITY_PRESET_NAMES) {
      const worst = (key: 'grassTriangles' | 'treeTriangles'): number =>
        Math.ceil(Math.max(...NAMES.map((view) => PLACE_FRAME[preset].after[view][key])) / 10_000) * 10_000;
      expect(GRASS_TRIANGLES[preset], preset).toBe(worst('grassTriangles'));
      expect(TREE_TRIANGLES[preset], preset).toBe(worst('treeTriangles'));
    }
    // PLAN §6's limits as they stand.
    expect(QUALITY_PRESET_NAMES.map((preset) => BUDGET_FACTORS[preset].triangles)).toEqual([1.15, 1.6, 1.9, 1.9]);
  });

  it('hold the grass (#64) to its limits: High at the paddies within 1.5 M triangles with its frame and trees, at most three slots of the clump cap in view, none on Low', () => {
    expect(RENDER_BUDGETS.high.paddies.triangles + GRASS_TRIANGLES.high + TREE_TRIANGLES.high).toBeLessThanOrEqual(GRASS_HIGH_PADDIES_TRIANGLES);
    // Ultra's grass and its frame, too.
    expect(RENDER_BUDGETS.ultra.paddies.triangles + GRASS_TRIANGLES.ultra).toBeLessThanOrEqual(GRASS_HIGH_PADDIES_TRIANGLES);
    for (const preset of QUALITY_PRESET_NAMES) {
      expect(GRASS_TRIANGLES[preset], preset).toBeLessThanOrEqual(GRASS_SLOTS_IN_VIEW * GRASS.maxClumps * CLUMP_TRIANGLES);
    }
    expect(GRASS_CALLS_PER_SLOT).toBe(6);
    expect(QUALITY_PRESETS.low.grass.rangeM).toBe(0);
    expect(BUDGET_FACTORS.low).toEqual({ calls: 1.15, triangles: 1.15, programs: 0.84, textures: 1.25, renderTargets: 0 });
  });

  it('hold the surface material’s added programs to its define combinations, within every preset’s budget', () => {
    for (const preset of QUALITY_PRESET_NAMES) {
      // Only the sets the preset draws: no map defines where it draws every row flat.
      expect(SURFACE_PROGRAMS.combinations[preset], preset).toBe(surfaceDefineCombinations(QUALITY_PRESETS[preset].normalMaps));
      const added = SURFACE_PROGRAMS.after[preset] - SURFACE_PROGRAMS.before[preset];
      // Each non-default set, on instanced and plain meshes, per output (Low: the screen and the
      // glass reflection's linear bake; the HDR presets: their linear target).
      expect(SURFACE_PROGRAMS.outputs[preset], preset).toBe(QUALITY_PRESETS[preset].renderPath === 'direct' ? 2 : 1);
      expect(added, preset).toBeGreaterThanOrEqual(0);
      expect(added, preset).toBeLessThanOrEqual((SURFACE_PROGRAMS.combinations[preset] - 1) * 2 * SURFACE_PROGRAMS.outputs[preset]);
      for (const view of NAMES) expect(SURFACE_PROGRAMS.after[preset] + START_PROGRAMS[preset], `${preset} ${view}`).toBeLessThanOrEqual(RENDER_BUDGETS[preset][view].programs);
    }
    // Before #50, the programs were the pre-epic baseline's on Low (its path then).
    expect(SURFACE_PROGRAMS.before.low).toBe(PRE_EPIC_BASELINE.counts.paddies.programs);
  });

  it('report each count over its budget, and nothing when every count is within it', () => {
    const budget = RENDER_BUDGETS.low.paddies;
    expect(budgetOverruns(budget, budget)).toEqual([]);
    expect(budgetOverruns({ ...budget, calls: budget.calls + 1, renderTargets: 1 }, budget)).toEqual([
      `calls: ${budget.calls + 1} > budget ${budget.calls}`,
      `renderTargets: 1 > budget 0`,
    ]);
  });
});

describe('frame-time percentiles', () => {
  it('interpolate between the nearest ranks', () => {
    const samples = [5, 1, 4, 2, 3, 6, 7, 8, 9, 10];
    expect(percentile(samples, 0)).toBe(1);
    expect(percentile(samples, 100)).toBe(10);
    expect(percentile(samples, 50)).toBe(5.5);
    expect(percentile(samples, 90)).toBeCloseTo(9.1, 10);
    expect(percentile([], 50)).toBeNaN();
    expect(frameTimes(samples)).toEqual({ p10: 1.9, p50: 5.5, p90: 9.1, samples: 10 });
  });

  it('hold Low’s p90 to 125% of the pre-epic p90 (PLAN §6)', () => {
    expect(LOW_P90_BUDGET_FACTOR).toBe(1.25);
  });

  it('have a CI-runner trend reference at every view they are held at', () => {
    expect(Object.keys(CI_TREND_REFERENCE)).toEqual(FIRST_NAMES);
    for (const name of FIRST_NAMES) {
      const t = CI_TREND_REFERENCE[name];
      expect(t.samples, name).toBeGreaterThan(40);
      expect(t.p10, name).toBeGreaterThan(0);
      expect(t.p10, name).toBeLessThanOrEqual(t.p50);
      expect(t.p50, name).toBeLessThanOrEqual(t.p90);
    }
  });
});
