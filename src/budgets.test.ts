import { describe, expect, it } from 'vitest';
import {
  BUDGET_FACTORS,
  CI_TREND_REFERENCE,
  budgetOverruns,
  EXPECTED_RENDER_TARGETS,
  GTAO_ADDS,
  frameTimes,
  LOW_PATH_CANDIDATES,
  LOW_P90_BUDGET_FACTOR,
  percentile,
  PRE_EPIC_BASELINE,
  RENDER_BUDGETS,
  REFERENCE_SEED,
  SKY_LIGHT_RENDER_TARGETS,
  SURFACE_PROGRAMS,
  REFERENCE_VIEWS,
  referenceQuery,
  type ReferenceViewName,
} from '../e2e/budgets';
import { QUALITY_PRESETS } from './config';
import { surfaceDefineCombinations } from './materials';
import { SKY_LIGHT_GPU_TARGETS } from './render/light/ibl';
import { QUALITY_PRESET_NAMES } from './render/quality';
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

  it('hold draw calls to PLAN §6’s limits over the pre-epic baseline: Low 1.15×, High 1.85×', () => {
    for (const name of NAMES) {
      const base = PRE_EPIC_BASELINE.counts[name].calls;
      expect(RENDER_BUDGETS.low[name].calls, name).toBeLessThanOrEqual(base * 1.15);
      expect(RENDER_BUDGETS.high[name].calls, name).toBeLessThanOrEqual(base * 1.85);
    }
    expect(BUDGET_FACTORS.low.calls).toBe(1.15);
    expect(BUDGET_FACTORS.high.calls).toBe(1.85);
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

  it('give Low no render target (no shadows, no post), and every HDR preset its scene target, a shadow map per sun cascade and GTAO’s two', () => {
    for (const preset of QUALITY_PRESET_NAMES) {
      const { renderPath, shadows, gtao } = QUALITY_PRESETS[preset];
      const expected = renderPath === 'hdr' ? 1 + shadows.cascades + (gtao.resolution > 0 ? GTAO_ADDS.renderTargets : 0) : 0;
      expect(EXPECTED_RENDER_TARGETS[preset], preset).toBe(expected);
    }
    expect(QUALITY_PRESETS.low.shadows.cascades).toBe(0);
    expect(BUDGET_FACTORS.low.renderTargets).toBe(0);
    // Each HDR preset's room is one target per pass of PLAN §6's table, GTAO's two counted as two.
    for (const preset of QUALITY_PRESET_NAMES) {
      const p = QUALITY_PRESETS[preset];
      if (p.renderPath !== 'hdr') continue;
      const passes =
        1 + p.shadows.cascades + (p.gtao.resolution > 0 ? GTAO_ADDS.renderTargets : 0) + (p.bloom ? 1 : 0) + (p.shafts > 0 ? 1 : 0) + (p.water.reflection > 0 ? 1 : 0);
      expect(BUDGET_FACTORS[preset].renderTargets, preset).toBe(passes);
    }
  });

  it('hold programs and textures to PLAN §6’s limits above Low: the sky light’s (#54) on Medium and High', () => {
    expect(BUDGET_FACTORS.medium.programs).toBe(1.85);
    expect(BUDGET_FACTORS.high.programs).toBe(1.85);
    expect(BUDGET_FACTORS.ultra.programs).toBe(2);
    expect(BUDGET_FACTORS.medium.textures).toBe(2.45);
    expect(BUDGET_FACTORS.high.textures).toBe(2.6);
    expect(BUDGET_FACTORS.ultra.textures).toBe(3);
    // The sky light's 46 programs and the interior's 29 (Medium) and 31 (High) textures, exactly.
    for (const preset of ['medium', 'high'] as const) expect(RENDER_BUDGETS[preset].station.programs, preset).toBe(46);
    expect(RENDER_BUDGETS.medium.interior.textures).toBe(29);
    expect(RENDER_BUDGETS.high.interior.textures).toBe(31);
  });

  it('record the sky light’s targets: its GPU set on every preset with a PMREM, none on Low', () => {
    for (const preset of QUALITY_PRESET_NAMES) {
      expect(SKY_LIGHT_RENDER_TARGETS[preset], preset).toBe(QUALITY_PRESETS[preset].pmremSize > 0 ? SKY_LIGHT_GPU_TARGETS : 0);
    }
    expect(SKY_LIGHT_RENDER_TARGETS.low).toBe(0);
  });

  it('hold the surface material’s added programs to its define combinations, within every preset’s budget', () => {
    expect(SURFACE_PROGRAMS.combinations).toBe(surfaceDefineCombinations());
    for (const preset of QUALITY_PRESET_NAMES) {
      const added = SURFACE_PROGRAMS.after[preset] - SURFACE_PROGRAMS.before[preset];
      expect(added, preset).toBeGreaterThanOrEqual(0);
      expect(added, preset).toBeLessThanOrEqual(SURFACE_PROGRAMS.combinations);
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
