import { FORECOURT, GREAT_TREE, KNOLL, LOOP_TRACK_SPACING_M, PLATFORM_BACK_LATERAL_M, PLATFORM_HEIGHT_M, STATION_EXIT_OFFSET_M, STATION_YARD_LATERAL_M, TREE_SHAPES, WOOD_CARDS } from '../config';
import { hash01 } from '../sim/random';
import type { Tree } from './forests';
import { landUseIn, type ParcelKind } from './landuse';
import type { StationLook } from './stationLooks';

/*
 * The rise behind some of the great trees by the stations (#300): a grassy shoulder of land between the railway and the lane, and an
 * old stone stair that leaves the platform's back, at the way out where the tree is on that side and at a gap of its own where it is not, goes through a small gate
 * at the rise's edge, climbs round behind the trunk and is lost among a few trees at its head: some old wayside shrine's, like the hamlets' (world/shrine.ts) this project's own simple shape. Pure, in
 * the station's own frame: `out` is how far from the stop a place is along the line, to the tree's side, and laterals are from the line.
 *
 * It stands only where houses or trees lie beyond the lane, never before open paddies, and clear of the tracks that cross the land; a
 * station with one has no forecourt on that side.
 */

export interface Knoll {
  /** Which way along the line it lies from the stop. */
  readonly side: 1 | -1;
  /** Where along it (m, out from the stop) and across the line it lies: its whole ground. */
  readonly from: number;
  readonly to: number;
  readonly lateral0: number;
  readonly lateral1: number;
  /** The stair's way, from its foot up: each stone's middle, its top (m over the ground datum), and how far its way is turned from straight away from the line (rad). */
  readonly steps: readonly Step[];
  readonly grid: KnollGrid;
  /** Where the stair leaves the platform's back: its middle (m, out from the stop). */
  readonly foot: number;
  /** The gate over it, where it comes to the rise: its middle, the stone there, and which way it is turned, as a step is; painted, or of stone. */
  readonly gate: Step & { readonly painted: boolean };
  /** The grove that its head goes in among, and the bushes on it. */
  readonly plants: readonly { readonly kind: 'broadleaf' | 'cedar' | 'bush'; readonly out: number; readonly lateral: number; readonly height: number; readonly crown: number; readonly rank: number }[];
}
export interface Step {
  readonly out: number;
  readonly lateral: number;
  readonly top: number;
  readonly turn: number;
}

const SALT = 0x6e01;

/** What may lie beyond the lane behind one: a village's lots, or trees. */
const BEHIND: ReadonlySet<ParcelKind> = new Set<ParcelKind>(['farm', 'hamlet', 'forest', 'grove', 'orchard']);

const ease = (t: number): number => {
  const x = Math.min(Math.max(t, 0), 1);
  return x * x * (3 - 2 * x);
};

type Ground = Pick<Knoll, 'from' | 'to' | 'lateral0' | 'lateral1'>;

/** The rise's height over the ground datum at a place of its own, before its stair is laid: none at its ends and by the lane, and a wall's towards the platform. */
function risen({ from, to, lateral0, lateral1 }: Ground, out: number, lateral: number): number {
  const { footM, topM, shoulderM, endM, backM } = KNOLL;
  // Up from the bank by the platform to its top, still rising where it falls to the lane, and nowhere steeper than a stair goes.
  const t = Math.min(Math.max((lateral - lateral0) / ((lateral1 - backM - lateral0) * 1.08), 0), 1);
  const up = footM + (topM - footM) * 0.5 * (t + ease(t));
  // Uneven, as ground is.
  const swell = 1 + 0.05 * Math.sin(out * 0.9 + 0.7 * lateral) + 0.035 * Math.sin(out * 1.7 - lateral);
  return up * swell * ease((out - from) / shoulderM) * ease((to - out) / endM) * ease((lateral1 - lateral) / backM);
}

/** Half a stone's width, and how far under its top the earth lies that is banked up to it (m). */
export const STONE_HALF_M = 0.6;
const BANKED_M = 0.12;

