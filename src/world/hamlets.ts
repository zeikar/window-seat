import {
  HAMLET_ACROSS_SHARE,
  HAMLET_END_LOT_DEPTH_M,
  HAMLET_GARDEN_MIN_M,
  HAMLET_LANE_WIDTH_M,
  HAMLET_LOT_MIN_DEPTH_M,
  HAMLET_YARD_DEPTH_M,
  HAMLET_YARD_WIDTH_M,
  HOUSE_LOT_M,
  HOUSE_SHARE_BY_ROW,
  LANDUSE_CORRIDOR_MIN_M,
  MIDDLE_BAND_MAX,
  MIDDLE_BAND_MIN,
} from '../config';
import { hash01 } from '../sim/random';
import type { LandBox, LandRoad } from './landuse';

/*
 * The hamlet's lanes and lots (PLAN §9, "The place"): how a block's hamlet rows are laid out
 * between the roads round them. Called by world/landuse.ts as it lays out a block; pure, no
 * Three.js, in world distances (`x` along the line, `lateral` across it).
 *
 * A zone is a run of neighbouring hamlet rows of one block. Its lots tile it with its lanes, and
 * every lot has one side on a road: a lane, or the block's own boundary roads (a farm track, a
 * crossing's road), which lots line on both sides since no ditch lies open in a hamlet.
 *
 * - A zone on the nearest row has a front lane along the line at the band's edge, from boundary
 *   road to boundary road, behind a station too (its station road).
 * - An ACROSS zone (HAMLET_ACROSS_SHARE) has spines: lanes running out from its near road (the
 *   front lane, or the farm track along the row's edge) to its far one (the track along that
 *   edge, or the band's outer edge). Columns of lots stand back to back between the spines and
 *   the boundary roads, each facing its own, so a spine is lined with houses on both sides.
 * - In an ALONG zone each row has a lane of its own along the line, from boundary road to
 *   boundary road, with lots on both sides where the row is deep enough (else beyond it only);
 *   the nearest row's is the front lane. At the row's ends the lots face the boundary roads.
 *
 * A lane is laid only where it meets a road: a spine joins one at both ends (or runs to the
 * band's edge), and a lane along the line at one end at least, the other only where the land
 * itself ends (a tunnel's hill, a river valley, the shore). A zone whose spines cannot be laid
 * is an ALONG zone, and a row whose lane cannot be keeps its land without lots.
 */

/** The side of a lot that lies on its road: towards smaller or larger `x`, nearer the line or further out. */
export const LOT_FRONTS = ['-x', '+x', '-lateral', '+lateral'] as const;
export type LotFront = (typeof LOT_FRONTS)[number];

/** What stands on a lot (world/landuse.ts, LandParcel.lot), in its parcel's frame. */
export interface HamletLot {
  /** The id of the road it fronts (a lane or a farm track), and the side of the lot along it. */
  road: number;
  front: LotFront;
  /** Whether a house stands on it; else the whole lot is its garden. */
  built: boolean;
  /** Where its entrance opens on its front edge, before the yard. */
  entrance: { x: number; lateral: number };
  /** The bare, swept yard round the house, from the front edge back; null without a house. */
  yard: LandBox | null;
  /** The garden: the rest of the lot, behind the yard or beside it. */
  garden: LandBox;
  /** The street corner the lot has the say of, where two roads meet at one of its corners; else null. */
  corner: LotCorner | null;
}

/**
 * A lot's corner where a road out from the line and one along it meet: the lot's two sides there,
 * each on one of them. Of the lots round such a junction one has it, by the junction's hash, so
 * things stand at one of its corners at most.
 */
export interface LotCorner {
  x: '-x' | '+x';
  lateral: '-lateral' | '+lateral';
  /** Whether it is where a crossing's road meets the front lane, by the line. */
  crossing: boolean;
}

/** The turn of a house or a vending machine whose front is towards a side of its lot (world/villages.ts, House.rotation). */
export const FRONT_ROTATION: Readonly<Record<LotFront, number>> = {
  '-x': -Math.PI / 2,
  '+x': Math.PI / 2,
  '-lateral': 0,
  '+lateral': Math.PI,
};

/** A lot's length along its front, and its depth back from it (m). */
export function lotSize(lot: LandBox, front: LotFront): { width: number; depth: number } {
  const dx = lot.x1 - lot.x0;
  const dl = lot.lateral1 - lot.lateral0;
  return front === '-x' || front === '+x' ? { width: dl, depth: dx } : { width: dx, depth: dl };
}

