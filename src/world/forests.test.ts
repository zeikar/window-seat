import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, ORCHARD_TREE_PITCH_M, TREE_SHAPES, UNDERGROWTH, WOOD_CARDS } from '../config';
import { biomeWeights, emptyWeights } from './biomes';
import { generateForest, TREE_KINDS, TREE_MARGIN_M as TREE_MARGIN, treeDepth, type TreeKind } from './forests';
import { chunkStart } from './generate';
import { landUseIn } from './landuse';
import { featuresIn } from './line';
import { clearOfFeatures } from './villages';

const SEEDS = [1, 7, 2024, 31337, 0xdeadbeef];
/** 200 seeds, spread over the uint32 range. */
const MANY_SEEDS = Array.from({ length: 200 }, (_, i) => (Math.imul(i + 1, 0x9e3779b1) >>> 0) % 0xffffffff);

describe('forests', () => {
  it('are deterministic, and a window holds exactly the trees of the chunks it spans', () => {
    for (const seed of SEEDS) {
      // The first chunks with forest trees.
      let k = 0;
      while (generateForest(seed, chunkStart(k), chunkStart(k + 1)).length < 50) k++;
      const a = generateForest(seed, chunkStart(k), chunkStart(k + 1));
      generateForest(seed, chunkStart(k + 30), chunkStart(k + 31));
      expect(generateForest(seed, chunkStart(k), chunkStart(k + 1))).toEqual(a);
      const from = chunkStart(k) - 77.5;
      const to = chunkStart(k) + 93.25;
      const whole = generateForest(seed, from, to).map((t) => `${t.kind} ${(t.x + from).toFixed(6)} ${t.lateral}`);
      const parts = [
        ...generateForest(seed, from, chunkStart(k)).map((t) => ({ ...t, x: t.x + from })),
        ...generateForest(seed, chunkStart(k), to).map((t) => ({ ...t, x: t.x + chunkStart(k) })),
      ].map((t) => `${t.kind} ${t.x.toFixed(6)} ${t.lateral}`);
      expect(parts.sort()).toEqual(whole.sort());
    }
  });

  it('grow denser with the forest weight, the most in a forest core, and none where neither the forest nor the mountain weighs', () => {
    // Bins: exactly 0, then (0, 0.25), [0.25, 0.5), [0.5, 0.75), [0.75, 1), exactly 1.
    const BINS = 6;
    const bin = (w: number): number => (w === 0 ? 0 : w === 1 ? 5 : 1 + Math.floor(w * 4));
    const count = new Array<number>(BINS).fill(0);
    const metres = new Array<number>(BINS).fill(0);
    let outside = 0;
    const weights = emptyWeights();
    for (const seed of SEEDS) {
      for (let k = 0; k < 300; k++) {
        const start = chunkStart(k);
        for (let s = 2.5; s < CHUNK_LENGTH; s += 5) {
          const b = bin(biomeWeights(seed, start + s, weights).forest);
          metres[b] = (metres[b] ?? 0) + 5;
        }
        for (const t of generateForest(seed, start, start + CHUNK_LENGTH)) {
          const w = biomeWeights(seed, start + t.x, weights);
          if (w.forest + w.mountain === 0) outside++;
          const b = bin(w.forest);
          count[b] = (count[b] ?? 0) + 1;
        }
      }
    }
    // The mountains' woods stand where the forest weighs 0, so only the woods' weight has none.
    expect(outside).toBe(0);
    const density = count.map((c, i) => (c / (metres[i] || 1)) * 100);
    for (let i = 2; i < density.length; i++) expect(density[i], `bin ${i}: ${density}`).toBeGreaterThan((density[i - 1] ?? 0) * 0.9);
    expect(density.at(-1)).toBeGreaterThan(3 * (density[1] ?? 0));
    expect(density.at(-1)).toBeGreaterThan(100);
  });

  it('keeps every tree’s crown inside a forest, orchard or grove parcel, a margin in and clear of the line’s features, planted as its kind (200 seeds)', () => {
    const kinds = new Set<string>();
    const parcelKinds = new Set<string>();
    const problems: string[] = [];
    const plantable: Record<string, readonly TreeKind[]> = {
      forest: ['cedar', 'broadleaf', 'bush', 'bamboo'],
      orchard: ['bush'],
      grove: ['bamboo', 'broadleaf', 'bush'],
    };
    for (const seed of MANY_SEEDS) {
      for (const k of [2, 6, 13, 21, 30]) {
        const start = chunkStart(k);
        const end = chunkStart(k + 1);
        const parcels = landUseIn(seed, start - CHUNK_LENGTH, end + CHUNK_LENGTH).parcels;
        const features = featuresIn(seed, start - 600, end + 600);
        for (const t of generateForest(seed, start, end)) {
          kinds.add(t.kind);
          const x = start + t.x;
          const where = `${t.kind} at ${x}, ${t.lateral}, seed ${seed}`;
          if (t.under) {
            expect(t.kind).toBe('bush');
            expect(t.crown / t.height).toBeGreaterThanOrEqual(UNDERGROWTH.crown[0]);
            expect(t.crown / t.height).toBeLessThanOrEqual(UNDERGROWTH.crown[1]);
          } else if (t.card) expect(t.crown).toBeCloseTo((t.height * WOOD_CARDS[t.card].wide) / 2.12, 9);
          else expect(t.crown).toBeCloseTo(t.height * TREE_SHAPES[t.kind].crown, 9);
          // A card is flat (treeDepth).
          const deep = treeDepth(t);
          const holder = parcels.find(
            (p) => x - t.crown >= p.x0 && x + t.crown <= p.x1 && t.lateral - deep >= p.lateral0 && t.lateral + deep <= p.lateral1,
          );
          if (!holder) {
            problems.push(`${where}: not inside a parcel`);
            continue;
          }
          parcelKinds.add(holder.kind);
          if (t.card !== 'ferns' && !plantable[holder.kind]?.includes(t.kind)) problems.push(`${where}: in a ${holder.kind} parcel`);
          const m = TREE_MARGIN - 1e-9;
          if (x - t.crown < holder.x0 + m || x + t.crown > holder.x1 - m || t.lateral - deep < holder.lateral0 + m || t.lateral + deep > holder.lateral1 - m) {
            problems.push(`${where}: within the margin of its ${holder.kind} parcel`);
          }
          if (!clearOfFeatures(features, x - t.crown, x + t.crown, t.lateral - deep, t.lateral + deep)) problems.push(`${where}: in a feature's exclusion`);
        }
      }
    }
    expect(problems).toEqual([]);
    expect([...kinds].sort()).toEqual([...TREE_KINDS].sort());
    expect([...parcelKinds].sort()).toEqual(['forest', 'grove', 'orchard']);
  });

  it('stands an orchard’s trees in straight rows, a little over ORCHARD_TREE_PITCH_M apart along and across the line', () => {
    let orchards = 0;
    // Distinct values evenly spaced: every gap a whole number of the least, which is the pitch stretched to fit.
    const expectGrid = (values: number[], where: string): void => {
      const distinct = [...new Set(values.map((v) => Math.round(v * 1e6) / 1e6))].sort((a, b) => a - b);
      if (distinct.length < 2) return;
      const gaps = distinct.slice(1).map((v, i) => v - (distinct[i] as number));
      const step = Math.min(...gaps);
      expect(step, where).toBeGreaterThanOrEqual(ORCHARD_TREE_PITCH_M - 1e-6);
      expect(step, where).toBeLessThan(1.5 * ORCHARD_TREE_PITCH_M);
      for (const g of gaps) expect(Math.abs(g / step - Math.round(g / step)), where).toBeLessThan(1e-4);
    };
    for (const seed of SEEDS) {
      for (let k = 0; k < 120; k++) {
        const start = chunkStart(k);
        const trees = generateForest(seed, start, chunkStart(k + 1));
        for (const p of landUseIn(seed, start, chunkStart(k + 1)).parcels) {
          if (p.kind !== 'orchard') continue;
          const mine = trees.filter((t) => start + t.x >= p.x0 && start + t.x < p.x1 && t.lateral >= p.lateral0 && t.lateral < p.lateral1);
          if (mine.length < 4) continue;
          orchards++;
          for (const t of mine) expect(t.kind).toBe('bush');
          expectGrid(mine.map((t) => start + t.x), `seed ${seed} orchard ${p.id} along`);
          expectGrid(mine.map((t) => t.lateral), `seed ${seed} orchard ${p.id} across`);
        }
      }
    }
    expect(orchards).toBeGreaterThan(5);
  });
});
