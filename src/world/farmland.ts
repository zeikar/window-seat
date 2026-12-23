import {
  FARMLAND,
  GREENHOUSE,
  HOUSE_SHAPES,
  LANDUSE_PARCEL_MIN_LENGTH_M,
  STEAD_BARN_SCALE,
  STEAD_BROADLEAF,
  STEAD_CEDAR,
  STEAD_HOUSE_SCALE,
  TREE_SHAPES,
} from '../config';
import { hash01 } from '../sim/random';
import type { Tree } from './forests';
import type { FootprintSource } from './gauge';
import { houseLook, houseRidge } from './houseLooks';
import type { LandBox, LandParcel, LandRoad } from './landuse';
import type { House, HouseType } from './villages';

/*
 * What stands between the hamlets (#127): farmsteads out in the fields, each with its windbreak, and
 * greenhouses. Pure functions of (seed, world position), no Three.js, on random streams of their
 * own, so nothing the world held before them moves.
 *
 * - A farm's land is a parcel of its own (`farm`), the end of a paddy block or dry field along the
 *   cross track after it, so everything on it is reached by that track and none of it stands in the crop.
 *   Only a block that is farmland from the line outwards has any, so nothing hides it.
 * - A farmstead is composed for one eye, the train's: one large low house with its long front to the line,
 *   the barn by the track at one end, turned to the yard, a newer house now and then at the other, and behind them
 *   the windbreak: a few cedars well above the roof, close together, and a dark clump of broadleaves at one end.
 * - Greenhouses are long low tunnels along the line, one to three side by side, beside a farmstead at the end
 *   away from its track, so they hide none of it, or by a track alone.
 * - Most blocks have neither: a farmstead says more alone (FARMLAND).
 */

/** What a farm's land is for: a farmstead or greenhouses. */
export type FarmUse = 'stead' | 'glass';

export interface FarmLot {
  use: FarmUse;
  /** The road along its +x side. */
  road: number;
  /** Its bare, trodden ground. */
  yard: LandBox;
  /** How much of its length, from its start, is a farmstead's greenhouses' (m). */
  glassM: number;
}

/** The ids each farm's land takes: its own, then one for every house on it but the first. */
export const FARM_LOT_IDS = 3;

export interface Greenhouse {
  /** Its middle, along the line and across it, and its length along the line (m). */
  x: number;
  lateral: number;
  length: number;
  /** Old film, gone dull. */
  worn: boolean;
  /** The film rolled up off its side. */
  open: boolean;
}

const SALT_BLOCK = 0x12701;
const SALT_WIDTH = 0x12711;
const SALT_PICK = 0x12721;
const SALT_STEAD = 0x12801;
const SALT_CEDAR = 0x12841;
const SALT_CLUMP = 0x12881;
const SALT_GLASS = 0x128c1;

const EPS = 1e-6;
/** Bare ground reaches this far round what stands on it (m), and all stands this far in from the land's edges. */
const YARD_M = 1.2;
const INSET_M = 1.6;

const between = ([a, b]: readonly [number, number], r: number): number => a + (b - a) * r;

/**
 * The farms' land of a block, cut off the ends of `mine` (its farmland's parcels, shortened here) along
 * the road `after` it.
 */
export function farmLots(seed: number, block: number, mine: readonly LandParcel[], after: LandRoad): Omit<LandParcel, 'id'>[] {
  // Where two blocks running call for a farmstead, the lower draw has it.
  const draw = hash01(seed, block, SALT_BLOCK);
  const stead = draw < FARMLAND.steadShare && draw < hash01(seed, block - 1, SALT_BLOCK);
  const glass = !stead && hash01(seed, block, SALT_BLOCK + 1) < FARMLAND.glassShare;
  if (!stead && !glass) return [];
  const width = between(FARMLAND.widthM, hash01(seed, block, SALT_WIDTH));
  const free = mine.filter(
    (p) =>
      (p.kind === 'paddy' || p.kind === 'field') &&
      Math.abs(p.x1 - after.x0) <= EPS &&
      after.lateral0 <= p.lateral0 + EPS &&
      after.lateral1 >= p.lateral1 - EPS &&
      p.lateral0 >= FARMLAND.nearM &&
      p.lateral0 <= FARMLAND.farM &&
      p.x1 - p.x0 >= LANDUSE_PARCEL_MIN_LENGTH_M + width,
  );
  const cut = (p: LandParcel, use: FarmUse, glassM: number): Omit<LandParcel, 'id'> => {
    const box: LandBox = { x0: p.x1 - width - glassM, x1: p.x1, lateral0: p.lateral0, lateral1: p.lateral1 };
    p.x1 = box.x0;
    return { kind: 'farm', ...box, farm: { use, road: after.id, yard: use === 'stead' ? steadYard(box) : glassYard(seed, block, box), glassM } };
  };
  const pick = hash01(seed, block, SALT_PICK);
  if (glass) {
    const p = free[Math.floor(pick * free.length)];
    return p ? [cut(p, 'glass', 0)] : [];
  }
  const { steadNearM, steadDepthM, steadGlassShare, besideM } = FARMLAND;
  const sites = free.filter((p) => p.lateral0 >= steadNearM && p.lateral1 - p.lateral0 >= steadDepthM);
  const site = sites[Math.floor(pick * sites.length)];
  if (!site) return [];
  const room = site.x1 - site.x0 - width - LANDUSE_PARCEL_MIN_LENGTH_M;
  return [cut(site, 'stead', room >= besideM && hash01(seed, block, SALT_PICK + 1) < steadGlassShare ? besideM : 0)];
}

