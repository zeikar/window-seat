import { describe, expect, it } from 'vitest';
import { cuttingsIn, groundAt } from './cutting';
import { CUTTING, GROVE_MANTLE, MIXED_WOOD, QUALITY_PRESETS, WOOD_CARDS, WOOD_MANTLE, WOOD_SEEN_M, WOOD_WALLS, WOODS } from '../config';
import { biomeWeights } from './biomes';
import { generateForest, isWall, type Tree, woodOf } from './forests';
import { chunkStart, generateChunk } from './generate';
import { landUseIn, parcelRow } from './landuse';
import { featuresIn } from './line';
import { clearOfFeatures, clearRun } from './villages';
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

  it('close with a wall in place of the trees behind it, without a gap along it: a mixed one by the line alone, and in the light (#351)', () => {
    let walls = 0;
    let bright = 0;
    for (const seed of SEEDS) {
      const [from, to] = [chunkStart(0), chunkStart(120)];
      for (const p of landUseIn(seed, from, to).parcels) {
        if (p.kind !== 'forest' || p.lateral0 > 30 || p.x0 < from || p.x1 > to) continue;
        const wood = woodOf(seed, p)!;
        const trees = generateForest(seed, p.x0, p.x1).filter((t) => t.lateral > p.lateral0 && t.lateral < p.lateral1);
        const cards = trees.filter((t) => isWall(t.card)).sort((a, b) => a.x - b.x);
        if (cards.length < 2) continue;
        if (isDark(wood)) walls++;
        else bright++;
        const { card } = WOOD_WALLS[wood];
        for (const [i, t] of cards.entries()) {
          expect(t.card).toBe(card);
          const half = (t.height * WOOD_CARDS[card].wide) / 2;
          if (i > 0) expect(t.x - half, `seed ${seed}, ${p.x0 + t.x}`).toBeLessThan(cards[i - 1]!.x + (cards[i - 1]!.height * WOOD_CARDS[card].wide) / 2);
        }
        // Between its ends nothing is planted behind it.
        const back = Math.max(...cards.map((t) => t.lateral)) + 1;
        const ends = [cards[0]!, cards.at(-1)!].map((t, i) => t.x + (i * 2 - 1) * ((t.height * WOOD_CARDS[card].wide) / 2 - (isDark(wood) ? 10.5 : MIXED_WOOD.endsM)));
        expect(trees.filter((t) => t.lateral > back && t.x > ends[0]! && t.x < ends[1]!)).toEqual([]);
      }
    }
    expect(walls).toBeGreaterThan(20);
    expect(bright).toBeGreaterThan(40);
  });

  /** The bright mixed woods by the line, whole, with what stands on each and on the parcels behind it. */
  const mixed = SEEDS.flatMap((seed) => {
    const [from, to] = [chunkStart(0), chunkStart(120)];
    return landUseIn(seed, from, to).parcels
      .filter((p) => p.kind === 'forest' && parcelRow(p) === 0 && p.x0 > from && p.x1 < to && woodOf(seed, p) === 'mixed')
      .map((p) => {
        const all = generateForest(seed, p.x0, p.x1);
        return { seed, p, trees: all.filter((t) => t.lateral > p.lateral0 && t.lateral < p.lateral1), behind: all.filter((t) => t.lateral > p.lateral1) };
      });
  });

  it('bright and mixed have brush in layers at their feet, so that their floor shows in gaps alone, on Low as well, which leaves some of it out (#351)', () => {
    let woods = 0;
    let open = 0;
    let openLow = 0;
    let brushes = 0;
    let brushesLow = 0;
    let all = 0;
    for (const { seed, p, trees } of mixed) {
      if (cuttingsIn(seed, p.x0, p.x1).length > 0 || clearRun(featuresIn(seed, p.x0 - 30, p.x1 + 30), p.x0, p.x1, p.lateral0, p.lateral1).some((x, i) => x !== [p.x0, p.x1][i])) continue;
      woods++;
      const brush = trees.filter((t) => t.card === 'brush');
      expect(Math.min(...brush.map((t) => t.lateral)), `${seed} ${p.x0}`).toBeLessThan(p.lateral0 + 4);
      expect(Math.max(...brush.map((t) => t.lateral)), `${seed} ${p.x0}`).toBeGreaterThan(p.lateral0 + 17);
      // Looking straight out: two of the wood's low leaves at least stand one behind the other before almost any spot.
      const low = trees.filter((t) => t.card === 'brush' || t.card === 'ferns' || t.card === 'sapling' || t.under);
      for (let x = 3; x < p.x1 - p.x0 - 3; x += 1) {
        all++;
        const here = low.filter((t) => Math.abs(t.x - x) < 0.9 * t.crown);
        if (here.length < 2) open++;
        if (here.filter((t) => (t.rank ?? 0) < QUALITY_PRESETS.low.trees.banks).length < 2) openLow++;
      }
      brushes += brush.length;
      brushesLow += brush.filter((t) => (t.rank ?? 0) < QUALITY_PRESETS.low.trees.banks).length;
      // The front layer is there on every preset.
      for (const t of brush) if (t.lateral < p.lateral0 + 4) expect(t.rank ?? 0).toBe(0);
    }
    expect(woods).toBeGreaterThan(20);
    expect(open / all).toBeLessThan(0.02);
    expect(openLow / all).toBeLessThan(0.04);
    expect(brushesLow / brushes).toBeLessThan(0.87);
  });

  it('bright and mixed stand in clumps of uneven height, and not behind their wall or where another’s hides them (#351)', () => {
    let clumps = 0;
    let uneven = 0;
    for (const { seed, p, trees, behind } of mixed) {
      const walls = trees.filter((t) => t.card === 'mixedWall');
      const tall = trees.filter((t) => t.card === 'oak' || (!t.card && !t.under));
      for (const t of tall) expect(t.card === 'oak' ? t.kind : 'broadleaf').toBe('broadleaf');
      const [x0, x1] = [Math.min(...walls.map((t) => t.x)), Math.max(...walls.map((t) => t.x))];
      if (walls.length < 4) continue;
      const before = tall.filter((t) => t.x > x0 + 10 && t.x < x1 - 10).sort((a, b) => a.x - b.x);
      if (before.length < 6) continue;
      // How uneven the gaps between them are, as the mean of their squares to the square of their mean: 1.7 with each tree in its own cell.
      const gaps = before.slice(1).map((t, i) => t.x - before[i]!.x);
      const mean = gaps.reduce((sum, g) => sum + g, 0) / gaps.length;
      uneven += gaps.reduce((sum, g) => sum + g * g, 0) / gaps.length / mean ** 2;
      clumps++;
      const far = WOOD_SEEN_M + 1;
      expect(behind.filter((t) => t.lateral < p.lateral1 + 30 && t.x > x0 + far && t.x < x1 - far && woodAt(seed, p.x0 + t.x) === 'mixed' && !t.fruit && landUseIn(seed, p.x0 + t.x, p.x0 + t.x + 1).parcels.some((q) => parcelRow(q) === 1 && q.kind === 'forest' && woodOf(seed, q) === 'mixed' && q.x0 < p.x0 + t.x && q.x1 > p.x0 + t.x && q.lateral1 > t.lateral)), `${seed} ${p.x0}`).toEqual([]);
    }
    expect(clumps).toBeGreaterThan(20);
    expect(uneven / clumps).toBeGreaterThan(2);
  });

  it('bright and mixed are planted alike whichever part of them is asked for (#351)', () => {
    let asked = 0;
    for (const { seed, p } of mixed.filter((_, i) => i % 3 === 0)) {
      const at = (from: number, to: number): string[] => generateForest(seed, from, to).map((t) => `${(t.x + from).toFixed(6)} ${t.lateral} ${t.height} ${t.ground?.toFixed(6)} ${t.card} ${t.rank}`);
      const cuts = [p.x0 - 60, p.x0 - 27, p.x0 - 11, p.x0, p.x0 + 14, p.x0 + 31, (p.x0 + p.x1) / 2, p.x1 - 17, p.x1, p.x1 + 24, p.x1 + 60].sort((a, b) => a - b);
      expect(cuts.slice(1).flatMap((to, i) => at(cuts[i]!, to)).sort()).toEqual(at(p.x0 - 60, p.x1 + 60).sort());
      asked++;
    }
    expect(asked).toBeGreaterThan(8);
  });

  it('are planted chunk by chunk as they are from end to end (#351)', () => {
    for (const seed of [13, 31337]) {
      const at = (from: number, to: number): string[] => generateForest(seed, from, to).map((t) => `${(t.x + from).toFixed(5)} ${t.lateral} ${t.height} ${t.card} ${t.rank}`);
      expect(Array.from({ length: 15 }, (_, i) => at(chunkStart(i), chunkStart(i + 1))).flat().sort()).toEqual(at(chunkStart(0), chunkStart(15)).sort());
    }
  });

  /** The plantations by the line, whole, with what stands on each. */
  const plantations = [...SEEDS, 11, 58].flatMap((seed) => {
    const [from, to] = [chunkStart(0), chunkStart(120)];
    return landUseIn(seed, from, to).parcels
      .filter((p) => p.kind === 'forest' && parcelRow(p) === 0 && p.x0 > from && p.x1 < to && woodOf(seed, p) === 'sugi')
      .map((p) => ({ seed, p, trees: generateForest(seed, p.x0, p.x1).filter((t) => t.lateral > p.lateral0 && t.lateral < p.lateral1) }));
  });

  it('of cedar by the line are seen into: trees at many depths before the wall, none of them level with where their shadows are read (#289)', () => {
    let seen = 0;
    for (const { p, trees } of plantations) {
      const walls = trees.filter((t) => t.card === 'sugiWall');
      const boles = trees.filter((t) => t.card === 'boles');
      if (walls.length < 4) continue;
      seen++;
      expect(boles.length, `${p.x0}`).toBeGreaterThan((p.x1 - p.x0) / 12);
      const out = boles.map((t) => t.lateral);
      if (boles.length > 7) expect(Math.max(...out) - Math.min(...out), `${p.x0}`).toBeGreaterThan(3);
      const wall = Math.min(...walls.map((t) => t.lateral));
      for (const t of boles) {
        const clear = t.lateral + t.wallM! - WOOD_WALLS.sugi.clearM;
        expect(t.lateral).toBeLessThan(clear - 0.5);
        expect(clear).toBeLessThan(wall - 0.5);
      }
    }
    expect(seen).toBeGreaterThan(8);
  });

  it('of cedar over a cutting have no tree of theirs hanging in the air (#289)', () => {
    let onHills = 0;
    for (const { seed, p, trees } of plantations) {
      const cuttings = cuttingsIn(seed, p.x0, p.x1);
      for (const t of trees.filter((t) => t.card === 'boles' && t.ground)) {
        onHills++;
        for (const u of [-0.6, 0, 0.6]) expect(t.ground!).toBeLessThan(groundAt(cuttings, p.x0 + t.x + u * t.crown, t.lateral));
      }
    }
    expect(onHills).toBeGreaterThan(5);
  });

  it('of cedar over a cutting close on the hill’s top, not at its far foot (#289)', () => {
    let onTop = 0;
    for (const seed of [...SEEDS, 333, 9001, 123456]) {
      for (const c of cuttingsIn(seed, chunkStart(0), chunkStart(260))) {
        const { parcels } = landUseIn(seed, c.x0, c.x1);
        for (const p of parcels.filter((q) => q.kind === 'forest' && parcelRow(q) === 0 && woodOf(seed, q) === 'sugi')) {
          const walls = generateForest(seed, p.x0, p.x1).filter((t) => t.card === 'sugiWall' && t.lateral < p.lateral1);
          for (const t of walls) {
            const x = p.x0 + t.x;
            expect(t.lateral, `${seed} ${x}`).toBeLessThan(CUTTING.levelM + 2);
            const crest = groundAt([c], x, CUTTING.crestM);
            if (x < c.x0 + CUTTING.rampM + 6 || x > c.x1 - CUTTING.rampM - 6 || crest < 5) continue;
            onTop++;
            // Its crowns stand well over the crest, and its foot is in the hill.
            expect((t.ground ?? 0) + 0.45 * t.height, `${seed} ${x}`).toBeGreaterThan(crest + 0.5);
            expect(t.ground ?? 0).toBeLessThan(groundAt([c], x, t.lateral));
          }
        }
      }
    }
    expect(onTop).toBeGreaterThan(10);
  });

  it('of cedar have a whole tree before each end of their wall beside a level crossing too, clear of its road (#289)', () => {
    let ends = 0;
    for (const seed of [2024, 42, 9001, 123456, 1234]) {
      const [from, to] = [chunkStart(0), chunkStart(320)];
      for (const p of landUseIn(seed, from, to).parcels) {
        if (p.kind !== 'forest' || p.x0 <= from || p.x1 >= to || woodOf(seed, p) !== 'sugi') continue;
        const crossings = featuresIn(seed, p.x0 - 30, p.x1 + 30).filter((f) => f.kind === 'crossing' && !clearOfFeatures([f], p.x0, p.x1, p.lateral0, p.lateral1));
        if (crossings.length === 0) continue;
        const trees = generateForest(seed, p.x0, p.x1).filter((t) => t.lateral > p.lateral0 && t.lateral < p.lateral1);
        const walls = trees.filter((t) => t.card === 'sugiWall');
        for (const f of crossings) {
          const side = f.start + f.end < p.x0 + p.x1 ? 1 : -1;
          if (walls.length === 0) continue;
          const end = walls.map((t) => ({ t, x: t.x - side * t.height * WOOD_CARDS.sugiWall.wide / 2 })).sort((a, b) => side * (a.x - b.x))[0]!;
          ends++;
          const whole = trees.filter((t) => t.kind === 'cedar' && !t.card && side * (t.x - end.x) < 7);
          expect(whole.some((t) => t.lateral < end.t.lateral && Math.abs(t.x - end.x) < t.crown), `${seed} ${p.x0}`).toBe(true);
          if (parcelRow(p) > 0) continue;
          // And one by the line thins out there, all the way out.
          expect(whole.length, `${seed} ${p.x0}`).toBeGreaterThan(4);
          expect(Math.max(...whole.map((t) => t.lateral)) - Math.min(...whole.map((t) => t.lateral)), `${seed} ${p.x0}`).toBeGreaterThan(12);
        }
      }
    }
    expect(ends).toBeGreaterThan(16);
  });

  it('of cedar are planted alike whichever part of them is asked for, a crossing at their far end or not (#289)', () => {
    let asked = 0;
    for (const [seed, x] of [[9001, 13058], [9001, 13090], [2024, 16670], [2024, 16705], [333, 25085]] as const) {
      for (const p of landUseIn(seed, x - 100, x + 100).parcels.filter((q) => parcelRow(q) === 0 && woodOf(seed, q) === 'sugi')) {
        const at = (from: number, to: number): string[] => generateForest(seed, from, to).map((t) => `${(t.x + from).toFixed(6)} ${t.lateral} ${t.height} ${t.ground?.toFixed(6)}`);
        const cuts = [p.x0, p.x0 + 14, p.x0 + 31, (p.x0 + p.x1) / 2, p.x1 - 17, p.x1].sort((a, b) => a - b);
        expect(cuts.slice(1).flatMap((to, i) => at(cuts[i]!, to)).sort()).toEqual(at(p.x0, p.x1).sort());
        asked++;
      }
    }
    expect(asked).toBeGreaterThan(5);
  });

  it('of bamboo over a cutting are planted alike whichever part of them is asked for (#297)', () => {
    for (const [seed, x] of [[4, 17885], [2024, 19060]] as const) {
      const p = landUseIn(seed, x - 10, x + 10).parcels.find((q) => parcelRow(q) === 0 && q.x0 < x && q.x1 > x)!;
      expect(woodOf(seed, p)).toBe('bamboo');
      const at = (from: number, to: number): string[] => generateForest(seed, from, to).map((t) => `${(t.x + from).toFixed(6)} ${t.lateral} ${t.height} ${t.ground?.toFixed(6)}`);
      const cuts = [p.x0, p.x0 + 14, p.x0 + 31, (p.x0 + p.x1) / 2, p.x1 - 17, p.x1].sort((a, b) => a - b);
      expect(cuts.slice(1).flatMap((to, i) => at(cuts[i]!, to)).sort()).toEqual(at(p.x0, p.x1).sort());
    }
  });

  it('of cedar farther out have a whole tree before each end of their wall too (#289)', () => {
    let ends = 0;
    for (const seed of SEEDS) {
      const [from, to] = [chunkStart(0), chunkStart(120)];
      for (const p of landUseIn(seed, from, to).parcels) {
        if (p.kind !== 'forest' || parcelRow(p) === 0 || p.x0 <= from || p.x1 >= to || woodOf(seed, p) !== 'sugi') continue;
        const trees = generateForest(seed, p.x0, p.x1).filter((t) => t.lateral > p.lateral0 && t.lateral < p.lateral1);
        const walls = trees.filter((t) => t.card === 'sugiWall');
        for (const side of [0, 1]) {
          const inFrom = (t: { x: number }): number => (side === 0 ? t.x : p.x1 - p.x0 - t.x);
          const end = walls.map((t) => ({ t, at: inFrom(t) - (t.height * WOOD_CARDS.sugiWall.wide) / 2 })).sort((a, b) => a.at - b.at)[0];
          // Only where the row before it leaves this end to be seen.
          if (!end || end.at > 5) continue;
          ends++;
          expect(trees.some((t) => t.kind === 'cedar' && !t.card && t.lateral < end.t.lateral && inFrom(t) - t.crown < end.at && inFrom(t) + t.crown > end.at), `${seed} ${p.x0} ${side}`).toBe(true);
        }
      }
    }
    expect(ends).toBeGreaterThan(20);
  });

  it('of cedar by the line thin out at both ends in whole young trees and undergrowth, and hide where the wall ends (#289)', () => {
    let ends = 0;
    for (const { p, trees } of plantations) {
      const walls = trees.filter((t) => t.card === 'sugiWall');
      if (walls.length < 2) continue;
      for (const side of [0, 1]) {
        const inFrom = (t: { x: number }): number => (side === 0 ? t.x : p.x1 - p.x0 - t.x);
        const end = Math.min(...walls.map((t) => inFrom(t) - (t.height * WOOD_CARDS.sugiWall.wide) / 2));
        expect(end).toBeGreaterThan(WOOD_MANTLE.closeM.wall);
        const near = trees.filter((t) => inFrom(t) < 9);
        const whole = near.filter((t) => t.kind === 'cedar' && !t.card);
        // Clear of a road or a hill's foot, that is.
        if (near.length < 14) continue;
        ends++;
        expect(whole.length, `${p.x0} ${side}`).toBeGreaterThan(3);
        expect(near.some((t) => t.under), `${p.x0} ${side}`).toBe(true);
        const heights = whole.map((t) => t.height);
        expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(2);
        const wall = Math.min(...walls.map((t) => t.lateral));
        expect(whole.some((t) => t.lateral < wall && t.lateral > wall - 5 && inFrom(t) - t.crown < end && inFrom(t) + t.crown > end), `${p.x0} ${side}`).toBe(true);
      }
    }
    expect(ends).toBeGreaterThan(20);
  });

  it('of cedar have an edge of whole trees, uneven, before their wall where they are seen across the fields (#221)', () => {
    let edges = 0;
    for (const seed of [...SEEDS, 11, 58, 91]) {
      const [from, to] = [chunkStart(0), chunkStart(120)];
      const { parcels } = landUseIn(seed, from, to);
      for (const p of parcels) {
        if (p.kind !== 'forest' || parcelRow(p) === 0 || p.x0 < from || p.x1 > to || p.x1 - p.x0 < 40 || woodOf(seed, p) !== 'sugi') continue;
        // Not behind another wood.
        if (parcels.some((q) => q.kind === 'forest' && q.lateral1 <= p.lateral0 + 1e-6 && q.x1 > p.x0 && q.x0 < p.x1)) continue;
        const trees = generateForest(seed, p.x0, p.x1).filter((t) => t.lateral > p.lateral0 && t.lateral < p.lateral1);
        const walls = trees.filter((t) => isWall(t.card));
        const whole = trees.filter((t) => t.kind === 'cedar' && !t.card).sort((a, b) => a.x - b.x);
        if (walls.length < 2 || whole.length < 10) continue;
        edges++;
        expect(trees.some((t) => t.card === 'stand')).toBe(false);
        const heights = whole.map((t) => t.height);
        expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(5);
        // More of them stand over the wall than not, so that its level top is no outline.
        const top = Math.max(...walls.map((t) => t.height));
        expect(heights.filter((h) => h > top).length, `seed ${seed} at ${p.x0}`).toBeGreaterThan((p.x1 - p.x0) / 16);
      }
    }
    expect(edges).toBeGreaterThan(5);
  });

  /** Whether leaves of any of `canes` hang before the place `x`, `up` m high: a clump's do from some way under half its card's height up, over most of its width. */
  const hides = (canes: readonly Tree[], x: number, up: number): boolean => canes.some((t) => Math.abs(t.x - x) < 0.9 * t.crown && up > (t.ground ?? 0) + 0.43 * t.height && up < (t.ground ?? 0) + 0.95 * t.height);

  it('of bamboo thin out at both ends in lower culms and bushes, and hide where the wall ends (#297)', () => {
    let ends = 0;
    for (const seed of [...SEEDS, 11, 1999]) {
      const [from, to] = [chunkStart(0), chunkStart(120)];
      for (const p of landUseIn(seed, from, to).parcels) {
        if (p.x0 <= from || p.x1 >= to || woodOf(seed, p) !== 'bamboo') continue;
        const trees = generateForest(seed, p.x0, p.x1).filter((t) => t.lateral > p.lateral0 && t.lateral < p.lateral1);
        const walls = trees.filter((t) => t.card === 'caneWall');
        const canes = trees.filter((t) => t.card === 'cane');
        for (const side of [0, 1]) {
          const inFrom = (t: { x: number }): number => (side === 0 ? t.x : p.x1 - p.x0 - t.x);
          const end = walls.map((t) => ({ t, at: inFrom(t) - (t.height * WOOD_CARDS.caneWall.wide) / 2 })).sort((a, b) => a.at - b.at)[0];
          // Where a crossing or another feature takes this end it stands back from it, or where the row before hides it.
          if (!end || end.at > 5) continue;
          ends++;
          expect(end.at, `${seed} ${p.x0} ${side}`).toBeGreaterThan(GROVE_MANTLE.closeM.wall);
          const before = canes.filter((t) => t.lateral < end.t.lateral && t.lateral > end.t.lateral - 4.5 && inFrom(t) < 9);
          for (const up of [1, 2, 3, 4, 5]) expect(hides(before, end.t.x + (side === 0 ? -end.t.crown : end.t.crown), up), `${seed} ${p.x0} ${side}, ${up} m up`).toBe(true);
          expect(Math.min(...before.map((t) => t.height + (t.ground ?? 0))), `${seed} ${p.x0} ${side}`).toBeLessThan(6);
          if (parcelRow(p) > 0) continue;
          // And one by the line does so all the way out.
          const near = trees.filter((t) => inFrom(t) < 9 && !isWall(t.card));
          const low = near.filter((t) => t.card === 'cane' && t.height + (t.ground ?? 0) < WOOD_CARDS.cane.heightM[0]);
          expect(low.length, `${seed} ${p.x0} ${side}`).toBeGreaterThan(5);
          expect(Math.max(...low.map((t) => t.lateral)) - Math.min(...low.map((t) => t.lateral)), `${seed} ${p.x0} ${side}`).toBeGreaterThan(12);
          expect(near.some((t) => t.under), `${seed} ${p.x0} ${side}`).toBe(true);
        }
      }
    }
    expect(ends).toBeGreaterThan(30);
  });

  it('of bamboo over a cutting have culms before the side of every wall card that stands higher than the next (#297)', () => {
    let steps = 0;
    for (const seed of [...SEEDS, 2, 3, 5, 6, 8, 9, 10, 11, 12, 1999]) {
      const [from, to] = [chunkStart(0), chunkStart(160)];
      for (const p of landUseIn(seed, from, to).parcels) {
        const cuttings = cuttingsIn(seed, p.x0, p.x1);
        if (p.x0 <= from || p.x1 >= to || parcelRow(p) !== 0 || cuttings.length === 0 || woodOf(seed, p) !== 'bamboo') continue;
        const trees = generateForest(seed, p.x0, p.x1).filter((t) => t.lateral > p.lateral0 && t.lateral < p.lateral1);
        const walls = trees.filter((t) => t.card === 'caneWall').sort((a, b) => a.x - b.x);
        const canes = trees.filter((t) => t.card === 'cane' && t.lateral > p.lateral0 + 9);
        walls.slice(1).forEach((b, i) => {
          const a = walls[i]!;
          const [high, low] = (b.ground ?? 0) > (a.ground ?? 0) ? [b, a] : [a, b];
          // By the ground under them; a card has left its place where the wood is cleared.
          if (Math.abs(b.x - a.x) > 9 || (high.ground ?? 0) - (low.ground ?? 0) < 1) return;
          steps++;
          const side = high.x + Math.sign(low.x - high.x) * high.crown;
          const foot = groundAt(cuttings, p.x0 + side, high.lateral);
          for (const up of [2.5, 4, 6, 8]) expect(hides(canes, side, foot + up), `${seed} ${p.x0} ${side}, ${up} m up`).toBe(true);
        });
      }
    }
    expect(steps).toBeGreaterThan(20);
  });

  it('have young bamboo with leaves from near the ground on, and full-grown on its own feet (#297)', () => {
    const canes = [...SEEDS, 1999].flatMap((seed) => generateForest(seed, 0, chunkStart(120)).filter((t) => t.card === 'cane' && cuttingsIn(seed, t.x - 10, t.x + 10).length === 0));
    const stands = (t: Tree): number => t.height + (t.ground ?? 0);
    const young = canes.filter((t) => (t.ground ?? 0) < 0);
    expect(young.length).toBeGreaterThan(100);
    for (const t of young) {
      expect(stands(t)).toBeLessThan(WOOD_CARDS.cane.heightM[0]);
      expect(stands(t)).toBeGreaterThan(3.7);
      // Its plumes, which begin some way under the middle of the card, are below half of what is seen of it.
      expect(0.41 * t.height + t.ground!).toBeLessThan(0.41 * stands(t));
      if (stands(t) < 5.5) expect(0.41 * t.height + t.ground!).toBeLessThan(1.2);
    }
    for (const t of canes) if (stands(t) >= WOOD_CARDS.cane.heightM[0] && t.height < WOOD_CARDS.cane.heightM[1]) expect(t.ground ?? 0).toBeGreaterThanOrEqual(0);
  });

  it('darken the floor under the dark ones alone, and tell a grove’s from a plantation’s', () => {
    let dark = 0;
    let light = 0;
    for (let k = 0; k < 120; k++) {
      for (const s of generateChunk(7, k).middle.groundStrips) {
        if (s.cover !== 'forest') expect(s.dark === undefined || s.cover === 'grove').toBe(true);
        else if (s.dark) dark++;
        else light++;
        expect(s.grove === undefined || s.dark).toBe(true);
        if (s.cover === 'forest') expect(s.grove ?? false).toBe(woodAt(7, chunkStart(k) + (s.parcelX0 + s.parcelX1) / 2) === 'bamboo');
        if (s.cover === 'forest') expect(s.dark ?? false).toBe(isDark(woodAt(7, chunkStart(k) + (s.parcelX0 + s.parcelX1) / 2)));
      }
    }
    expect(dark).toBeGreaterThan(20);
    expect(light).toBeGreaterThan(20);
  });
});
