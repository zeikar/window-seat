import { describe, expect, it } from 'vitest';
import {
  BUDGET_FACTORS,
  CI_TREND_REFERENCE,
  CLOUD_LAYERS_TEXTURES,
  budgetOverruns,
  EXPECTED_RENDER_TARGETS,
  GRASS_CALLS_PER_SLOT,
  GRASS_FRAME,
  LEFTWARD_CALLS,
  GRASS_SLOTS_IN_VIEW,
  GRASS_TRIANGLES,
  GRASS_HIGH_PADDIES_TRIANGLES,
  EDGES_FRAME,
  PARCEL_FRAME,
  PLACEMENT_FRAME,
  TREE_TRIANGLES,
  GTAO_ADDS,
  HAMLET_FRAME,
  bloomAdds,
  SHAFTS_ADDS,
  MAPS_ADDS,
  MEDIUM_BEFORE_MAPS,
  frameTimes,
  LOW_PATH_CANDIDATES,
  LOW_P90_BUDGET_FACTOR,
  percentile,
  PRE_EPIC_BASELINE,
  RENDER_BUDGETS,
  REFERENCE_SEED,
  SKY_LIGHT_ADDS,
  SKY_LIGHT_RENDER_TARGETS,
  SURFACE_PROGRAMS,
  REFERENCE_VIEWS,
  referenceQuery,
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
  it('are the six views of PLAN §6, at seed 7', () => {
    expect(REFERENCE_SEED).toBe(7);
    expect(NAMES).toEqual(['paddies', 'village', 'station', 'coast', 'portal', 'interior']);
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
    expect(REFERENCE_VIEWS.interior).toEqual({ freeze: REFERENCE_VIEWS.paddies.freeze, view: 'interior' });
  });
});