/**
 * A box of a lot in the lot's own frame: from `u0` to `u1` along its front (towards larger `x`
 * or lateral) and `v0` to `v1` back from its road.
 */
export function lotBox(lot: LandBox, front: LotFront, u0: number, u1: number, v0: number, v1: number): LandBox {
  switch (front) {
    case '-x':
      return { x0: lot.x0 + v0, x1: lot.x0 + v1, lateral0: lot.lateral0 + u0, lateral1: lot.lateral0 + u1 };
    case '+x':
      return { x0: lot.x1 - v1, x1: lot.x1 - v0, lateral0: lot.lateral0 + u0, lateral1: lot.lateral0 + u1 };
    case '-lateral':
      return { x0: lot.x0 + u0, x1: lot.x0 + u1, lateral0: lot.lateral0 + v0, lateral1: lot.lateral0 + v1 };
    case '+lateral':
      return { x0: lot.x0 + u0, x1: lot.x0 + u1, lateral0: lot.lateral1 - v1, lateral1: lot.lateral1 - v0 };
  }
}

/** A box of a lot in that frame: lotBox's inverse. */
export function lotSpan(lot: LandBox, front: LotFront, box: LandBox): { u0: number; u1: number; v0: number; v1: number } {
  switch (front) {
    case '-x':
      return { u0: box.lateral0 - lot.lateral0, u1: box.lateral1 - lot.lateral0, v0: box.x0 - lot.x0, v1: box.x1 - lot.x0 };
    case '+x':
      return { u0: box.lateral0 - lot.lateral0, u1: box.lateral1 - lot.lateral0, v0: lot.x1 - box.x1, v1: lot.x1 - box.x0 };
    case '-lateral':
      return { u0: box.x0 - lot.x0, u1: box.x1 - lot.x0, v0: box.lateral0 - lot.lateral0, v1: box.lateral1 - lot.lateral0 };
    case '+lateral':
      return { u0: box.x0 - lot.x0, u1: box.x1 - lot.x0, v0: lot.lateral1 - box.lateral1, v1: lot.lateral1 - box.lateral0 };
  }
}

/** A point of a lot in the same frame: `u` along its front, `v` back from its road. */
export function lotPoint(lot: LandBox, front: LotFront, u: number, v: number): { x: number; lateral: number } {
  const b = lotBox(lot, front, u, u, v, v);
  return { x: b.x0, lateral: b.lateral0 };
}

const SALT_ACROSS = 0xe001;
const SALT_LANE_AT = 0xe101;
const SALT_BUILT = 0xe201;
const SALT_ENTRANCE = 0xe301;
const SALT_GARDEN_SIDE = 0xe401;
const SALT_CORNER = 0xe4a1;

/** A lot's yard, garden and entrance, from hash(seed, its parcel's id). `row` is its block's row, `density` how built up its hamlet is. */
export function furnishLot(seed: number, id: number, box: LandBox, front: LotFront, road: number, row: number, density = 1): HamletLot {
  const r = (salt: number): number => hash01(seed, id, salt);
  const { width, depth } = lotSize(box, front);
  const built = r(SALT_BUILT) < (HOUSE_SHARE_BY_ROW[row] ?? 0) * density;
  const entrance = (u0: number, u1: number): { x: number; lateral: number } => lotPoint(box, front, u0 + (u1 - u0) * (0.3 + 0.4 * r(SALT_ENTRANCE)), 0);
  const whole: LandBox = { x0: box.x0, x1: box.x1, lateral0: box.lateral0, lateral1: box.lateral1 };
  if (!built) return { road, front, built, entrance: entrance(0, width), yard: null, garden: whole, corner: null };
  // The garden behind the yard or beside it: by hash where the lot has room for either, and
  // where neither has much, the strip left behind.
  const behind = depth - HAMLET_YARD_DEPTH_M;
  const beside = width - HAMLET_YARD_WIDTH_M;
  const side = r(SALT_GARDEN_SIDE);
  if (beside >= HAMLET_GARDEN_MIN_M && (behind < HAMLET_GARDEN_MIN_M || side < 0.5)) {
    // At either end of the front.
    const first = side * 2 - Math.floor(side * 2) < 0.5;
    const [u0, u1] = first ? [beside, width] : [0, HAMLET_YARD_WIDTH_M];
    return {
      road,
      front,
      built,
      entrance: entrance(u0, u1),
      yard: lotBox(box, front, u0, u1, 0, depth),
      garden: lotBox(box, front, first ? 0 : HAMLET_YARD_WIDTH_M, first ? beside : width, 0, depth),
      corner: null,
    };
  }
  return {
    road,
    front,
    built,
    entrance: entrance(0, width),
    yard: lotBox(box, front, 0, width, 0, HAMLET_YARD_DEPTH_M),
    garden: lotBox(box, front, 0, width, HAMLET_YARD_DEPTH_M, depth),
    corner: null,
  };
}

