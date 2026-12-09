import { describe, expect, it } from 'vitest';
import {
  LOW_PATH_CANDIDATES,
  PRE_EPIC_BASELINE,
  REFERENCE_SEED,
  REFERENCE_VIEWS,
  referenceQuery,
  type ReferenceViewName,
} from '../e2e/budgets';
import { QUALITY_PRESETS } from './config';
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