/** The rise's ground, as it is drawn and as all on it stands: heights over the ground datum at the corners of a grid, those of a line across it running on, and flat pieces between (render/knollMesh.ts). */
export interface KnollGrid {
  readonly outs: readonly number[];
  readonly laterals: readonly number[];
  readonly heights: readonly number[];
}
/** Its pieces along the line, over its shoulder, its middle and its end; and up it, to its brow and over that: small enough that it is round, and the turf on its steep sides is no more drawn out than on its top. */
const OVER = [5, 4, 7] as const;
const UP = [7, 2] as const;

/** The land with its stair laid: where that goes higher than the land did, the land is banked up to it, and where it would lie over a stone it is cut away. */
function gridOf(own: Ground, steps: readonly Step[]): KnollGrid {
  const { from, to, lateral0, lateral1 } = own;
  const { shoulderM, endM, backM } = KNOLL;
  const run = (a: number, b: number, n: number, bend = 1): number[] => Array.from({ length: n }, (_, i) => a + (b - a) * (i / n) ** bend);
  const outs = [...run(from, from + shoulderM, OVER[0]), ...run(from + shoulderM, to - endM, OVER[1]), ...run(to - endM, to, OVER[2]), to];
  // Closer together where it rises from the bank.
  const laterals = [...run(lateral0, lateral1 - backM, UP[0], 1.2), ...run(lateral1 - backM, lateral1, UP[1]), lateral1];
  const heights = outs.flatMap((out) =>
    laterals.map((lateral) => {
      const edge = ease((out - from) / 1.1) * ease((lateral1 - lateral) / backM);
      return steps.reduce((height, s) => Math.max(height, (s.top - BANKED_M - Math.max(Math.hypot(out - s.out, lateral - s.lateral) - STONE_HALF_M, 0) * 0.85) * edge), risen(own, out, lateral));
    }),
  );
  const grid = { outs, laterals, heights };
  const n = laterals.length;
  for (let round = 0; round < 4; round++) {
    for (const { out, lateral, turn, top } of steps) {
      for (const [a, b] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
        const [o, l] = [out + (a * Math.cos(turn) * STONE_HALF_M + b * 0.2 * Math.sin(turn)), lateral - a * Math.sin(turn) * STONE_HALF_M + b * 0.2 * Math.cos(turn)];
        const over = heightOn(grid, o, l) - top + 0.05;
        if (over <= 0) continue;
        const [i, j] = [pieceAt(outs, o), pieceAt(laterals, l)];
        for (const c of [i * n + j, i * n + j + 1, (i + 1) * n + j, (i + 1) * n + j + 1]) heights[c] = Math.max(heights[c]! - over, 0);
      }
    }
  }
  return grid;
}

function pieceAt(edges: readonly number[], at: number): number {
  let i = 0;
  while (i < edges.length - 2 && edges[i + 1]! <= at) i++;
  return i;
}
/** The height of a grid's ground at a place, off either side of a piece's fold as it is drawn; none out of it. */
function heightOn({ outs, laterals, heights }: KnollGrid, out: number, lateral: number): number {
  const n = laterals.length;
  if (out < outs[0]! || out > outs.at(-1)! || lateral < laterals[0]! || lateral > laterals[n - 1]!) return 0;
  const [i, j] = [pieceAt(outs, out), pieceAt(laterals, lateral)];
  const [u, v] = [(out - outs[i]!) / (outs[i + 1]! - outs[i]!), (lateral - laterals[j]!) / (laterals[j + 1]! - laterals[j]!)];
  const [a, b, c, d] = [heights[i * n + j]!, heights[(i + 1) * n + j]!, heights[(i + 1) * n + j + 1]!, heights[i * n + j + 1]!];
  return u > v ? a + (b - a) * u + (c - b) * v : a + (d - a) * v + (c - d) * u;
}