/** Two roads meet at a lot's corner where each runs on along its side at least this far (m). */
const CORNER_RUN_M = 6;

/**
 * The street corner `lot` has the say of among `roads`, or null (LotCorner). A junction's hash
 * picks the side of each road its things stand on, whichever block asks, so the lots round it
 * agree; the front lane has lots beyond it only. Where none of `lots` (the segment's) is on the side
 * of a road out from the line that the hash picks, the other side has it; by the segment's own
 * boundary roads (`ends`), whose other side is another segment's, the corner is left to the hash.
 */
export function lotCorner(seed: number, lot: LandBox, roads: readonly LandRoad[], lots: readonly LandBox[], ends: readonly number[]): LotCorner | null {
  let best: LotCorner | null = null;
  const round = roads.filter((r) => r.x1 >= lot.x0 - EPS && r.x0 <= lot.x1 + EPS && r.lateral1 >= lot.lateral0 - EPS && r.lateral0 <= lot.lateral1 + EPS);
  for (const x of ['-x', '+x'] as const) {
    const cx = x === '-x' ? lot.x0 : lot.x1;
    for (const lateral of ['-lateral', '+lateral'] as const) {
      const cl = lateral === '-lateral' ? lot.lateral0 : lot.lateral1;
      // The road along each side, from the corner on.
      const across = round.find((r) => {
        if (Math.abs((x === '-x' ? r.x1 : r.x0) - cx) > EPS || r.lateral0 > cl + EPS || r.lateral1 < cl - EPS) return false;
        return (lateral === '-lateral' ? r.lateral1 - cl : cl - r.lateral0) >= CORNER_RUN_M;
      });
      const along = round.find((r) => {
        if (Math.abs((lateral === '-lateral' ? r.lateral1 : r.lateral0) - cl) > EPS || r.x0 > cx + EPS || r.x1 < cx - EPS) return false;
        return (x === '-x' ? r.x1 - cx : cx - r.x0) >= CORNER_RUN_M;
      });
      if (!across || !along) continue;
      // The front lane is a road of each block's own, one street all the same.
      const frontLane = along.lateral0 <= MIDDLE_BAND_MIN + EPS;
      const street = frontLane ? 0 : along.id & 0x7fff;
      const pick = (salt: number): boolean => hash01(seed, across.id, SALT_CORNER + salt * 0x10000 + street) < 0.5;
      // Lots lie on both sides of a road only where the other runs on past it.
      const through = frontLane || (along.x0 < across.x0 - EPS && along.x1 > across.x1 + EPS);
      const past = across.lateral0 < along.lateral0 - EPS && across.lateral1 > along.lateral1 + EPS;
      const facing = (): boolean =>
        ends.includes(across.id) || lots.some((o) => Math.abs((x === '-x' ? o.x1 - across.x0 : o.x0 - across.x1)) <= EPS && Math.abs((lateral === '-lateral' ? o.lateral0 : o.lateral1) - cl) <= EPS);
      if ((through && (x === '-x') !== pick(0) && facing()) || (past && !frontLane && (lateral === '-lateral') !== pick(1))) continue;
      const crossing = frontLane && across.crossing !== null;
      if (!best || (crossing && !best.crossing)) best = { x, lateral, crossing };
    }
  }
  return best;
}

/** What a zone's layout asks of the line's exclusions (world/landuse.ts, Exclusions). */
export interface ZoneExclusions {
  clear(x0: number, x1: number, lateral0: number, lateral1: number, yards?: boolean): boolean;
  reachOver(x0: number, x1: number): number;
  pieces(x0: number, x1: number, lateral0: number, lateral1: number, minLength: number, yards?: boolean): [number, number][];
}

/** A run of hamlet rows of a block, and the roads round it. */
export interface HamletZone {
  /** The block's hash key. */
  readonly block: number;
  /** The zone's land along the line, between the block's boundary roads. */
  readonly x0: number;
  readonly x1: number;
  /** Its rows: each one's place in the block (0–2, nearest first) and its span across the line. */
  readonly rows: readonly { readonly row: number; readonly lateral0: number; readonly lateral1: number }[];
  /** The boundary roads at `x0` and `x1`, where there are. */
  readonly before: LandRoad | null;
  readonly after: LandRoad | null;
  /** The farm tracks along its near and its far edge. */
  readonly near: readonly LandRoad[];
  readonly far: readonly LandRoad[];
}

