import {
  HAMLET_EDGE_MACHINE_GAP_M,
  HAMLET_EDGE_MIN_M,
  HAMLET_HEDGE,
  HAMLET_OPENING_M,
  HAMLET_SIDE_OPEN_SHARE,
  HAMLET_WALL,
  HEDGE_LOOKS,
} from '../config';
import { hash01 } from '../sim/random';
import { farmEdges } from './farmland';
import type { FootprintSource } from './gauge';
import { lotBox, type HamletLot, type LotFront } from './hamlets';
import { landUseIn, lotCharacter, type LandAxis, type LandBox, type LandParcel, type LandUse } from './landuse';
import { propBox } from './props';
import { houseBox, lotContent, vendingBox } from './villages';

/*
 * The boundaries of a hamlet's lots (PLAN §9, "The place"): block walls and trimmed hedges along
 * the lots of world/hamlets.ts. Pure functions of (seed, world position), no Three.js.
 *
 * - A lot's side along a road (its front, and a corner lot's other sides on one) has a wall or a
 *   hedge, one kind to a lot. Each road draws its own share of walls (HAMLET_CHARACTERS), so the
 *   lots along a lane are varied but the lane has a character of its own.
 * - Its front is open before the entrance (HAMLET_OPENING_M), and any side on a road before the
 *   vending machines and round the marker stone that stand there (world/villages.ts).
 * - A side between two lots, or towards the fields, has a wall, a hedge or nothing. Two lots'
 *   shared side is the lot's with the smaller id: it alone decides it and builds on it, so
 *   nothing stands there twice.
 *
 * A lot's hedges are all of one planting (hedgeLook): clipped, or let go and taller. Their leaves are
 * world/yards.ts's.
 *
 * A boundary is a strip just inside its lot's edge, so it never reaches over a road, a ditch or
 * another lot. A lot is laid out whole from its neighbours' land use, whichever chunk asks, and
 * a chunk holds every strip that overlaps it, unclipped, as it does the land use (draw what lies
 * in [0, length)).
 */

export const HAMLET_EDGE_KINDS = ['wall', 'hedge'] as const;
export type HamletEdgeKind = (typeof HAMLET_EDGE_KINDS)[number];

/** One straight run of block wall or hedge: the box of its strip, chunk-local along the line. */
export interface HamletEdge extends LandBox {
  kind: HamletEdgeKind;
  /** The id of the lot it bounds, and its number among that lot's runs. */
  lot: number;
  run: number;
  /** Which way it runs: along the line or across it. */
  axis: LandAxis;
  /** Its top above the ground (m), its gateposts aside. */
  height: number;
  /** Whether a gatepost stands at its start and at its end: a wall's, at its lot's entrance. */
  posts: readonly [boolean, boolean];
}

const SALT_ROAD = 0xe701;
const SALT_KIND = 0xe801;
const SALT_HEIGHT = 0xe901;
const SALT_LOOK = 0xe981;

const EPS = 1e-6;
/** How a lot's hedges look, all of them one planting: clipped or let go, and of what greens. */
export interface HedgeLook {
  /** Not clipped for years: taller, with an outline of its own. */
  grown: boolean;
  /** How much taller than a clipped one. */
  taller: number;
  /** A dark evergreen. */
  dark: boolean;
  /** Where its greens lie between the coolest and the warmest (0–1). */
  tone: number;
}

export function hedgeLook(seed: number, lot: number): HedgeLook {
  const r = (k: number): number => hash01(seed, lot, SALT_LOOK + k);
  const [least, most] = HEDGE_LOOKS.taller;
  const grown = r(0) < lotCharacter(seed, lot).grown;
  return { grown, taller: grown ? least + r(1) * (most - least) : 1, dark: r(2) < HEDGE_LOOKS.dark, tone: r(3) };
}

/** Lots and roads this far beyond a chunk can bear on the lots that overlap it (m): more than a lot is long. */
const REACH = 64;
/** How far before a vending machine's front a boundary would stand in its way (m). */
const MACHINE_FRONT_M = 2;
/** How far round a marker stone the boundary at its corner stands back (m). */
const MARKER_CLEAR_M = 0.8;

type Span = readonly [number, number];

/** What is left of `spans` outside (a, b). */
function without(spans: readonly Span[], a: number, b: number): Span[] {
  const out: Span[] = [];
  for (const [s0, s1] of spans) {
    if (b <= s0 || a >= s1) {
      out.push([s0, s1]);
      continue;
    }
    if (a > s0) out.push([s0, a]);
    if (b < s1) out.push([b, s1]);
  }
  return out;
}

/** The part of `spans` inside [a, b]. */
function within(spans: readonly Span[], a: number, b: number): Span[] {
  return spans.map(([s0, s1]) => [Math.max(s0, a), Math.min(s1, b)] as const).filter(([s0, s1]) => s1 - s0 > EPS);
}

const across = (side: LotFront): boolean => side === '-x' || side === '+x';