/** The rise's height over the ground datum at a place of its own, none beyond it. */
export const knollHeight = ({ grid }: Pick<Knoll, 'grid'>, out: number, lateral: number): number => heightOn(grid, out, lateral);

/** The rise behind station `k` (its segment's number), whose stop is at `stop` (world m), with its tree on the side `side`; or null. */
export function knollOf(seed: number, k: number, stop: number, look: StationLook, side: 1 | -1): Knoll | null {
  if (!look.slope || look.make === 'roof') return null;
  const tree = Math.abs(GREAT_TREE.offsetM[look.make]);
  const across = look.make === 'hut' || look.make === 'block' || look.make === 'garden' ? LOOP_TRACK_SPACING_M : 0;
  const lateral0 = across + PLATFORM_BACK_LATERAL_M + KNOLL.offBackM;
  const lateral1 = FORECOURT.outerM;
  // On the way out's side the stair is that; on the other it has a gap of its own, clear of the tree's bed.
  const near = tree - KNOLL.besideTreeM[side === look.side ? 0 : 1];
  const foot = side === look.side ? STATION_EXIT_OFFSET_M : near;
  const start = Math.min(tree - KNOLL.beforeTreeM, foot - KNOLL.beforeStairM);
  let from = start;
  let to = tree + KNOLL.pastTreeM;
  const { roads, parcels } = landUseIn(seed, stop - 32, stop + 32);
  for (const r of roads) {
    if (r.lateral0 >= lateral1) continue;
    const [a, b] = side > 0 ? [r.x0 - stop, r.x1 - stop] : [stop - r.x1, stop - r.x0];
    if (b < tree) from = Math.max(from, b + 0.4);
    else if (a > tree) to = Math.min(to, a - 0.4);
    else return null;
  }
  if (from > start + 0.4 || to < tree + KNOLL.leastPastM) return null;
  // What the land is where it begins, past the station's own rough ground: by the length of line each parcel has there.
  let [kept, all] = [0, 0];
  for (const p of parcels) {
    if (p.lateral0 > STATION_YARD_LATERAL_M + KNOLL.behindM || p.lateral1 < STATION_YARD_LATERAL_M) continue;
    const [a, b] = side > 0 ? [p.x0 - stop, p.x1 - stop] : [stop - p.x1, stop - p.x0];
    const length = Math.max(Math.min(b, to) - Math.max(a, from), 0);
    all += length;
    if (BEHIND.has(p.kind)) kept += length;
  }
  if (all === 0 || kept < all * 0.5) return null;
  const own = { from, to, lateral0, lateral1 };
  const roll = (n: number): number => hash01(seed, k, SALT + n);
  const steps = stair(own, across + PLATFORM_BACK_LATERAL_M, foot, near, tree);
  const last = steps.at(-1)!;
  const [sin, cos] = [Math.sin(last.turn), Math.cos(last.turn)];
  const gate = { ...steps.find((s) => s.lateral > lateral0 + KNOLL.gateM)!, painted: roll(12) < KNOLL.painted };
  // About its head a few trees close the sky, and a bush stands at either side of the last stone and one past it; two more break the long slope of the rise's end, the last nearly at its foot. And one stands before the foot of each small tree.
  const plants = ([
    ['broadleaf', tree + 0.7, lateral1 - 1.5, 3.3],
    ['cedar', tree + 3.1, lateral1 - 1.35, 6.8],
    ['broadleaf', tree + 5.2, lateral1 - 1.7, 3.5],
    ['bush', last.out - 1.15 * cos, last.lateral + 1.15 * sin, 1.3],
    ['bush', last.out + 1.3 * cos, last.lateral - 1.3 * sin, 1.5],
    ['bush', last.out + 0.9 * sin, last.lateral + 0.9 * cos, 1.6],
    ['bush', tree + 7.4, lateral0 + 4.6, 1.7],
    ['bush', tree + 9.9, lateral0 + 6.4, 1.9],
    ['bush', tree + 0.7, lateral1 - 2.1, 1.9],
    ['bush', tree + 3.1, lateral1 - 1.95, 1.9],
    ['bush', tree + 5.2, lateral1 - 2.3, 2],
  ] as const).map(([kind, out, lateral, high], i) => {
    const height = high * (0.88 + 0.24 * roll(i));
    return { kind, out: Math.min(out + (kind === 'bush' && i < 6 ? 0 : 0.7 * (roll(20 + (i < 8 ? i : i - 8)) - 0.5)), to - 1.2), lateral, height, crown: height * (kind === 'bush' ? 0.7 : kind === 'broadleaf' ? WOOD_CARDS.bough.wide / 2.12 : TREE_SHAPES.cedar.crown), rank: 0.04 + 0.02 * i };
  });
  return { side, ...own, grid: gridOf(own, steps), foot, steps, gate, plants };
}

