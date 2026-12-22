import { describe, expect, it } from 'vitest';
import { POLE_CABLE_BOX_SHARE, POLE_TRANSFORMER_SHARE, STRUCTURE_GAUGE } from '../config';
import { gaugeIntrusion, type Footprint } from './gauge';
import { generateChunk } from './generate';
import { featuresIn } from './line';
import { poleCarries, poleFittingFootprints } from './poles';

/** 24 seeds spread over the range, and the chunks each is swept over. */
const SEEDS = Array.from({ length: 24 }, (_, i) => (i * 2654435761 + 7) >>> 0);

describe('pole fittings', () => {
  it('hang on the chunk’s own poles, every pole its hardware, the same whenever it is made', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      for (let index = -4; index < 12; index++) {
        const { near } = generateChunk(seed, index);
        expect(near.poleFittings.filter((f) => f.kind === 'hardware').map((f) => f.pole)).toEqual(near.poles.map((p) => p.index));
        for (const f of near.poleFittings) {
          const pole = near.poles.find((p) => p.index === f.pole);
          expect([f.x, f.lateral]).toEqual([pole?.x, pole?.lateral]);
        }
        for (const p of near.poles) {
          const carried = near.poleFittings.filter((f) => f.pole === p.index && f.kind !== 'hardware').map((f) => f.kind);
          expect(carried).toEqual([poleCarries(seed, p.index)].filter((k) => k !== null));
        }
        expect(generateChunk(seed, index).near.poleFittings).toEqual(near.poleFittings);
      }
    }
  });

  it('come in the shares asked for, transformers on either side', () => {
    const count = { transformer: 0, 'cable-box': 0 };
    const sides = { 1: 0, [-1]: 0 };
    const n = 20_000;
    for (let k = -n / 2; k < n / 2; k++) {
      const kind = poleCarries(7, k);
      if (kind) count[kind]++;
    }
    expect(count.transformer / n).toBeCloseTo(POLE_TRANSFORMER_SHARE, 1);
    expect(count['cable-box'] / n).toBeCloseTo((1 - POLE_TRANSFORMER_SHARE) * POLE_CABLE_BOX_SHARE, 1);
    for (let index = 0; index < 60; index++) {
      for (const f of generateChunk(7, index).near.poleFittings) if (f.kind === 'transformer') sides[f.side]++;
    }
    expect(Math.min(sides[1], sides[-1])).toBeGreaterThan(10);
  });

  it('stand clear of the structure gauge and of every station, tunnel, bridge and crossing, over 24 seeds', () => {
    const kinds = new Map<string, number>();
    const problems: string[] = [];
    for (const [i, seed] of SEEDS.entries()) {
      for (let index = i * 9 - 60; index < i * 9 - 60 + 40; index++) {
        const chunk = generateChunk(seed, index);
        const out: Footprint[] = [];
        poleFittingFootprints(chunk, out);
        for (const f of out) {
          kinds.set(f.kind, (kinds.get(f.kind) ?? 0) + 1);
          if (gaugeIntrusion(f, chunk.start)) problems.push(`${f.kind} of chunk ${index}, seed ${seed}: in the gauge`);
          // Well clear of it, not by a hair: nothing hangs over the train's side of the poles.
          if (f.lateral0 < 2 * Math.max(...STRUCTURE_GAUGE.map((p) => p.halfWidth))) problems.push(`${f.kind} of chunk ${index}, seed ${seed}: ${f.lateral0} m out`);
          if (featuresIn(seed, chunk.start + f.x0, chunk.start + f.x1).length > 0) problems.push(`${f.kind} of chunk ${index}, seed ${seed}: in a feature`);
        }
      }
    }
    expect(problems).toEqual([]);
    expect([...kinds.keys()].sort()).toEqual(['pole-cable-box', 'pole-hardware', 'pole-transformer']);
    for (const [kind, n] of kinds) expect(n, kind).toBeGreaterThan(200);
  });
});