/** A piece of a zone's land: a lot's box with the road it is to front, or land alone. */
export interface ZoneLand extends LandBox {
  readonly row: number;
  readonly front: { readonly side: LotFront; readonly road: LandRoad } | null;
}

const EPS = 1e-6;
const W = HAMLET_LANE_WIDTH_M;

/** Whether a zone of a block is laid out with spines, where its edges allow them (world/landuse.ts gives them their roads). */
export function wantsSpines(seed: number, block: number, row: number): boolean {
  return hash01(seed, block, SALT_ACROSS + row) < HAMLET_ACROSS_SHARE;
}

/** The road among `roads` that a box's side lies along for its whole length, or null. */
function roadAlong(roads: readonly (LandRoad | null)[], box: LandBox, side: LotFront): LandRoad | null {
  for (const r of roads) {
    if (!r) continue;
    const alongLine = side === '-lateral' || side === '+lateral';
    const touches =
      side === '-x' ? r.x1 - box.x0 : side === '+x' ? r.x0 - box.x1 : side === '-lateral' ? r.lateral1 - box.lateral0 : r.lateral0 - box.lateral1;
    if (Math.abs(touches) > EPS) continue;
    if (alongLine ? r.x0 <= box.x0 + EPS && r.x1 >= box.x1 - EPS : r.lateral0 <= box.lateral0 + EPS && r.lateral1 >= box.lateral1 - EPS) return r;
  }
  return null;
}

/** `length` cut into lots at least HOUSE_LOT_M long: their number, at least one. */
const lotCount = (length: number): number => Math.max(1, Math.floor(length / HOUSE_LOT_M + EPS));

/**
 * A zone's lanes, made by `lane` (which gives each its id), and its land, tiling the zone with
 * them. The land's lots are still to be checked against the exclusions (world/landuse.ts).
 */