const HOUSE = HOUSE_SHAPES.hipped;
/** The strip along a farmstead's back its windbreak stands on (m). */
const BREAK_M = 7.2;
/** Where the main house's middle is, back from the farmstead's far edge (m). */
const HOUSE_BACK_M = BREAK_M + (HOUSE.depth / 2 + HOUSE.overhang) * STEAD_HOUSE_SCALE[1];

function steadYard(b: LandBox): LandBox {
  const front = Math.max(b.lateral0 + 0.6, b.lateral1 - HOUSE_BACK_M - 13);
  return { x0: b.x0 + YARD_M, x1: b.x1, lateral0: front, lateral1: b.lateral1 - BREAK_M + 0.5 };
}

/** How many tunnels stand side by side on greenhouse land `depth` deep. */
function tunnels(seed: number, key: number, depth: number): number {
  const { width, gapM, most } = GREENHOUSE;
  const room = Math.floor((depth - 2 * INSET_M + gapM) / (width + gapM));
  return Math.max(1, Math.min(room, 1 + Math.floor(hash01(seed, key, SALT_GLASS) * most)));
}

/** The bare ground round the tunnels, along the land's near edge and out to the track. */
function glassYard(seed: number, block: number, b: LandBox): LandBox {
  const n = tunnels(seed, block, b.lateral1 - b.lateral0);
  const deep = n * GREENHOUSE.width + (n - 1) * GREENHOUSE.gapM;
  return { x0: b.x0 + INSET_M - 0.6, x1: b.x1, lateral0: b.lateral0 + INSET_M - 0.8, lateral1: b.lateral0 + INSET_M + deep + 0.8 };
}

export interface FarmContent {
  houses: { house: House; id: number }[];
  trees: Tree[];
  greenhouses: Greenhouse[];
  props: [];
}

/** Everything on a farm's land, in its parcel's frame. */
export function farmContent(seed: number, p: LandParcel, farm: FarmLot): FarmContent {
  const out: FarmContent = { houses: [], trees: [], greenhouses: [], props: [] };
  if (farm.use === 'glass') layTunnels(seed, p, farm.yard, out.greenhouses);
  else {
    layoutStead(seed, { ...p, x0: p.x0 + farm.glassM }, out);
    if (farm.glassM > 0) layBeside(seed, p, farm, out.greenhouses);
  }
  return out;
}

/** Tunnels side by side across `yard`, their ends `endM` short of the track. */
function layTunnels(seed: number, p: LandParcel, yard: LandBox, out: Greenhouse[]): void {
  const { width, gapM } = GREENHOUSE;
  const r = (k: number): number => hash01(seed, p.id, SALT_GLASS + 1 + k);
  const n = Math.round((yard.lateral1 - yard.lateral0 - 1.6 + gapM) / (width + gapM));
  const x0 = p.x0 + INSET_M;
  const end = p.x1 - 3.5;
  const worn = r(0) < 0.3;
  for (let i = 0; i < n; i++) {
    // The one nearest the line the longest, or all of them alike.
    const length = (end - x0) * (r(1) < 0.5 ? 1 : 1 - i * 0.14);
    out.push({ x: end - length / 2, lateral: yard.lateral0 + 0.8 + width / 2 + i * (width + gapM), length, worn: worn !== r(2 + i) < 0.25, open: r(6 + i) < 0.35 });
  }
}

