import {
  CRATES,
  FARMLAND,
  FIELD_BANK,
  GREENHOUSE,
  HAMLET_HEDGE,
  HAMLET_WALL,
  HOUSE_SHAPES,
  KEI_TRUCK,
  LANDUSE_PARCEL_MIN_DEPTH_M,
  LANDUSE_PARCEL_MIN_LENGTH_M,
  STEAD_BARN_SCALE,
  STEAD_BROADLEAF,
  STEAD_CEDAR,
  STEAD_FRONT_SHARE,
  STEAD_HOUSE_SCALE,
  STEAD_PERSIMMON,
  STEAD_SHRUB,
  TREE_SHAPES,
} from '../config';
import { hash01 } from '../sim/random';
import type { Tree } from './forests';
import type { FootprintSource } from './gauge';
import type { HamletEdge } from './hamletEdges';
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
 * - A grassy bank runs along the near edge of a farm's land and of some of the dry fields.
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

/** What a farmer leaves standing: a white kei truck by the barn, and crates by the tunnels. */
export const FARM_THING_KINDS = ['truck', 'crates'] as const;
export interface FarmThing {
  kind: (typeof FARM_THING_KINDS)[number];
  /** Its middle, along the line and across it (m); it lies along the line. */
  x: number;
  lateral: number;
  /** Its front towards −x. */
  flip: boolean;
}

export interface Greenhouse {
  /** Its middle, along the line and across it, and its length along the line (m). */
  x: number;
  lateral: number;
  length: number;
  /** Old film, gone dull. */
  worn: boolean;
  /** The film rolled up off its side. */
  open: boolean;
  /** A lamp or two over what grows in it, left on in the evening. */
  lamp: boolean;
}

const SALT_BLOCK = 0x12701;
const SALT_WIDTH = 0x12711;
const SALT_PICK = 0x12721;
const SALT_STEAD = 0x12801;
const SALT_CEDAR = 0x12841;
const SALT_CLUMP = 0x12881;
const SALT_GLASS = 0x128c1;
const SALT_YARD = 0x12941;
const SALT_BANK = 0x12981;

const EPS = 1e-6;
/** Bare ground reaches this far round what stands on it (m), and all stands this far in from the land's edges. */
const YARD_M = 1;
const INSET_M = 1.6;

const between = ([a, b]: readonly [number, number], r: number): number => a + (b - a) * r;

/** What a block calls for by itself: a farmstead, greenhouses, or nothing. */
function wanted(seed: number, block: number): FarmUse | null {
  // Where neighbouring blocks call for a farmstead, the lowest draw has it.
  const draw = (b: number): number => hash01(seed, b, SALT_BLOCK);
  if (draw(block) < Math.min(FARMLAND.steadShare, draw(block - 1), draw(block + 1))) return 'stead';
  return hash01(seed, block, SALT_BLOCK + 1) < FARMLAND.glassShare ? 'glass' : null;
}

/**
 * What stands in block `block`, the `n`-th of its segment: what it calls for, but nothing where the
 * FARMLAND.most blocks before it all called for something, nor in a segment's first block, so no more
 * than that many running ever have anything.
 */
function useOf(seed: number, block: number, n: number): FarmUse | null {
  const use = n > 0 ? wanted(seed, block) : null;
  if (!use) return null;
  for (let i = 1; i <= FARMLAND.most; i++) if (n - i < 1 || !wanted(seed, block - i)) return use;
  return null;
}

/**
 * The farms' land of a block, the `n`-th of its segment, cut off the ends of `mine` (its farmland's
 * parcels, shortened here) along the road `after` it, but for the bank along its near edge ({@link fieldBanks}).
 */
export function farmLots(seed: number, block: number, n: number, mine: readonly LandParcel[], after: LandRoad): Omit<LandParcel, 'id'>[] {
  const use = useOf(seed, block, n);
  if (!use) return [];
  const width = between(use === 'stead' ? FARMLAND.steadM : FARMLAND.glassM, hash01(seed, block, SALT_WIDTH));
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
    const box: LandBox = { x0: p.x1 - width - glassM, x1: p.x1, lateral0: p.lateral0 + FIELD_BANK.widthM, lateral1: p.lateral1 };
    p.x1 = box.x0;
    return { kind: 'farm', ...box, farm: { use, road: after.id, yard: use === 'stead' ? steadYard(box) : glassYard(seed, block, box), glassM } };
  };
  const pick = hash01(seed, block, SALT_PICK);
  if (use === 'glass') {
    const p = free[Math.floor(pick * free.length)];
    return p ? [cut(p, 'glass', 0)] : [];
  }
  const { steadNearM, steadDepthM, steadGlassShare, besideM } = FARMLAND;
  const sites = free.filter((p) => p.lateral0 >= steadNearM && p.lateral1 - p.lateral0 >= steadDepthM + FIELD_BANK.widthM);
  const site = sites[Math.floor(pick * sites.length)];
  if (!site) return [];
  const room = site.x1 - site.x0 - width - LANDUSE_PARCEL_MIN_LENGTH_M;
  return [cut(site, 'stead', room >= besideM && hash01(seed, block, SALT_PICK + 1) < steadGlassShare ? besideM : 0)];
}