export function layoutZone(
  seed: number,
  zone: HamletZone,
  spines: boolean,
  ex: ZoneExclusions,
  lane: (axis: LandRoad['axis'], box: LandBox) => LandRoad,
): { lanes: LandRoad[]; land: ZoneLand[] } {
  const lanes: LandRoad[] = [];
  const land: ZoneLand[] = [];
  const { x0, x1, rows, before, after } = zone;
  const first = rows[0] as (typeof rows)[number];
  const last = rows[rows.length - 1] as (typeof rows)[number];

  /** A lane along the line across the block, where it meets a boundary road: its pieces. */
  const along = (l0: number): LandRoad[] => {
    const l1 = l0 + W;
    // It passes a station's yard, as the cross tracks do.
    return ex
      .pieces(x0, x1, l0, l1, LANDUSE_CORRIDOR_MIN_M, false)
      .filter(([a, b]) => {
        const box = { x0: a, x1: b, lateral0: l0, lateral1: l1 };
        return roadAlong([before], box, '-x') !== null || roadAlong([after], box, '+x') !== null;
      })
      .map(([a, b]) => lane('along', { x0: a, x1: b, lateral0: l0, lateral1: l1 }));
  };
  const add = (box: LandBox, row: number, side: LotFront, roads: readonly (LandRoad | null)[]): void => {
    const road = roadAlong(roads, box, side);
    land.push({ ...box, row, front: road ? { side, road } : null });
  };
  /** A column of lots down [l0, l1] of a row, facing the road at one end of it along the line. */
  const column = (a: number, b: number, l0: number, l1: number, row: number, side: '-x' | '+x', road: LandRoad | null): void => {
    const n = lotCount(l1 - l0);
    for (let i = 0; i < n; i++) add({ x0: a, x1: b, lateral0: l0 + ((l1 - l0) * i) / n, lateral1: i === n - 1 ? l1 : l0 + ((l1 - l0) * (i + 1)) / n }, row, side, [road]);
  };
  /** A row of lots along [a, b], facing the roads along one of their sides. */
  const terrace = (a: number, b: number, l0: number, l1: number, row: number, side: '-lateral' | '+lateral', roads: readonly LandRoad[]): void => {
    const n = lotCount(b - a);
    for (let i = 0; i < n; i++) add({ x0: a + ((b - a) * i) / n, x1: i === n - 1 ? b : a + ((b - a) * (i + 1)) / n, lateral0: l0, lateral1: l1 }, row, side, roads);
  };

  const front = first.row === 0 ? along(MIDDLE_BAND_MIN) : [];
  lanes.push(...front);
  /** Where a row's land starts across the line: beyond the front lane on the nearest. */
  const inner = (r: (typeof rows)[number]): number => (r.row === 0 && front.length > 0 ? MIDDLE_BAND_MIN + W : r.lateral0);

  if (spines) {
    const count = Math.max(0, Math.floor((x1 - x0 - 2 * HAMLET_LOT_MIN_DEPTH_M) / (2 * HAMLET_LOT_MIN_DEPTH_M + W)));
    const depth = (x1 - x0 - count * W) / (2 * count + 2);
    const l0 = inner(first);
    const l1 = last.lateral1;
    const boxes = Array.from({ length: count }, (_, i) => {
      const a = x0 + depth * (2 * i + 2) + W * i;
      return { x0: a, x1: a + W, lateral0: l0, lateral1: l1 };
    });
    const joined = (b: LandBox): boolean =>
      roadAlong(first.row === 0 ? front : zone.near, b, '-lateral') !== null &&
      (l1 >= MIDDLE_BAND_MAX - EPS || roadAlong(zone.far, b, '+lateral') !== null) &&
      ex.clear(b.x0, b.x1, l0, l1, false) &&
      ex.reachOver(b.x0, b.x1) >= l1;
    if (boxes.every(joined)) {
      const roads = [before, ...boxes.map((b) => lane('across', b)), after];
      for (const r of roads) if (r && r !== before && r !== after) lanes.push(r);
      for (let i = 0; i <= count; i++) {
        const a = x0 + (2 * depth + W) * i;
        const mid = a + depth;
        const b = i === count ? x1 : mid + depth;
        // The nearest row is cut apart from the rest, so a station's yard takes only its own lots.
        const runs: [number, number, number][] = [];
        if (first.row === 0) {
          runs.push([l0, first.lateral1, 0]);
          if (rows.length > 1) runs.push([first.lateral1, l1, 1]);
        } else {
          runs.push([l0, l1, first.row]);
        }
        for (const [r0, r1, row] of runs) {
          column(a, mid, r0, r1, row, '-x', roads[i] ?? null);
          column(mid, b, r0, r1, row, '+x', roads[i + 1] ?? null);
        }
      }
      return { lanes, land };
    }
  }

  for (const r of rows) {
    let l0 = inner(r);
    const l1 = r.lateral1;
    const deep = (l1 - l0 - W) / 2;
    // The row's lane, and the lots' spans nearer and beyond it.
    let roads: readonly LandRoad[] = front;
    let nearer: [number, number] | null = null;
    if (r.row > 0) {
      const tracks = r === first ? zone.near : [];
      if (deep >= HAMLET_LOT_MIN_DEPTH_M) {
        // Off the middle, by hash, as far as both sides' lots allow.
        const at = l0 + deep + (hash01(seed, zone.block, SALT_LANE_AT + r.row) - 0.5) * 2 * Math.min(3, deep - HAMLET_LOT_MIN_DEPTH_M);
        roads = along(at);
        if (roads.length > 0) {
          nearer = [l0, at];
          l0 = at + W;
        }
      } else if (tracks.length > 0) {
        roads = tracks;
      } else {
        roads = along(l0);
        if (roads.length > 0) l0 += W;
      }
      if (roads !== tracks) lanes.push(...roads);
    }
    if (roads.length === 0) {
      land.push({ x0, x1, lateral0: l0, lateral1: l1, row: r.row, front: null });
      continue;
    }
    const spans: [number, number, '-lateral' | '+lateral'][] = [[l0, l1, '-lateral']];
    if (nearer) spans.unshift([nearer[0], nearer[1], '+lateral']);
    for (const [s0, s1, side] of spans) {
      // At the row's ends the lots face the boundary roads, where they run past them.
      const box = { x0, x1, lateral0: s0, lateral1: s1 };
      const a = roadAlong([before], box, '-x') ? x0 + HAMLET_END_LOT_DEPTH_M : x0;
      const b = roadAlong([after], box, '+x') ? x1 - HAMLET_END_LOT_DEPTH_M : x1;
      const [m0, m1] = b - a >= HOUSE_LOT_M ? [a, b] : [x0, x1];
      if (m0 > x0) column(x0, m0, s0, s1, r.row, '-x', before);
      terrace(m0, m1, s0, s1, r.row, side, roads);
      if (m1 < x1) column(m1, x1, s0, s1, r.row, '+x', after);
    }
  }
  return { lanes, land };
}
