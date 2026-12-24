import { describe, expect, it } from 'vitest';
import { WOOD_CARDS, WOOD_WALLS, WOODS } from '../config';
import { biomeWeights } from './biomes';
import { generateForest, isWall, woodOf } from './forests';
import { chunkStart, generateChunk } from './generate';
import { landUseIn } from './landuse';
import { isDark, woodAt, type WoodKind } from './woods';

const SEEDS = [1, 4, 7, 2024, 31337];

describe('the woods (#197)', () => {
  it('are bright over more than half their length, and never dark twice in a row', () => {
    for (const seed of SEEDS) {
      let dark = 0;
      let all = 0;
      const runs: { kind: WoodKind; from: number }[] = [];
      for (let x = 0; x < 120_000; x += 10) {
        const kind = woodAt(seed, x);
        if (runs.at(-1)?.kind !== kind) runs.push({ kind, from: x });
        const w = biomeWeights(seed, x);
        if (w.forest + w.mountain < 0.5) continue;
        all++;
        if (isDark(kind)) dark++;
      }
      expect(dark / all).toBeGreaterThan(0.25);
      expect(dark / all).toBeLessThan(0.43);
      runs.forEach(({ kind }, i) => {
        if (i > 0 && isDark(kind)) expect(runs[i - 1]!.kind, `seed ${seed}`).toBe('mixed');
      });
      // A stretch is long enough to be seen as one, and short enough to come to an end.
      const lengths = runs.slice(1, -1).map((r, i) => runs[i + 2]!.from - r.from).filter((_, i) => isDark(runs[i + 1]!.kind));
      expect(Math.min(...lengths)).toBeGreaterThan(WOODS.cellM - WOODS.longerM / 2 - 2 * WOODS.strayM - 20);
      expect(Math.max(...lengths)).toBeLessThan(WOODS.cellM - WOODS.longerM / 2 + 2 * WOODS.strayM + 20);
    }
  });

  it('close with a wall in place of the trees behind it, without a gap along it, and never in a mixed one', () => {
    let walls = 0;
    for (const seed of SEEDS) {
      const [from, to] = [chunkStart(0), chunkStart(120)];
      for (const p of landUseIn(seed, from, to).parcels) {
        if (p.kind !== 'forest' || p.lateral0 > 30 || p.x0 < from || p.x1 > to) continue;
        const wood = woodOf(seed, p)!;
        const trees = generateForest(seed, p.x0, p.x1).filter((t) => t.lateral > p.lateral0 && t.lateral < p.lateral1);
        const cards = trees.filter((t) => isWall(t.card)).sort((a, b) => a.x - b.x);
        if (!isDark(wood)) {
          expect(cards).toEqual([]);
          continue;
        }
        if (cards.length < 2) continue;
        walls++;
        const card = WOOD_WALLS[wood as 'sugi' | 'bamboo'].card;
        for (const [i, t] of cards.entries()) {
          expect(t.card).toBe(card);
          const half = (t.height * WOOD_CARDS[card].wide) / 2;
          if (i > 0) expect(t.x - half, `seed ${seed}, ${p.x0 + t.x}`).toBeLessThan(cards[i - 1]!.x + (cards[i - 1]!.height * WOOD_CARDS[card].wide) / 2);
        }
        // Between its ends nothing is planted behind it.
        const back = Math.max(...cards.map((t) => t.lateral)) + 1;
        expect(trees.filter((t) => t.lateral > back && t.x > 14 && t.x < p.x1 - p.x0 - 14)).toEqual([]);
      }
    }
    expect(walls).toBeGreaterThan(20);
  });

  it('darken the floor under the dark ones alone', () => {
    let dark = 0;
    let light = 0;
    for (let k = 0; k < 120; k++) {
      for (const s of generateChunk(7, k).middle.groundStrips) {
        if (s.cover !== 'forest') expect(s.dark === undefined || s.cover === 'grove').toBe(true);
        else if (s.dark) dark++;
        else light++;
        if (s.cover === 'forest') expect(s.dark ?? false).toBe(isDark(woodAt(7, chunkStart(k) + (s.parcelX0 + s.parcelX1) / 2)));
      }
    }
    expect(dark).toBeGreaterThan(20);
    expect(light).toBeGreaterThan(20);
  });
});