/** The stair: straight out from the platform's back at `foot`, across to `near` on the tree's side towards the stop, and bending round behind its trunk. */
function stair(own: Ground, back: number, foot: number, near: number, tree: number): Step[] {
  const { runM, riseM, landingM, headM } = KNOLL;
  const l = own.lateral0;
  const way: readonly (readonly [number, number])[] = [[foot, back + landingM], [foot + (near - foot) * 0.3, back + landingM + 0.9], [near, l + 0.7], [tree - 1.45, l + 4], [tree + headM[0], own.lateral1 - headM[1]]];
  // On a curve through them all, by even runs.
  const fine = way.slice(0, -1).flatMap((p, i) => {
    const q = way[i + 1]!;
    const [before, after] = [way[i - 1] ?? p, way[i + 2] ?? q];
    return Array.from({ length: 40 }, (_, j): [number, number] => {
      const t = j / 40;
      return [0, 1].map((c) => 0.5 * (2 * p[c]! + (q[c]! - before[c]!) * t + (2 * before[c]! - 5 * p[c]! + 4 * q[c]! - after[c]!) * t * t + (3 * p[c]! - before[c]! - 3 * q[c]! + after[c]!) * t * t * t)) as [number, number];
    });
  });
  const steps: Step[] = [];
  let run = runM / 2;
  let top = PLATFORM_HEIGHT_M;
  for (let i = 1; i < fine.length; i++) {
    const [p, q] = [fine[i - 1]!, fine[i]!];
    run += Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (run < runM) continue;
    run -= runM;
    // Never down again on its way, no two stones level nor one too high to step up, and a few plain steps first.
    top = steps.length < 3 ? top + 0.14 : Math.min(Math.max(top + riseM, risen(own, q[0], q[1]) + 0.1), top + KNOLL.mostM);
    steps.push({ out: q[0], lateral: q[1], top, turn: Math.atan2(q[0] - p[0], q[1] - p[1]) });
  }
  return steps;
}

/** How much of the cedar at the head of the stair is down in the ground (a share of its height): its leaves begin near the grass. */
const STEM_SUNK = 0.3;

/**
 * Its trees and bushes as those they are drawn as, `x0` the stop's place in the chunk. The broadleaves are clumps like the great tree's own, leaves alone:
 * under its crown a small tree's bare stem would seem to hang from that, or to stand out of the slope.
 */
export const knollTrees = (knoll: Knoll, x0: number): Tree[] =>
  knoll.plants.map(({ kind, out, lateral, height, crown, rank }) => {
    const sunk = kind === 'cedar' ? height * STEM_SUNK : kind === 'broadleaf' ? height * 0.08 : 0.1;
    return { kind, ...(kind === 'broadleaf' ? { card: 'bough' as const } : {}), x: x0 + knoll.side * out, lateral, height, crown, rotation: rank * 40, rank, ground: knollHeight(knoll, out, lateral) - sunk };
  });

/** Whether a place along the line (m from the stop) is before it or on it, or within `room` of that. */
export const onKnoll = (knoll: Knoll, x: number, room = 0): boolean => x * knoll.side > knoll.from - room && x * knoll.side < knoll.to + room;