/** The grassy banks along the near edges of a block's `farms` and of some of its dry fields (`mine`, cut back here). */
export function fieldBanks(seed: number, block: number, mine: readonly LandParcel[], farms: readonly LandBox[]): Omit<LandParcel, 'id'>[] {
  const { widthM, share, nearM } = FIELD_BANK;
  const out: Omit<LandParcel, 'id'>[] = [];
  for (const f of farms) out.push({ kind: 'bank', x0: f.x0, x1: f.x1, lateral0: f.lateral0 - widthM, lateral1: f.lateral0 });
  mine.forEach((p, i) => {
    if (p.kind !== 'field' || p.lateral0 < nearM || p.lateral1 - p.lateral0 < LANDUSE_PARCEL_MIN_DEPTH_M + widthM) return;
    if (hash01(seed, block, SALT_BANK + i) >= share) return;
    out.push({ kind: 'bank', x0: p.x0, x1: p.x1, lateral0: p.lateral0, lateral1: p.lateral0 + widthM });
    p.lateral0 += widthM;
  });
  return out;
}

const HOUSE = HOUSE_SHAPES.hipped;
/** The strip along a farmstead's back its windbreak stands on (m). */
const BREAK_M = 7.8;
/** Where the main house's middle is, back from the farmstead's far edge (m). */
const HOUSE_BACK_M = BREAK_M + (HOUSE.depth / 2 + HOUSE.overhang) * STEAD_HOUSE_SCALE[1];

function steadYard(b: LandBox): LandBox {
  const front = Math.max(b.lateral0 + 0.6, b.lateral1 - HOUSE_BACK_M - 13);
  return { x0: b.x0 + YARD_M, x1: b.x1, lateral0: front, lateral1: b.lateral1 - BREAK_M + 0.5 };
}

/** How many tunnels stand side by side on greenhouse land `depth` deep. */
function tunnels(seed: number, key: number, depth: number): number {
  const { width, gapM, odds } = GREENHOUSE;
  const room = Math.floor((depth - 2 * INSET_M + gapM) / (width + gapM));
  const r = hash01(seed, key, SALT_GLASS);
  return Math.max(1, Math.min(room, r < odds[0] ? 1 : r < odds[0] + odds[1] ? 2 : 3));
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
  things: FarmThing[];
}

/** Everything on a farm's land, in its parcel's frame. */
export function farmContent(seed: number, p: LandParcel, farm: FarmLot): FarmContent {
  const out: FarmContent = { houses: [], trees: [], greenhouses: [], things: [] };
  if (farm.use === 'glass') layTunnels(seed, p, farm.yard, out);
  else {
    layoutStead(seed, p, farm, out);
    if (farm.glassM > 0) layBeside(seed, p, farm, out.greenhouses);
  }
  return out;
}

/** Tunnels side by side across `yard`, their ends `endM` short of the track. */
function layTunnels(seed: number, p: LandParcel, yard: LandBox, out: FarmContent): void {
  const { width, gapM } = GREENHOUSE;
  const r = (k: number): number => hash01(seed, p.id, SALT_GLASS + 1 + k);
  const n = Math.round((yard.lateral1 - yard.lateral0 - 1.6 + gapM) / (width + gapM));
  const x0 = p.x0 + INSET_M;
  const end = p.x1 - 4.4;
  const worn = r(0) < 0.3;
  for (let i = 0; i < n; i++) {
    // Each built when it was needed: no two quite of a length.
    const length = (end - x0) * (0.72 + 0.28 * r(10 + i));
    out.greenhouses.push({ x: end - length / 2, lateral: yard.lateral0 + 0.8 + width / 2 + i * (width + gapM), length, worn: worn !== r(2 + i) < 0.25, open: r(6 + i) < 0.35, lamp: r(18 + i) < GREENHOUSE.lampShare });
  }
  // Crates by the track, before the doors.
  if (r(1) < 0.6) out.things.push({ kind: 'crates', x: p.x1 - 2.1, lateral: yard.lateral0 + 1.4 + r(14) * (yard.lateral1 - yard.lateral0 - 2.8), flip: false });
}