describe('pre-epic baseline', () => {
  it('has frame times and renderer counts at every reference view, for the baseline and both Low-path candidates', () => {
    for (const measurement of [PRE_EPIC_BASELINE, LOW_PATH_CANDIDATES.direct, LOW_PATH_CANDIDATES.hdr]) {
      for (const name of NAMES) {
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

  it('draws the direct candidate exactly as the baseline did: the same calls and triangles at every view', () => {
    for (const name of NAMES) expect(LOW_PATH_CANDIDATES.direct.counts[name], name).toEqual(PRE_EPIC_BASELINE.counts[name]);
  });

  it('picks the Low path by PLAN §6’s rule: hdr when it costs no more than 8% over the baseline', () => {
    // Geometric means over the six views of the ratio to the baseline, at p50 and p90.
    const cost = (key: 'p50' | 'p90'): number =>
      Math.exp(
        NAMES.reduce((sum, n) => sum + Math.log(LOW_PATH_CANDIDATES.hdr.frameMs[n][key] / PRE_EPIC_BASELINE.frameMs[n][key]), 0) /
          NAMES.length,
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

  it('hold draw calls to PLAN §6’s limits over the pre-epic baseline: Low 1.15×, High 1.94×', () => {
    for (const name of NAMES) {
      const base = PRE_EPIC_BASELINE.counts[name].calls;
      expect(RENDER_BUDGETS.low[name].calls, name).toBeLessThanOrEqual(base * 1.15);
      expect(RENDER_BUDGETS.high[name].calls, name).toBeLessThanOrEqual(base * 1.94);
    }
    expect(BUDGET_FACTORS.low.calls).toBe(1.15);
    expect(BUDGET_FACTORS.high.calls).toBe(1.94);
  });

  it('start from the pre-epic baseline: its counts fit every preset, and a higher preset never gets less room', () => {
    for (const name of NAMES) {
      const base = PRE_EPIC_BASELINE.counts[name];
      for (const preset of QUALITY_PRESET_NAMES) {
        const budget = RENDER_BUDGETS[preset][name];
        expect(budgetOverruns({ ...base, renderTargets: 0 }, budget), `${preset} at ${name}`).toEqual([]);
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
    // two, bloom's levels as one each and the shafts' two as two.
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
    expect([BUDGET_FACTORS.low.programs, BUDGET_FACTORS.medium.programs, BUDGET_FACTORS.high.programs, BUDGET_FACTORS.ultra.programs]).toEqual([1.2, 2.08, 2.16, 2.16]);
    expect([BUDGET_FACTORS.low.textures, BUDGET_FACTORS.medium.textures, BUDGET_FACTORS.high.textures, BUDGET_FACTORS.ultra.textures]).toEqual([1.25, 2.84, 3.25, 3.34]);
    // High and Ultra hold the maps, the cloud layers, the post (bloom and the shafts), the sky
    // light and the grass (#64): 54 programs at every view; 39 textures at the interior on High, 40 on Ultra.
    for (const view of NAMES) {
      expect(RENDER_BUDGETS.high[view].programs, view).toBeGreaterThanOrEqual(54);
      expect(RENDER_BUDGETS.ultra[view].programs, view).toBeGreaterThanOrEqual(54);
    }
    expect(RENDER_BUDGETS.high.interior.textures).toBeGreaterThanOrEqual(39);
    expect(RENDER_BUDGETS.ultra.interior.textures).toBeGreaterThanOrEqual(40);
  });

  it('record the sky light’s targets: its GPU set on every preset with a PMREM, none on Low', () => {
    for (const preset of QUALITY_PRESET_NAMES) {
      expect(SKY_LIGHT_RENDER_TARGETS[preset], preset).toBe(QUALITY_PRESETS[preset].pmremSize > 0 ? SKY_LIGHT_GPU_TARGETS : 0);
    }
    expect(SKY_LIGHT_RENDER_TARGETS.low).toBe(0);
  });

  it('fit #51’s baked maps, #60’s cloud layers, #58’s bloom and the sky light (#54) on Medium, the preset nearest its budget: its programs and textures with them within its factors, and the factors no higher than needed', () => {
    const bloom = bloomAdds(QUALITY_PRESETS.medium.bloom.levels);
    const programs = (view: ReferenceViewName): number =>
      MEDIUM_BEFORE_MAPS[view].programs + MAPS_ADDS.programs + bloom.programs + SKY_LIGHT_ADDS[view].programs;
    const textures = (view: ReferenceViewName): number =>
      MEDIUM_BEFORE_MAPS[view].textures + MAPS_ADDS.textures + CLOUD_LAYERS_TEXTURES[view] + bloom.textures + SKY_LIGHT_ADDS[view].textures;
    for (const view of NAMES) {
      const budget = RENDER_BUDGETS.medium[view];
      expect(programs(view), view).toBeLessThanOrEqual(budget.programs);
      expect(textures(view), view).toBeLessThanOrEqual(budget.textures);
    }
    // Raised just so far: 0.05 less of either would not hold them somewhere.
    const base = PRE_EPIC_BASELINE.counts;
    const fits = (programFactor: number, textureFactor: number): boolean =>
      NAMES.every(
        (view) =>
          programs(view) <= Math.floor(base[view].programs * programFactor) &&
          textures(view) <= Math.floor(base[view].textures * textureFactor),
      );
    expect(fits(BUDGET_FACTORS.medium.programs - 0.05, BUDGET_FACTORS.medium.textures)).toBe(false);
    expect(fits(BUDGET_FACTORS.medium.programs, BUDGET_FACTORS.medium.textures - 0.05)).toBe(false);
    // The maps add no draw and no target.
    expect([MAPS_ADDS.calls, MAPS_ADDS.triangles, MAPS_ADDS.renderTargets]).toEqual([0, 0, 0]);
  });

  it('fit #64’s grass on every preset with it: the frame within its factors, the grass within its own allowance, no higher than needed', () => {
    for (const preset of ['medium', 'high', 'ultra'] as const) {
      const grass = (view: ReferenceViewName): number => GRASS_FRAME[preset].after[view].triangles - GRASS_FRAME[preset].before[view].triangles;
      for (const view of NAMES) {
        const { before, after } = { before: GRASS_FRAME[preset].before[view], after: GRASS_FRAME[preset].after[view] };
        const budget = RENDER_BUDGETS[preset][view];
        expect(after.calls, `${preset} ${view}`).toBeLessThanOrEqual(budget.calls);
        expect(after.programs, `${preset} ${view}`).toBeLessThanOrEqual(budget.programs);
        // The rest of the frame's triangles within the preset's factor, the grass's within its allowance.
        expect(after.triangles - grass(view), `${preset} ${view}`).toBeLessThanOrEqual(budget.triangles);
        expect(grass(view), `${preset} ${view}`).toBeGreaterThanOrEqual(0);
        expect(grass(view), `${preset} ${view}`).toBeLessThanOrEqual(GRASS_TRIANGLES[preset]);
        // One program, and at most GRASS_CALLS_PER_SLOT calls per middle slot: one per slot
        // drawing grass, and there are never more than GRASS_SLOTS_IN_VIEW of them in view.
        expect(after.programs - before.programs, `${preset} ${view}`).toBe(1);
        expect(after.calls - before.calls, `${preset} ${view}`).toBeGreaterThanOrEqual(0);
        expect(after.calls - before.calls, `${preset} ${view}`).toBeLessThanOrEqual(GRASS_SLOTS_IN_VIEW);
      }
      // The allowance is the worst view's grass (#64's, or with #97's levees) rounded up to 10 000: no higher than needed.
      const worst = Math.max(...NAMES.map(grass), ...NAMES.map((view) => PARCEL_FRAME[preset].after[view].grassTriangles));
      expect(GRASS_TRIANGLES[preset], preset).toBe(Math.ceil(worst / 10_000) * 10_000);
      // At most GRASS_SLOTS_IN_VIEW slots of the cap's clumps.
      expect(GRASS_TRIANGLES[preset], preset).toBeLessThanOrEqual(GRASS_SLOTS_IN_VIEW * GRASS.maxClumps * CLUMP_TRIANGLES);
    }
    // The triangle factors are the look's, unraised by the grass.
    expect([BUDGET_FACTORS.medium.triangles, BUDGET_FACTORS.high.triangles, BUDGET_FACTORS.ultra.triangles]).toEqual([2.3, 3.55, 4.05]);
    // #64: High at the paddies within 1.5 M triangles, frame and grass together (measured, and its budget).
    expect(GRASS_FRAME.high.after.paddies.triangles).toBeLessThanOrEqual(GRASS_HIGH_PADDIES_TRIANGLES);
    expect(RENDER_BUDGETS.high.paddies.triangles + GRASS_TRIANGLES.high).toBeLessThanOrEqual(GRASS_HIGH_PADDIES_TRIANGLES);
    // Ultra's grass within GRASS_SLOTS_IN_VIEW slots of GRASS.maxClumps (above), and within 1.5 M with its frame.
    expect(RENDER_BUDGETS.ultra.paddies.triangles + GRASS_TRIANGLES.ultra).toBeLessThanOrEqual(GRASS_HIGH_PADDIES_TRIANGLES);
    expect(GRASS_CALLS_PER_SLOT).toBe(6);
    // Medium's and High's calls and programs, raised for the grass (and their calls for running
    // towards frame left, #92: LEFTWARD_CALLS, for #97's parcels: PARCEL_FRAME, and for #99's walls and hedges: EDGES_FRAME): 0.01 less
    // would not hold them.
    const base = PRE_EPIC_BASELINE.counts;
    for (const preset of ['medium', 'high'] as const) {
      const measured = (key: 'calls' | 'programs', view: ReferenceViewName): number =>
        Math.max(
          GRASS_FRAME[preset].after[view][key],
          key === 'calls' ? Math.max(LEFTWARD_CALLS[preset]?.[view] ?? 0, PARCEL_FRAME[preset].after[view].calls, view === 'village' || view === 'station' ? EDGES_FRAME[preset][view].calls : 0) : 0,
        );
      const fits = (key: 'calls' | 'programs', factor: number): boolean =>
        NAMES.every((view) => measured(key, view) <= Math.floor(base[view][key] * factor));
      for (const key of ['calls', 'programs'] as const) {
        expect(fits(key, BUDGET_FACTORS[preset][key]), `${preset} ${key}`).toBe(true);
        expect(fits(key, BUDGET_FACTORS[preset][key] - 0.01), `${preset} ${key}`).toBe(false);
      }
    }
    // Low draws no grass (config.ts), so its counts and budget are unchanged.
    expect(QUALITY_PRESETS.low.grass.rangeM).toBe(0);
    expect(GRASS_TRIANGLES.low).toBe(0);
    expect(BUDGET_FACTORS.low).toEqual({ calls: 1.15, triangles: 1.15, programs: 1.2, textures: 1.25, renderTargets: 0 });
  });

  it('fit #97’s parcels on every preset: the frame within its factors, the grass and the trees within their own allowances, no higher than needed', () => {
    for (const preset of QUALITY_PRESET_NAMES) {
      const { before, after } = PARCEL_FRAME[preset];
      for (const view of NAMES) {
        const a = after[view];
        const where = `${preset} ${view}`;
        const budget = RENDER_BUDGETS[preset][view];
        expect(a.calls, where).toBeLessThanOrEqual(budget.calls);
        // The rest of the frame's triangles within the preset's factor, the grass's and the trees' within their allowances.
        expect(a.triangles - a.grassTriangles - a.treeTriangles, where).toBeLessThanOrEqual(budget.triangles);
        expect(a.grassTriangles, where).toBeLessThanOrEqual(GRASS_TRIANGLES[preset]);
        expect(a.treeTriangles, where).toBeLessThanOrEqual(TREE_TRIANGLES[preset]);
        expect(a.grassTriangles + a.treeTriangles, where).toBeLessThanOrEqual(a.triangles);
        // The calls move only by what the hamlets' lots and machines put in the slots in view.
        expect(Math.abs(a.calls - before[view].calls), where).toBeLessThanOrEqual(14);
      }
      // The trees' allowance is their worst view rounded up to 10 000: no higher than needed.
      const worst = Math.max(...NAMES.map((view) => after[view].treeTriangles));
      expect(TREE_TRIANGLES[preset], preset).toBe(Math.ceil(worst / 10_000) * 10_000);
    }
    // Low's grass is none, and its trees are what took its portal over its 1.15×.
    expect(PARCEL_FRAME.low.after.portal.triangles).toBeGreaterThan(RENDER_BUDGETS.low.portal.triangles);
    // High at the paddies: frame, grass and trees within 1.5 M.
    expect(RENDER_BUDGETS.high.paddies.triangles + GRASS_TRIANGLES.high + TREE_TRIANGLES.high).toBeLessThanOrEqual(GRASS_HIGH_PADDIES_TRIANGLES);
    // The triangle factors are unraised by it.
    expect([BUDGET_FACTORS.low.triangles, BUDGET_FACTORS.medium.triangles, BUDGET_FACTORS.high.triangles, BUDGET_FACTORS.ultra.triangles]).toEqual([
      1.15, 2.3, 3.55, 4.05,
    ]);
  });

  it('fit #98’s hamlet on every preset with no raise: fewer calls and less grass than #97’s at both views it changes', () => {
    for (const preset of QUALITY_PRESET_NAMES) {
      for (const view of ['village', 'station'] as const) {
        const now = HAMLET_FRAME[preset][view];
        const before = PARCEL_FRAME[preset].after[view];
        const budget = RENDER_BUDGETS[preset][view];
        const where = `${preset} ${view}`;
        expect(now.calls, where).toBeLessThanOrEqual(budget.calls);
        expect(now.calls, where).toBeLessThan(before.calls);
        expect(now.triangles - now.grassTriangles - now.treeTriangles, where).toBeLessThanOrEqual(budget.triangles);
        expect(now.grassTriangles, where).toBeLessThanOrEqual(before.grassTriangles / 3);
        expect(now.treeTriangles, where).toBeLessThanOrEqual(before.treeTriangles);
      }
    }
  });

  it('fit #99’s walls, hedges and shrine on every preset: a draw per slot and cascade over #98’s frame, Medium’s calls raised to 1.5× and High’s to 1.94×', () => {
    for (const preset of QUALITY_PRESET_NAMES) {
      for (const view of ['village', 'station'] as const) {
        const now = EDGES_FRAME[preset][view];
        const before = HAMLET_FRAME[preset][view];
        const budget = RENDER_BUDGETS[preset][view];
        const where = `${preset} ${view}`;
        expect(now.calls, where).toBeLessThanOrEqual(budget.calls);
        expect(now.calls - before.calls, where).toBeLessThanOrEqual(8);
        expect(now.triangles - now.grassTriangles - now.treeTriangles, where).toBeLessThanOrEqual(budget.triangles);
        expect(now.grassTriangles, where).toBeLessThanOrEqual(GRASS_TRIANGLES[preset]);
        expect(now.treeTriangles, where).toBeLessThanOrEqual(TREE_TRIANGLES[preset]);
      }
    }
    expect([BUDGET_FACTORS.low.calls, BUDGET_FACTORS.medium.calls, BUDGET_FACTORS.high.calls, BUDGET_FACTORS.ultra.calls]).toEqual([1.15, 1.5, 1.94, 2]);
  });

  it('fit #100’s placed trees, machines and props on every preset with no raise: no draw of their own, and only trees among the added triangles', () => {
    for (const preset of QUALITY_PRESET_NAMES) {
      for (const view of ['village', 'station'] as const) {
        const now = PLACEMENT_FRAME[preset][view];
        const before = EDGES_FRAME[preset][view];
        const budget = RENDER_BUDGETS[preset][view];
        const where = `${preset} ${view}`;
        const rest = (f: typeof now): number => f.triangles - f.grassTriangles - f.treeTriangles;
        expect(now.calls, where).toBeLessThanOrEqual(budget.calls);
        expect(Math.abs(now.calls - before.calls), where).toBeLessThanOrEqual(2);
        expect(rest(now), where).toBeLessThanOrEqual(budget.triangles);
        expect(Math.abs(rest(now) - rest(before)), where).toBeLessThanOrEqual(300);
        expect(now.grassTriangles, where).toBe(before.grassTriangles);
        expect(now.treeTriangles, where).toBeLessThanOrEqual(TREE_TRIANGLES[preset]);
      }
    }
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
      for (const view of NAMES) expect(SURFACE_PROGRAMS.after[preset], `${preset} ${view}`).toBeLessThanOrEqual(RENDER_BUDGETS[preset][view].programs);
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

  it('have a CI-runner trend reference at every reference view', () => {
    expect(Object.keys(CI_TREND_REFERENCE)).toEqual(NAMES);
    for (const name of NAMES) {
      const t = CI_TREND_REFERENCE[name];
      expect(t.samples, name).toBeGreaterThan(40);
      expect(t.p10, name).toBeGreaterThan(0);
      expect(t.p10, name).toBeLessThanOrEqual(t.p50);
      expect(t.p50, name).toBeLessThanOrEqual(t.p90);
    }
  });
});
