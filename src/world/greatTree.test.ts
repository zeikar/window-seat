import { describe, expect, it } from 'vitest';
import {
  CAMERA_ACROSS_AISLE,
  CAMERA_HEIGHT,
  FACING,
  GAUGE_BODY_HALF_WIDTH,
  LEAF_LIGHT,
  PLATFORM_BACK_LATERAL_M,
  PLATFORM_HEIGHT_M,
  STATION_BOARD_BOTTOM_M,
  STATION_BOARD_HEIGHT_M,
  STATION_BOARD_LATERAL_M,
  STATION_BOARD_WIDTH_M,
  STATION_EXIT_OFFSET_M,
  STATION_EXIT_WIDTH_M,
  WOOD_CARDS,
} from '../config';
import { clumpReach, CUT_FROM_M, greatTree, TREE_BUILDS, type GreatTree } from './greatTree';
import { nextStop } from './line';
import { FAR_MAKES, NEAR_MAKES, stationLook, treeBuild, type StationMake } from './stationLooks';
import { greatTreeOf } from './stations';

const SEEDS = Array.from({ length: 60 }, (_, i) => (i * 2654435761 + 7) >>> 0);
const MAKES = [...NEAR_MAKES, ...FAR_MAKES].filter((m): m is Exclude<StationMake, 'roof'> => m !== 'roof');
const TREES = MAKES.flatMap((make) => SEEDS.slice(0, 12).flatMap((seed, k) => ([1, -1] as const).map((side) => ({ make, tree: greatTree(seed, k, make, side, TREE_BUILDS[k % 4]!) }))));
/** Where a make's name board stands before the seat: with the loop between, or without. */
const boardOf = (make: StationMake): number => (FAR_MAKES.some((m) => m === make) ? FACING.boardM : STATION_BOARD_LATERAL_M);
const BOARD_TOP = PLATFORM_HEIGHT_M + STATION_BOARD_BOTTOM_M + STATION_BOARD_HEIGHT_M;

describe('which stations have a great tree (#300)', () => {
  it('is about one in three over a long ride, never two running and never one under a whole roof', () => {
    let trees = 0;
    let all = 0;
    for (const seed of SEEDS.slice(0, 20)) {
      let before = false;
      for (let k = 0; k < 120; k++) {
        const { tree, make } = stationLook(seed, k);
        if (tree) trees++;
        all++;
        expect(tree && before, `seed ${seed}, station ${k}`).toBe(false);
        expect(tree && make === 'roof').toBe(false);
        before = tree;
      }
    }
    expect(trees / all).toBeGreaterThan(0.27);
    expect(trees / all).toBeLessThan(0.4);
  });

  it('come at every other make, and leave the reference views as they are', () => {
    const makes = new Set<StationMake>();
    for (let k = 0; k < 400; k++) if (stationLook(7, k).tree) makes.add(stationLook(7, k).make);
    expect([...makes].sort()).toEqual([...MAKES].sort());
    for (const k of [0, 1]) expect(greatTreeOf(7, k, stationLook(7, k))).toBeNull();
  });
});

describe('the builds of great trees', () => {
  it('fall to them about evenly, never the same at two trees running, whichever is asked for first', () => {
    const count = new Map<string, number>();
    for (const seed of SEEDS.slice(0, 20)) {
      const at = Array.from({ length: 90 }, (_, k) => k).filter((k) => greatTreeOf(seed, k, stationLook(seed, k)));
      const builds = [...at].reverse().map((k) => treeBuild(seed, k)).reverse();
      expect(at.map((k) => greatTreeOf(seed, k, stationLook(seed, k))!.build)).toEqual(builds);
      builds.forEach((b, i) => {
        expect(b, `seed ${seed}, station ${at[i]}`).not.toBe(builds[i - 1]);
        count.set(b, (count.get(b) ?? 0) + 1);
      });
    }
    const all = [...count.values()].reduce((a, b) => a + b, 0);
    for (const b of TREE_BUILDS) expect(count.get(b)! / all, b).toBeGreaterThan(0.18);
  });

  it('are told apart by their trunks: how thick, how high they part, how far they lean', () => {
    const of = (b: string): GreatTree[] => TREES.map(({ tree }) => tree).filter((t) => t.build === b);
    for (const t of of('twin')) expect(t.limbs.filter((l) => l.kind === 'trunk').length).toBe(2);
    for (const t of of('leaning')) expect((t.limbs[0]!.points.at(-1)!.x - t.limbs[0]!.points[0]!.x) * t.inward).toBeGreaterThan(0.7);
    const girths = SEEDS.map((seed) => greatTree(seed, 1, 'old', 1, 'broad').limbs[0]!.points[3]!.r);
    expect(Math.max(...girths) / Math.min(...girths)).toBeGreaterThan(1.2);
    const fork = (t: GreatTree): number => t.limbs[0]!.points.at(-1)!.y;
    expect(Math.min(...of('upright').map(fork))).toBeGreaterThan(Math.min(...of('broad').map(fork)) + 0.3);
  });
});

