import {
  SHRINE_ASIDE_ODDS,
  SHRINE_BROADLEAF,
  SHRINE_CEDAR,
  SHRINE_COURT,
  SHRINE_GATE,
  SHRINE_HALL,
  SHRINE_LOT_MIN_M,
  SHRINE_NEAR_SHARE,
  SHRINE_PATH_M,
  TREE_SHAPES,
} from '../config';
import { hash01 } from '../sim/random';
import type { Tree, TreeKind } from './forests';
import type { FootprintSource } from './gauge';
import { FRONT_ROTATION, lotBox, lotPoint, lotSize, type HamletLot, type LotFront } from './hamlets';
import { landUseIn, parcelRow, type LandBox, type LandParcel } from './landuse';

/*
 * A hamlet's shrine grove (PLAN §9, "The place"): one lot of its village stretch, where one is
 * big enough, given to a small wooden hall among tall cedars, with a gate at the road. Pure, no
 * Three.js. The hall and the gate are this project's own simple shapes (render/hamletEdges.ts):
 * no real shrine's, and with no writing.
 *
 * The lot is chosen as the land is laid out (world/landuse.ts), by hash among those at least
 * SHRINE_LOT_MIN_M either way, mostly on the nearest row (SHRINE_NEAR_SHARE). In its
 * own frame (world/hamlets.ts, lotBox) the gate stands on the middle of its front, and a swept
 * path runs from it back to the forecourt round the hall. Cedars line both sides and the back,
 * and a broadleaf tree may stand at either front corner, so the front stays open to the road.
 * Every crown stays inside the parcel and clear of the hall. The rest of its ground is rough
 * grass.
 */

/** A shrine grove's parts (world/landuse.ts, LandParcel.shrine), in its parcel's frame. */
export interface ShrinePrecinct {
  /** The id of the road its gate opens on, and the side of the parcel along it. */
  road: number;
  front: LotFront;
  /** The middle of the gate and of the hall, on the ground. */
  gate: { x: number; lateral: number };
  hall: { x: number; lateral: number };
  /** The swept, bare ground: the path from the road, and the forecourt it leads to. */
  swept: LandBox[];
}

export const SHRINE_PART_KINDS = ['gate', 'hall'] as const;
export type ShrinePartKind = (typeof SHRINE_PART_KINDS)[number];

/** A shrine's gate or hall in a chunk: it belongs to the chunk holding its middle. */
export interface ShrinePart {
  kind: ShrinePartKind;
  x: number;
  lateral: number;
  /** As House.rotation (world/villages.ts): at 0 its front faces the line. A quarter turn, with no jitter. */
  rotation: number;
}

const SALT_ROW = 0xe541;
const SALT_LOT = 0xe501;
const SALT_TREE = 0xe601;

/** Half the hall's extent with its eaves, along its front and back from it (m). */
const HALL_U = SHRINE_HALL.width / 2 + SHRINE_HALL.overhang;
const HALL_V = SHRINE_HALL.depth / 2 + SHRINE_HALL.overhang;
/** Trees keep this far in from the parcel's edges, besides their crown, and their crowns this far from the hall (m). */
const TREE_GAP_M = 0.3;
const CEDAR_CROWN = SHRINE_CEDAR.maxHeight * TREE_SHAPES.cedar.crown;

/**
 * The lot of `parcels` that the shrine of segment `k`'s hamlet takes, or null where none is big
 * enough: of those from `from` (world m) on, one on the row its hash calls for, if any is.
 */
export function shrineLot(seed: number, k: number, parcels: readonly LandParcel[], from: number): LandParcel | null {
  const near = hash01(seed, k, SALT_ROW) < SHRINE_NEAR_SHARE;
  let best: LandParcel | null = null;
  let top = 0;
  for (const p of parcels) {
    if (!p.lot || p.x0 < from) continue;
    const { width, depth } = lotSize(p, p.lot.front);
    if (width < SHRINE_LOT_MIN_M || depth < SHRINE_LOT_MIN_M) continue;
    const row = parcelRow(p);
    // The row called for first (the nearest, or the next one out), then any other.
    const score = hash01(seed, p.id, SALT_LOT) * (p.lot.front === '-lateral' ? 1 : SHRINE_ASIDE_ODDS) + (near === (row === 0) ? 1 : 0) + (row < 2 ? 1 : 0);
    if (score > top) {
      best = p;
      top = score;
    }
  }
  return best;
}