/** Where a box touches a lot's side from outside, along that side (world m), or null. */
function touching(p: LandBox, side: LotFront, o: LandBox): Span | null {
  const [mine, its] = side === '-x' ? [p.x0, o.x1] : side === '+x' ? [p.x1, o.x0] : side === '-lateral' ? [p.lateral0, o.lateral1] : [p.lateral1, o.lateral0];
  if (Math.abs(mine - its) > EPS) return null;
  const a = across(side) ? Math.max(p.lateral0, o.lateral0) : Math.max(p.x0, o.x0);
  const b = across(side) ? Math.min(p.lateral1, o.lateral1) : Math.min(p.x1, o.x1);
  return b - a > EPS ? [a, b] : null;
}

/** The boxes that share an edge or a corner with a lot, or overlap it. */
function beside<T extends LandBox>(p: LandBox, among: readonly T[]): T[] {
  const x0 = p.x0 - EPS;
  const x1 = p.x1 + EPS;
  const lateral0 = p.lateral0 - EPS;
  const lateral1 = p.lateral1 + EPS;
  const out: T[] = [];
  for (const o of among) if (o.x0 <= x1 && o.x1 >= x0 && o.lateral0 <= lateral1 && o.lateral1 >= lateral0) out.push(o);
  return out;
}

const SIDES = ['-x', '+x', '-lateral', '+lateral'] as const satisfies readonly LotFront[];
const OPPOSITE: Readonly<Record<LotFront, LotFront>> = { '-x': '+x', '+x': '-x', '-lateral': '+lateral', '+lateral': '-lateral' };

const strip = (kind: HamletEdgeKind): number => (kind === 'wall' ? HAMLET_WALL.stripM : HAMLET_HEDGE.stripM);

/**
 * The boxes (world m) a lot's boundaries keep out of: its house, each vending machine with the
 * ground before its front, and its marker stone.
 */
function standing(seed: number, p: LandParcel, lot: HamletLot): LandBox[] {
  const own = lotContent(seed, p, lot);
  const out: LandBox[] = own.houses.map(houseBox);
  for (const m of own.vendingMachines) {
    const box = vendingBox(m);
    const fx = Math.sin(m.rotation) * MACHINE_FRONT_M;
    const fl = -Math.cos(m.rotation) * MACHINE_FRONT_M;
    const gapX = Math.abs(fl) > Math.abs(fx) ? HAMLET_EDGE_MACHINE_GAP_M : 0;
    const gapL = HAMLET_EDGE_MACHINE_GAP_M - gapX;
    out.push({
      x0: box.x0 - gapX + Math.min(0, fx),
      x1: box.x1 + gapX + Math.max(0, fx),
      lateral0: box.lateral0 - gapL + Math.min(0, fl),
      lateral1: box.lateral1 + gapL + Math.max(0, fl),
    });
  }
  for (const o of own.props) {
    // A marker stone has the lot's corner to itself, out to both roads.
    const box = propBox(o);
    out.push({ x0: box.x0 - MARKER_CLEAR_M, x1: box.x1 + MARKER_CLEAR_M, lateral0: box.lateral0 - MARKER_CLEAR_M, lateral1: box.lateral1 + MARKER_CLEAR_M });
  }
  return out;
}