function layoutStead(seed: number, p: LandParcel, out: FarmContent): void {
  const r = (k: number): number => hash01(seed, p.id, SALT_STEAD + k);
  const width = p.x1 - p.x0;
  const place = (n: number, type: HouseType, scale: number, x: number, lateral: number, rotation: number): House => {
    const shape = HOUSE_SHAPES[type];
    const hx = (shape.width / 2 + shape.overhang) * scale;
    const hz = (shape.depth / 2 + shape.overhang) * scale;
    const cos = Math.abs(Math.cos(rotation));
    const sin = Math.abs(Math.sin(rotation));
    const look = houseLook(seed, p.id + n, type);
    const house: House = { type, x, lateral, rotation, scale, halfX: cos * hx + sin * hz, halfLateral: sin * hx + cos * hz, height: houseRidge(look.form) * scale, look, laundry: null };
    out.houses.push({ house, id: p.id + n });
    return house;
  };
  // The main house, its front to the line, before the windbreak.
  const line = p.lateral1 - HOUSE_BACK_M;
  const newer = r(0) < 0.5;
  const at = p.x0 + width * (newer ? 0.53 : 0.44) + (r(1) - 0.5) * 2;
  const main = place(0, 'hipped', between(STEAD_HOUSE_SCALE, r(2)), at, line, (r(3) - 0.5) * 0.06);
  // The barn by the track, turned to the yard, a little before the house.
  const barnX = p.x1 - 2 - (HOUSE_SHAPES.storehouse.depth / 2 + HOUSE_SHAPES.storehouse.overhang) * STEAD_BARN_SCALE;
  place(1, 'storehouse', STEAD_BARN_SCALE, barnX, Math.max(line - 2.5 - r(4) * 2.5, p.lateral0 + 5.5), -Math.PI / 2);
  if (newer) {
    const half = (HOUSE_SHAPES.gabled.width / 2 + HOUSE_SHAPES.gabled.overhang) * 1.0;
    place(2, 'gabled', 0.96, Math.min(p.x0 + 1.4 + half, main.x - main.halfX - half - 0.6), line + 0.6, (r(5) - 0.5) * 0.06);
  }
  // The cedars: two to four behind the main house's one half, unevenly apart, the tallest not at the end.
  const count = 2 + Math.floor(r(6) * 3);
  const side = r(7) < 0.5 ? -1 : 1;
  let x = main.x + side * (1 + r(8) * 2);
  for (let i = 0; i < count; i++) {
    const s = (k: number): number => hash01(seed, p.id, SALT_CEDAR + i * 4 + k);
    const height = STEAD_CEDAR.minHeight + (i === 1 ? 0.7 + 0.3 * s(0) : 0.75 * s(0)) * (STEAD_CEDAR.maxHeight - STEAD_CEDAR.minHeight);
    const crown = height * TREE_SHAPES.cedar.crown;
    if (x - crown < p.x0 + 0.3 || x + crown > p.x1 - 0.3) break;
    out.trees.push({ kind: 'cedar', x, lateral: p.lateral1 - crown - 0.3 - s(1) * Math.max(0, BREAK_M - 2 * crown - 0.4), height, crown, rotation: s(2) * Math.PI * 2 });
    x += side * (2.6 + s(3) * 3.4);
  }
  // The broadleaves: a clump at the other end of the windbreak, over the roofs' shoulders.
  const clump = 3 + Math.floor(r(9) * 2);
  let c = side > 0 ? p.x0 + 4.4 : p.x1 - 4.4;
  for (let i = 0; i < clump; i++) {
    const s = (k: number): number => hash01(seed, p.id, SALT_CLUMP + i * 4 + k);
    const height = between([STEAD_BROADLEAF.minHeight, STEAD_BROADLEAF.maxHeight], s(0));
    const crown = Math.min(height * TREE_SHAPES.broadleaf.crown, BREAK_M / 2 - 0.2);
    out.trees.push({ kind: 'broadleaf', x: c, lateral: p.lateral1 - crown - 0.2, height, crown, rotation: s(2) * Math.PI * 2 });
    c += side * (3.4 + s(3) * 1.6);
  }
  out.trees = out.trees.filter((t) => !out.houses.some(({ house }) => inHouse(t, house)));
}

/** Whether a crown reaches into a house's box. */
const inHouse = (t: Tree, h: House): boolean => Math.abs(t.x - h.x) < t.crown + h.halfX && Math.abs(t.lateral - h.lateral) < t.crown + h.halfLateral;

/** A farmstead's own tunnels, one or two behind one another across its yard's end away from the track. */
function layBeside(seed: number, p: LandParcel, { yard, glassM }: FarmLot, out: Greenhouse[]): void {
  const r = (k: number): number => hash01(seed, p.id, SALT_GLASS + 1 + k);
  const { width, gapM } = GREENHOUSE;
  const n = r(0) < 0.6 ? 2 : 1;
  const x0 = p.x0 + INSET_M;
  for (let i = 0; i < n; i++) {
    const length = (glassM - INSET_M - 1) * (i === 0 ? 1 : 0.85);
    out.push({ x: x0 + length / 2, lateral: yard.lateral0 + 1.2 + width / 2 + i * (width + gapM), length, worn: r(1) < 0.3, open: r(2 + i) < 0.35 });
  }
}

/** The greenhouses' footprints: the box round each. */
export const greenhouseFootprints: FootprintSource = (chunk, out) => {
  for (const g of chunk.middle.greenhouses) {
    out.push({
      source: 'middle.greenhouses',
      kind: 'greenhouse',
      x0: g.x - g.length / 2,
      x1: g.x + g.length / 2,
      lateral0: g.lateral - GREENHOUSE.width / 2,
      lateral1: g.lateral + GREENHOUSE.width / 2,
      bottom: 0,
      top: GREENHOUSE.height,
    });
  }
};