/** The shrine on a lot's box, facing the lot's road. */
export function layoutShrine(box: LandBox, { road, front }: HamletLot): ShrinePrecinct {
  const { width, depth } = lotSize(box, front);
  const u = width / 2;
  // As far back as leaves the cedars behind it their crowns.
  const v = Math.min(depth * 0.6, depth - 2 * CEDAR_CROWN - 2 * TREE_GAP_M - HALL_V);
  const court = v - SHRINE_HALL.depth / 2 - SHRINE_COURT.front;
  return {
    road,
    front,
    gate: lotPoint(box, front, u, SHRINE_GATE.setback),
    hall: lotPoint(box, front, u, v),
    swept: [
      lotBox(box, front, u - SHRINE_PATH_M / 2, u + SHRINE_PATH_M / 2, 0, court),
      lotBox(box, front, u - SHRINE_COURT.width / 2, u + SHRINE_COURT.width / 2, court, v + SHRINE_HALL.depth / 2 + 0.4),
    ],
  };
}

/** The trees of a shrine's grove, in its parcel's frame. */
export function shrineTrees(seed: number, p: LandParcel, { front }: ShrinePrecinct): Tree[] {
  const { width, depth } = lotSize(p, front);
  const trees: Tree[] = [];
  const add = (kind: TreeKind, u: number, v: number, height: number, crown: number, turn: number): void => {
    trees.push({ kind, ...lotPoint(p, front, u, v), height, crown, rotation: turn * Math.PI * 2 });
  };
  let n = 0;
  /** The next tree's four values. */
  const draw = (): [number, number, number, number] => {
    const at = SALT_TREE + n++ * 4;
    return [hash01(seed, p.id, at), hash01(seed, p.id, at + 1), hash01(seed, p.id, at + 2), hash01(seed, p.id, at + 3)];
  };
  const { minHeight, maxHeight, pitch, start } = SHRINE_CEDAR;
  /** A cedar near (u, v), moved in from the edge by up to `du` and `dv`. */
  const cedar = (u: number, v: number, inU: number, inV: number): void => {
    const [h, a, b, turn] = draw();
    const height = minHeight + h * (maxHeight - minHeight);
    add('cedar', u + inU * a, v + inV * b, height, height * TREE_SHAPES.cedar.crown, turn);
  };
  const edge = CEDAR_CROWN + TREE_GAP_M;
  // How far in a side's cedars may stand and keep their crowns off the hall.
  const play = Math.min(0.8, Math.max(0, width / 2 - HALL_U - 2 * CEDAR_CROWN - 2 * TREE_GAP_M));
  // Down both sides, from behind the open front to the back corners.
  const back = depth - edge;
  const rows = Math.max(1, Math.round((back - start) / pitch));
  for (let i = 0; i <= rows; i++) {
    const v = start + ((back - start) * i) / rows;
    const inV = i === rows ? 0 : 0.8;
    cedar(edge, v, play, inV);
    cedar(width - edge, v, -play, inV);
  }
  // And along the back between them.
  const across = Math.max(2, Math.round((width - 2 * edge) / pitch));
  for (let i = 1; i < across; i++) cedar(edge + ((width - 2 * edge) * i) / across, back, 0, 0);
  // A broadleaf tree at either front corner, maybe.
  for (const left of [true, false]) {
    const [h, there, , turn] = draw();
    if (there < 0.3) continue;
    const height = SHRINE_BROADLEAF.minHeight + h * (SHRINE_BROADLEAF.maxHeight - SHRINE_BROADLEAF.minHeight);
    const crown = height * TREE_SHAPES.broadleaf.crown;
    const u = crown + TREE_GAP_M;
    add('broadleaf', left ? u : width - u, crown + TREE_GAP_M, height, crown, turn);
  }
  return trees;
}

/** The gates and halls whose middles lie in [start, end) (world m), chunk-local to `start`. */
export function generateShrines(seed: number, start: number, end: number): ShrinePart[] {
  const out: ShrinePart[] = [];
  for (const { shrine } of landUseIn(seed, start, end).parcels) {
    if (!shrine) continue;
    for (const kind of SHRINE_PART_KINDS) {
      const { x, lateral } = shrine[kind];
      if (x >= start && x < end) out.push({ kind, x: x - start, lateral, rotation: FRONT_ROTATION[shrine.front] });
    }
  }
  return out;
}

/** The shrines' footprints: the box round each gate and each hall, eaves included. */
export const shrineFootprints: FootprintSource = (chunk, out) => {
  for (const s of chunk.middle.shrines) {
    const [u, v, top] = s.kind === 'hall' ? [HALL_U, HALL_V, SHRINE_HALL.height] : [SHRINE_GATE.width / 2, SHRINE_GATE.depth / 2, SHRINE_GATE.height];
    const turned = Math.abs(Math.sin(s.rotation)) > 0.5;
    const halfX = turned ? v : u;
    const halfLateral = turned ? u : v;
    out.push({
      source: 'middle.shrines',
      kind: `shrine-${s.kind}`,
      x0: s.x - halfX,
      x1: s.x + halfX,
      lateral0: s.lateral - halfLateral,
      lateral1: s.lateral + halfLateral,
      bottom: 0,
      top,
    });
  }
};