/** The runs along one lot's sides, in world distances. `land` holds everything that touches the lot, `lots` its lots. */
function lotEdges(seed: number, p: LandParcel, lot: HamletLot, land: LandUse, lots: readonly LandParcel[], out: HamletEdge[]): void {
  const r = (salt: number): number => hash01(seed, p.id, salt);
  const [least, most] = lotCharacter(seed, p.id).walls;
  const share = (least + hash01(seed, lot.road, SALT_ROAD) * (most - least)) * (lot.built ? 1 : 0.5);
  const roadside: HamletEdgeKind = r(SALT_KIND) < share ? 'wall' : 'hedge';
  const heightOf = (kind: HamletEdgeKind): number => {
    if (kind === 'hedge') return HAMLET_HEDGE.minHeightM + r(SALT_HEIGHT) * (HAMLET_HEDGE.maxHeightM - HAMLET_HEDGE.minHeightM);
    const courses = HAMLET_WALL.courses[r(SALT_HEIGHT) < 0.25 ? 0 : 1];
    return courses * HAMLET_WALL.courseM + HAMLET_WALL.copingHeightM;
  };
  const taken = standing(seed, p, lot);
  let run = 0;
  // The lots that decide the sides they share with this one, and the roads along it.
  const elders = beside(p, lots).filter((o) => o.id < p.id);
  const roads = beside(p, land.roads);

  /** Every side's runs: its spans by kind, before the corners are fitted. */
  const sides = new Map<LotFront, { kind: HamletEdgeKind; spans: Span[] }[]>();
  SIDES.forEach((side, i) => {
    const whole: Span = across(side) ? [p.lateral0, p.lateral1] : [p.x0, p.x1];
    let free: Span[] = [whole];
    for (const o of elders) {
      const t = touching(p, side, o);
      if (t) free = without(free, t[0], t[1]);
    }
    const byRoad: Span[] = [];
    for (const road of roads) {
      const t = touching(p, side, road);
      if (!t) continue;
      byRoad.push(...within(free, t[0], t[1]));
      free = without(free, t[0], t[1]);
    }
    const parts: { kind: HamletEdgeKind; spans: Span[] }[] = [{ kind: roadside, spans: byRoad }];
    const s = r(SALT_KIND + 1 + i);
    if (s >= HAMLET_SIDE_OPEN_SHARE) parts.push({ kind: (s - HAMLET_SIDE_OPEN_SHARE) / (1 - HAMLET_SIDE_OPEN_SHARE) < 0.5 ? 'wall' : 'hedge', spans: free });
    sides.set(side, parts.filter((part) => part.spans.length > 0));
  });

  /** How thick the boundary of `side` is where it meets the corner at `at` (along that side), or 0. */
  const cornerAt = (side: LotFront, at: number): number => {
    for (const { kind, spans } of sides.get(side) ?? []) if (spans.some(([a, b]) => a <= at + EPS && b >= at - EPS)) return strip(kind);
    return 0;
  };
  const add = (side: LotFront, kind: HamletEdgeKind, a: number, b: number, posts: readonly [boolean, boolean]): void => {
    if (b - a < HAMLET_EDGE_MIN_M) return;
    const o = across(side) ? p.lateral0 : p.x0;
    const { x0, x1, lateral0, lateral1 } = lotBox(p, side, a - o, b - o, 0, strip(kind));
    out.push({ x0, x1, lateral0, lateral1, kind, lot: p.id, run: run++, axis: across(side) ? 'across' : 'along', height: heightOf(kind), posts: kind === 'wall' ? posts : [false, false] });
  };

  const door = across(lot.front) ? lot.entrance.lateral : lot.entrance.x;
  const back = OPPOSITE[lot.front];
  for (const side of SIDES) {
    // The front and the back run from corner to corner; the sides between them.
    const between = side !== lot.front && side !== back;
    const [lo, hi] = across(side) ? [p.lateral0, p.lateral1] : [p.x0, p.x1];
    // The sides met at `lo` and at `hi`, and where along them this side stands.
    const [first, last]: readonly [LotFront, LotFront] = across(side) ? ['-lateral', '+lateral'] : ['-x', '+x'];
    const here = side === '-x' ? p.x0 : side === '+x' ? p.x1 : side === '-lateral' ? p.lateral0 : p.lateral1;
    for (const { kind, spans } of sides.get(side) ?? []) {
      let left: Span[] = spans;
      if (between) left = within(left, lo + cornerAt(first, here), hi - cornerAt(last, here));
      if (side === lot.front) left = without(left, door - HAMLET_OPENING_M / 2, door + HAMLET_OPENING_M / 2);
      const o = lotBox(p, side, 0, hi - lo, 0, strip(kind));
      for (const b of taken) {
        if (Math.min(o.x1, b.x1) - Math.max(o.x0, b.x0) <= EPS || Math.min(o.lateral1, b.lateral1) - Math.max(o.lateral0, b.lateral0) <= EPS) continue;
        left = across(side) ? without(left, b.lateral0, b.lateral1) : without(left, b.x0, b.x1);
      }
      for (const [a, b] of left) add(side, kind, a, b, side === lot.front ? [a > lo + EPS && a > door, b < hi - EPS && b < door] : [false, false]);
    }
  }
}

/**
 * The walls and hedges overlapping [start, end) (world m), chunk-local to `start` and unclipped.
 */
export function generateHamletEdges(seed: number, start: number, end: number): HamletEdge[] {
  const land = landUseIn(seed, start - REACH, end + REACH);
  const lots = land.parcels.filter((p) => p.lot);
  const all: HamletEdge[] = [];
  for (const p of land.parcels) if (p.farm) all.push(...farmEdges(seed, p, p.farm));
  for (const p of lots) if (p.lot && p.x1 > start && p.x0 < end) lotEdges(seed, p, p.lot, land, lots, all);
  const here = all.filter((e) => e.x1 > start && e.x0 < end);
  for (const e of here) {
    e.x0 -= start;
    e.x1 -= start;
  }
  return here;
}

/** The walls' and hedges' footprints: each strip in the chunk, up to its top. */
export const hamletEdgeFootprints: FootprintSource = (chunk, out) => {
  for (const e of chunk.middle.hamletEdges) {
    out.push({
      source: 'middle.hamletEdges',
      kind: `hamlet-${e.kind}`,
      x0: Math.max(e.x0, 0),
      x1: Math.min(e.x1, chunk.length),
      lateral0: e.lateral0,
      lateral1: e.lateral1,
      bottom: 0,
      top: e.height * (e.kind === 'hedge' ? hedgeLook(chunk.seed, e.lot).taller : 1) + (e.posts[0] || e.posts[1] ? HAMLET_WALL.postRiseM : 0),
    });
  }
};
