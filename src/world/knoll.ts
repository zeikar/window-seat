import { FORECOURT, GREAT_TREE, KNOLL, LOOP_TRACK_SPACING_M, PLATFORM_BACK_LATERAL_M, STATION_YARD_LATERAL_M } from '../config';
import { hash01 } from '../sim/random';
import type { Tree } from './forests';
import { landUseIn, type ParcelKind } from './landuse';
import type { StationLook } from './stationLooks';

/*
 * The rise behind some of the great trees by the stations (#300): a grassy shoulder of land between the railway and the lane, and an
 * old stone stair that leaves the tree's foot, climbs round behind its trunk and goes on out of the picture under its leaves. Pure, in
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
  /** Bushes on its top. */
  readonly bushes: readonly { readonly out: number; readonly lateral: number; readonly height: number; readonly crown: number; readonly rank: number }[];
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

/** The rise's height over the ground datum at a place of its own: none at its ends and by the lane, and a wall's towards the platform. */
export function knollHeight({ from, to, lateral0, lateral1 }: Pick<Knoll, 'from' | 'to' | 'lateral0' | 'lateral1'>, out: number, lateral: number): number {
  const { footM, topM, shoulderM, endM, backM } = KNOLL;
  // Up from the bank by the platform to its top, still rising where it falls to the lane.
  const up = footM + (topM - footM) * ease((lateral - lateral0) / ((lateral1 - backM - lateral0) * 1.08));
  // Uneven, as ground is.
  const swell = 1 + 0.05 * Math.sin(out * 0.9 + 0.7 * lateral) + 0.035 * Math.sin(out * 1.7 - lateral);
  return up * swell * ease((out - from) / shoulderM) * ease((to - out) / endM) * ease((lateral1 - lateral) / backM);
}

/** The rise behind station `k` (its segment's number), whose stop is at `stop` (world m), with its tree on the side `side`; or null. */
export function knollOf(seed: number, k: number, stop: number, look: StationLook, side: 1 | -1): Knoll | null {
  if (!look.slope || look.make === 'roof') return null;
  const tree = Math.abs(GREAT_TREE.offsetM[look.make]);
  const across = look.make === 'hut' || look.make === 'block' || look.make === 'garden' ? LOOP_TRACK_SPACING_M : 0;
  const lateral0 = across + PLATFORM_BACK_LATERAL_M + KNOLL.offBackM;
  const lateral1 = FORECOURT.outerM;
  let from = tree - KNOLL.beforeTreeM;
  let to = tree + KNOLL.pastTreeM;
  const { roads, parcels } = landUseIn(seed, stop - 32, stop + 32);
  for (const r of roads) {
    if (r.lateral0 >= lateral1) continue;
    const [a, b] = side > 0 ? [r.x0 - stop, r.x1 - stop] : [stop - r.x1, stop - r.x0];
    if (b < tree) from = Math.max(from, b + 0.4);
    else if (a > tree) to = Math.min(to, a - 0.4);
    else return null;
  }
  if (from > tree - KNOLL.beforeTreeM + 0.8 || to < tree + KNOLL.leastPastM) return null;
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
  // One on its brow, and two that break the long slope of its end, the last nearly at its foot.
  const bushes = ([[2.6, 0.92, 1.2], [6.2, 0.5, 1.7], [9.6, 0.72, 1.9]] as const).map(([past, up, high], i) => {
    const height = high * (0.85 + 0.3 * roll(i));
    return { out: Math.min(tree + past, to - 1.2) + 0.8 * (roll(3 + i) - 0.5), lateral: lateral0 + (lateral1 - KNOLL.backM - lateral0) * up, height, crown: height * 0.7, rank: 0.1 + 0.15 * i };
  });
  return { side, ...own, steps: stair(own, tree), bushes };
}

/** The stair: up from the foot of the tree on the side towards the stop, bending round behind the trunk. */
function stair(own: Pick<Knoll, 'from' | 'to' | 'lateral0' | 'lateral1'>, tree: number): Step[] {
  const { stairM, runM, endM } = KNOLL;
  const depth = own.lateral1 - KNOLL.backM - own.lateral0;
  const [a, b, c] = [[tree - 1.8, own.lateral0 + 0.9], [tree - 1.5, own.lateral0 + depth * 0.62], [Math.min(tree + stairM, own.to - endM), own.lateral0 + depth * 0.96]] as const;
  const at = (t: number): [number, number] => [0, 1].map((i) => (1 - t) ** 2 * a[i]! + 2 * t * (1 - t) * b[i]! + t * t * c[i]!) as [number, number];
  // Along the bend by even runs.
  const fine = Array.from({ length: 121 }, (_, i) => at(i / 120));
  const steps: Step[] = [];
  let run = runM;
  let top = -Infinity;
  for (let i = 1; i < fine.length; i++) {
    const [p, q] = [fine[i - 1]!, fine[i]!];
    run += Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (run < runM) continue;
    run -= runM;
    const way = Math.atan2(q[0] - p[0], q[1] - p[1]);
    // Never down again on its way, and no two stones level.
    top = Math.max(top + KNOLL.riseM, knollHeight(own, q[0], q[1]) + 0.1);
    steps.push({ out: q[0], lateral: q[1], top, turn: way });
  }
  return steps;
}

/** Its bushes as the trees they are drawn as, `x0` the stop's place in the chunk. */
export const knollTrees = (knoll: Knoll, x0: number): Tree[] =>
  knoll.bushes.map(({ out, lateral, height, crown, rank }) => ({
    kind: 'bush',
    x: x0 + knoll.side * out,
    lateral,
    height,
    crown,
    rotation: rank * 6,
    rank,
    ground: Math.max(knollHeight(knoll, out, lateral) - 0.1, 0),
  }));

/** Whether a place along the line (m from the stop) is before it or on it, or within `room` of that. */
export const onKnoll = (knoll: Knoll, x: number, room = 0): boolean => x * knoll.side > knoll.from - room && x * knoll.side < knoll.to + room;