/** A farmstead on the end of its `land` along the track. */
function layoutStead(seed: number, land: LandParcel, farm: FarmLot, out: FarmContent): void {
  const { yard } = farm;
  const p = { ...land, x0: land.x0 + farm.glassM };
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
  const barn = place(1, 'storehouse', STEAD_BARN_SCALE, barnX, Math.max(line - 2.5 - r(4) * 2.5, p.lateral0 + 5.5), -Math.PI / 2);
  if (newer) {
    const half = (HOUSE_SHAPES.gabled.width / 2 + HOUSE_SHAPES.gabled.overhang) * 1.0;
    place(2, 'gabled', 0.96, Math.max(Math.min(p.x0 + 1.4 + half, main.x - main.halfX - half - 0.6), p.x0 + YARD_M + half), line + 0.6, (r(5) - 0.5) * 0.06);
  }
  // The cedars: two to four behind the main house's one half, unevenly apart, the tallest not at the end.
  const count = 2 + Math.floor(r(6) * 3);
  const side = r(7) < 0.5 ? -1 : 1;
  let x = main.x + side * (1 + r(8) * 2);
  for (let i = 0; i < count; i++) {
    const s = (k: number): number => hash01(seed, p.id, SALT_CEDAR + i * 4 + k);
    const height = STEAD_CEDAR.minHeight + (i === 1 ? 0.7 + 0.3 * s(0) : 0.75 * s(0)) * (STEAD_CEDAR.maxHeight - STEAD_CEDAR.minHeight);
    const crown = Math.min(height * TREE_SHAPES.cedar.crown * STEAD_CEDAR.spread, BREAK_M / 2 - 0.4);
    if (x - crown < p.x0 + 0.3 || x + crown > p.x1 - 0.3) break;
    out.trees.push({ kind: 'cedar', x, lateral: p.lateral1 - crown - 0.3 - s(1) * Math.max(0, BREAK_M - 2 * crown - 0.8), height, crown, rotation: s(2) * Math.PI * 2, low: true });
    // Two stand close, their boughs into each other's; the rest apart.
    x += side * (i === (count > 2 ? 1 : 0) ? 1.9 + s(3) * 0.8 : 3.2 + s(3) * 3);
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
  // In the yard: a persimmon before the walls, a shrub or two at the houses' corners.
  const y = (k: number): number => hash01(seed, p.id, SALT_YARD + k);
  if (y(0) < STEAD_PERSIMMON.share) {
    const height = between([STEAD_PERSIMMON.minHeight, STEAD_PERSIMMON.maxHeight], y(1));
    const crown = height * TREE_SHAPES.bush.crown;
    out.trees.push({ kind: 'bush', x: main.x + (y(2) < 0.5 ? -1 : 1) * (main.halfX - y(3) * 3), lateral: Math.max(yard.lateral0 + crown + 0.9, main.lateral - main.halfLateral - crown - 1.2 - y(4) * 3), height, crown, rotation: y(5) * Math.PI * 2, fruit: true });
  }
  for (const [k, h] of out.houses.map(({ house }) => house).entries()) {
    if (y(8 + k) > 0.7 || h === barn) continue;
    const height = between([STEAD_SHRUB.minHeight, STEAD_SHRUB.maxHeight], y(12 + k));
    const crown = height * TREE_SHAPES.bush.crown;
    out.trees.push({ kind: 'bush', x: h.x + (y(16 + k) < 0.5 ? -1 : 1) * (h.halfX - 0.6), lateral: h.lateral - h.halfLateral - crown - 0.15, height, crown, rotation: y(20 + k) * Math.PI * 2 });
  }
  // The truck by the barn, before it.
  const front = barn.lateral - barn.halfLateral - KEI_TRUCK.width / 2 - 0.6;
  if (y(24) < KEI_TRUCK.share && front - KEI_TRUCK.width / 2 > yard.lateral0 + 1.2) {
    const truck: FarmThing = { kind: 'truck', x: barn.x - 1 - y(25) * 1.5, lateral: front, flip: y(26) < 0.5 };
    out.things.push(truck);
    const box = thingBox(truck);
    out.trees = out.trees.filter((t) => t.x + t.crown < box.x0 || t.x - t.crown > box.x1 || t.lateral + t.crown < box.lateral0 || t.lateral - t.crown > box.lateral1);
  }
  // None in a house, over the wall or the hedge, or past the land.
  const edges = farmEdges(seed, land, farm);
  const over = (t: Tree, b: LandBox): boolean => t.x + t.crown > b.x0 && t.x - t.crown < b.x1 && t.lateral + t.crown > b.lateral0 && t.lateral - t.crown < b.lateral1;
  const inside = (t: Tree): boolean => t.x - t.crown >= p.x0 && t.x + t.crown <= p.x1 && t.lateral - t.crown >= p.lateral0 && t.lateral + t.crown <= p.lateral1;
  out.trees = out.trees.filter((t) => inside(t) && !edges.some((e) => over(t, e)) && !out.houses.some(({ house }) => inHouse(t, house)));
}

/** Whether a crown reaches into a house's box. */
const inHouse = (t: Tree, h: House): boolean => Math.abs(t.x - h.x) < t.crown + h.halfX && Math.abs(t.lateral - h.lateral) < t.crown + h.halfLateral;

/** A farmstead's own tunnels, one or two behind one another across its yard's end away from the track. */
function layBeside(seed: number, p: LandParcel, { yard, glassM }: FarmLot, out: Greenhouse[]): void {
  const r = (k: number): number => hash01(seed, p.id, SALT_GLASS + 1 + k);
  const { width, gapM } = GREENHOUSE;
  const n = r(0) < 0.75 && yard.lateral1 - yard.lateral0 >= 1.5 + 2 * width + gapM ? 2 : 1;
  const x0 = p.x0 + INSET_M;
  for (let i = 0; i < n; i++) {
    const length = (glassM - INSET_M - 1) * (i === 0 ? 1 : 0.85);
    out.push({ x: x0 + length / 2, lateral: yard.lateral0 + 1.2 + width / 2 + i * (width + gapM), length, worn: r(1) < 0.3, open: r(2 + i) < 0.35, lamp: r(18 + i) < GREENHOUSE.lampShare });
  }
}

/** The box round a greenhouse. */
export function greenhouseBox(g: Greenhouse): LandBox {
  const half = GREENHOUSE.width / 2;
  return { x0: g.x - g.length / 2, x1: g.x + g.length / 2, lateral0: g.lateral - half, lateral1: g.lateral + half };
}

/** The box round a thing on the farm's land. */
export function thingBox(t: FarmThing): LandBox {
  const { length, width } = t.kind === 'truck' ? KEI_TRUCK : CRATES;
  return { x0: t.x - length / 2, x1: t.x + length / 2, lateral0: t.lateral - width / 2, lateral1: t.lateral + width / 2 };
}

/**
 * The wall or hedge along part of a farmstead's front, as a hamlet's lots have (world/hamletEdges.ts), from
 * its end away from the track, open to the yard beside it, and back a little way at that end. World distances.
 */
export function farmEdges(seed: number, p: LandParcel, { use, yard, glassM }: FarmLot): HamletEdge[] {
  if (use !== 'stead') return [];
  // The room before the main house: on shallow land it stands on the front itself.
  const room = p.lateral1 - HOUSE_BACK_M - (HOUSE.depth / 2 + HOUSE.overhang) * STEAD_HOUSE_SCALE[1] - yard.lateral0;
  if (room < 2.2) return [];
  const y = (k: number): number => hash01(seed, p.id, SALT_YARD + 32 + k);
  const kind = y(0) < 0.4 ? 'wall' : 'hedge';
  const strip = kind === 'wall' ? HAMLET_WALL.stripM : HAMLET_HEDGE.stripM;
  const height = kind === 'wall' ? HAMLET_WALL.courses[0] * HAMLET_WALL.courseM + HAMLET_WALL.copingHeightM : between([HAMLET_HEDGE.minHeightM, HAMLET_HEDGE.maxHeightM], y(1));
  const x0 = p.x0 + glassM + YARD_M;
  const x1 = x0 + (p.x1 - x0) * between(STEAD_FRONT_SHARE, y(2));
  const l0 = yard.lateral0;
  const base = { kind, lot: p.id, height } as const;
  return [
    { ...base, run: 0, axis: 'along', x0, x1, lateral0: l0, lateral1: l0 + strip, posts: [false, kind === 'wall'] },
    { ...base, run: 1, axis: 'across', x0, x1: x0 + strip, lateral0: l0 + strip, lateral1: l0 + Math.min(strip + 3 + y(3) * 3, room - 0.4), posts: [false, false] },
  ];
}

/** The things' footprints: the box round each. */
export const farmThingFootprints: FootprintSource = (chunk, out) => {
  for (const t of chunk.middle.farmThings) out.push({ source: 'middle.farmThings', kind: `farm-${t.kind}`, ...thingBox(t), bottom: 0, top: t.kind === 'truck' ? KEI_TRUCK.height : CRATES.height });
};

/** The greenhouses' footprints: the box round each. */
export const greenhouseFootprints: FootprintSource = (chunk, out) => {
  for (const g of chunk.middle.greenhouses) out.push({ source: 'middle.greenhouses', kind: 'greenhouse', ...greenhouseBox(g), bottom: 0, top: GREENHOUSE.height });
};