describe('a great tree', () => {
  it('is the same whenever it is asked for, and no two alike', () => {
    expect(greatTree(7, 3, 'shelter', 1, 'twin')).toEqual(greatTree(7, 3, 'shelter', 1, 'twin'));
    expect(new Set(TREES.filter(({ make }) => make === 'old').map(({ tree }) => JSON.stringify(tree.limbs[1]))).size).toBe(24);
  });

  it('stands behind the platform, to one side of the board and off the way out, and leans in towards the stop', () => {
    for (const { make, tree } of TREES) {
      const { r } = tree.limbs[0]!.points[1]!;
      expect(tree.lateral - 1.3 * r).toBeGreaterThan(PLATFORM_BACK_LATERAL_M);
      expect(Math.abs(tree.x) - r, make).toBeGreaterThan(STATION_BOARD_WIDTH_M / 2 + 1);
      expect(Math.sign(tree.x)).toBe(-tree.inward);
      const way = Math.abs(Math.abs(tree.x) - STATION_EXIT_OFFSET_M) - r;
      if (Math.sign(tree.x) > 0) expect(way, make).toBeGreaterThan(STATION_EXIT_WIDTH_M / 2 - 0.4);
    }
  });

  it('keeps all its wood out of the train’s way, over a rider’s head, and grows from the trunk outwards', () => {
    for (const { make, tree } of TREES) {
      for (const { kind, points } of tree.limbs) {
        points.forEach((p, i) => {
          expect(p.r).toBeGreaterThan(0);
          expect(p.lateral - p.r, make).toBeGreaterThan(GAUGE_BODY_HALF_WIDTH + 1);
          if (kind === 'bough' && p.lateral + p.r < PLATFORM_BACK_LATERAL_M) expect(p.y - p.r, make).toBeGreaterThan(PLATFORM_HEIGHT_M + 1.9);
          if (kind !== 'trunk' && i > 0) expect(p.r).toBeLessThan(points[i - 1]!.r + 1e-9);
        });
      }
    }
  });

  it('has no bough cut by a card of leaves: each stands wholly before or behind all the wood it lies over', () => {
    let over = 0;
    for (const { make, tree } of TREES) {
      for (const { kind, points } of tree.limbs) {
        if (kind === 'root') continue;
        for (let n = 0; n < (points.length - 1) * 8; n++) {
          const [i, u] = [Math.floor(n / 8), (n % 8) / 8];
          const [a, b] = [points[i]!, points[i + 1]!];
          const [x, y, lateral, r] = (['x', 'y', 'lateral', 'r'] as const).map((c) => a[c] + (b[c] - a[c]) * u) as [number, number, number, number];
          if (r <= CUT_FROM_M) continue;
          for (const c of tree.clumps) {
            if (Math.abs(x - c.x) >= (clumpReach((y - c.bottom) / c.height) * c.height * WOOD_CARDS[c.card].wide) / 2) continue;
            over++;
            expect(Math.abs(lateral - c.lateral), `${tree.build}, ${make}`).toBeGreaterThan(r);
          }
        }
      }
    }
    expect(over).toBeGreaterThan(1000);
  });

  it('ends every bough and twig in a point, those that show in leaves before it, and has none before its trunk', () => {
    let [shown, hidden] = [0, 0];
    for (const { tree } of TREES) {
      for (const { points } of tree.limbs.filter((l) => l.kind === 'bough')) {
        const tip = points.at(-1)!;
        expect(tip.r).toBeLessThan(0.01);
        if (tip.y > PLATFORM_HEIGHT_M + 4) continue;
        shown++;
        if (tree.clumps.some((c) => c.lateral < tip.lateral && Math.abs(c.x - tip.x) < c.height * 0.8 && tip.y > c.bottom - 0.15 && tip.y < c.bottom + c.height)) hidden++;
      }
      for (const { points } of tree.limbs.filter((l) => l.kind === 'trunk')) {
        for (const p of points) for (const c of tree.clumps) if (c.lateral < p.lateral && c.rank < 0.28 && c.height < 1) expect(Math.abs(c.x - p.x) > c.height * 0.5 || p.y < c.bottom || p.y > c.bottom + c.height).toBe(true);
      }
    }
    expect(shown).toBeGreaterThan(500);
    expect(hidden / shown).toBeGreaterThan(0.93);
  });

  /** Where the line from the seat to a point at `lateral` is `at` as far out, along the line and up. */
  const seen = (x: number, y: number, lateral: number, at: number): readonly [number, number] => {
    const t = (at + CAMERA_ACROSS_AISLE) / (lateral + CAMERA_ACROSS_AISLE);
    return [x * t, CAMERA_HEIGHT + (y - CAMERA_HEIGHT) * t];
  };

  it('hangs no leaf before the name board, as seen from the seat, nor lets one touch it', () => {
    let near = 0;
    for (const { make, tree } of TREES) {
      const board = boardOf(make);
      for (const c of tree.clumps) {
        const half = (c.height * WOOD_CARDS[c.card].wide) / 2;
        if (c.lateral >= board + 0.3) continue;
        near++;
        expect(c.bottom, make).toBeGreaterThan(BOARD_TOP);
        // Its foot on the board's plane, over the board's top or past its ends.
        const [x0, y] = seen(c.x - half, c.bottom, Math.min(c.lateral, board), board);
        const [x1] = seen(c.x + half, c.bottom, Math.min(c.lateral, board), board);
        if (x1 > -STATION_BOARD_WIDTH_M / 2 && x0 < STATION_BOARD_WIDTH_M / 2) expect(y, make).toBeGreaterThan(BOARD_TOP);
      }
    }
    // Some do reach out so far.
    expect(near).toBeGreaterThan(0);
  });

  it('is of few cards, many of them low enough to be seen, with fewer yet on Low', () => {
    for (const { tree } of TREES) {
      expect(tree.clumps.length).toBeLessThanOrEqual(52);
      expect(tree.clumps.filter((c) => c.bottom < PLATFORM_HEIGHT_M + 3.6).length).toBeGreaterThan(20);
      const low = tree.clumps.filter((c) => c.rank < 0.28).length;
      expect(low).toBeGreaterThan(20);
      expect(low).toBeLessThan(tree.clumps.length * 0.72);
      // In the light and in the shade, at many depths.
      expect(new Set(tree.clumps.map((c) => c.card)).size).toBe(2);
      expect(new Set(tree.clumps.map((c) => c.lateral.toFixed(1))).size).toBeGreaterThan(12);
    }
  });

  it('stands whole within its station, so that it comes into sight with it', () => {
    let trees = 0;
    for (const seed of SEEDS.slice(0, 20)) {
      let after = -1;
      for (let i = 0; i < 12; i++) {
        const f = nextStop(seed, after);
        after = f.stop;
        const tree: GreatTree | null = greatTreeOf(seed, f.segment, stationLook(seed, f.segment));
        if (!tree) continue;
        trees++;
        for (const l of tree.limbs) for (const p of l.points) {
          expect(f.stop + p.x - p.r).toBeGreaterThan(f.start);
          expect(f.stop + p.x + p.r).toBeLessThan(f.end);
        }
        // And its shade lies by it.
        expect(LEAF_LIGHT.inwardM).toBeLessThan(Math.abs(tree.x));
      }
    }
    expect(trees).toBeGreaterThan(40);
  });
});
