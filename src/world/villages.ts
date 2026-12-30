import {
  GARDEN_TREES,
  HAMLET_CORNER,
  HAMLET_OPENING_M,
  HOUSE_AERIAL_M,
  HOUSE_ROTATION_JITTER_DEG,
  HOUSE_SCALE_MAX,
  HOUSE_SCALE_MIN,
  HOUSE_SHAPES,
  HOUSE_SPOT,
  HOUSE_SETBACK_MAX_M,
  HOUSE_SETBACK_MIN_M,
  LOT_MARGIN_M,
  STATION_YARD_LATERAL_M,
  TREE_SHAPES,
  TUNNEL_HILL_OUTER,
  VILLAGE_FEATURE_CLEARANCE_M,
  VILLAGE_VENDING_DEPTH_M,
  VILLAGE_VENDING_EDGE_M,
  VILLAGE_VENDING_ENTRANCE_M,
  VILLAGE_VENDING_FRONT_M,
  VILLAGE_VENDING_GROUP_MAX,
  VILLAGE_VENDING_HEIGHT_M,
  VILLAGE_VENDING_SHARE,
  VILLAGE_VENDING_WIDTH_M,
  type HamletCharacter,
} from '../config';
import { hash01 } from '../sim/random';
import { biomeWeights, emptyWeights, type Biome } from './biomes';
import { farmContent, farmEdges, greenhouseBox, thingBox, type FarmThing, type Greenhouse } from './farmland';
import type { Tree } from './forests';
import type { FootprintSource } from './gauge';
import { FRONT_ROTATION, lotBox, lotPoint, lotSize, lotSpan, type HamletLot, type LotCorner, type LotFront } from './hamlets';
import { doorX, houseLook, houseRidge, laundrySpots, type HouseLook, type HouseSpot } from './houseLooks';
import { landUseIn, lotCharacter, overlapsAny, parcelRow, type LandBox, type LandParcel } from './landuse';
import type { LineFeature } from './line';
import { plotContent, propBox, type Prop } from './props';
import { groveTrees } from './fieldGrove';
import { shrineTrees } from './shrine';
import { tunnelHillReach } from './tunnel';

/*
 * Villages: what stands on the lots of the land use's hamlets (world/hamlets.ts,
 * world/landuse.ts): houses, vending machines, garden trees and marker stones; and on its verge
 * plots by the fields' roads (world/props.ts). Pure functions of (seed, world position), no Three.js, so
 * a chunk holds exactly what lies in it whatever else was generated, and neighbouring chunks
 * agree at their edge.
 *
 * Every lot has one side on a lane or a farm track. On a lot with a house (`built`), the house
 * stands in the lot's yard with its front, a long wall, towards that road: HOUSE_SETBACK_MIN_M to
 * HOUSE_SETBACK_MAX_M back from the lot's edge, so the houses along a lane line up, turned off it
 * by a jitter of a few degrees. Now and then a few vending machines stand at the lot's edge in
 * front of the house, beside its entrance, facing the same road squarely. A garden may hold a few
 * trees, in a row along its back (the side away from the road), rising behind the lot's walls and
 * its house and leaving the rest of the garden open; none stands in a yard, but at a corner. Each house's type, size, turn and place in its yard come from
 * hash(seed, lot). Everything stays inside its own lot, and the lots lie between the roads, farm
 * tracks and ditches and clear of the exclusions (world/landuse.ts), so nothing overlaps or
 * reaches over one. A hamlet's shrine grove (world/shrine.ts) has its own trees, which are among
 * the village's.
 *
 * Where two roads meet, one lot at the junction has the say of its corner (world/hamlets.ts,
 * lotCorner), and just inside it, by the edge of one of the two roads, may stand a row of vending
 * machines facing that road, a marker stone, or a tree (HAMLET_CORNER). A crossing's machines
 * stand at the corner where its road meets the front lane, facing the crossing's road. The lot's
 * wall or hedge is open where they stand (world/hamletEdges.ts). A corner with no room for its
 * thing beside the house and the entrance, or whose lot has machines before its house, is left bare.
 *
 * A hamlet's land is drawn from the biome weights at its block (world/landuse.ts), so the
 * village content follows them block row by block row: none where the village weight is 0 (a
 * block reaching past the weight's end has no lots there), as dense as the lots allow in a
 * village's core, and mixed with paddies and other covers through a transition.
 *
 * Each object belongs to the chunk holding its centre (`x` in [0, length)).
 */

export const HOUSE_TYPES = ['hipped', 'gabled', 'storehouse'] as const;
export type HouseType = (typeof HOUSE_TYPES)[number];

/** Vending machine colour schemes (fictional, no brand); the machines of a row take them by turns. */
export const VILLAGE_VENDING_KINDS = ['pale', 'deep', 'red'] as const;
export type VendingKind = (typeof VILLAGE_VENDING_KINDS)[number];

export interface House {
  type: HouseType;
  /** Chunk-local position of its centre (m) and its lateral distance from the track (m). */
  x: number;
  lateral: number;
  /**
   * Turn about the vertical (rad), as a builder's `rotation.y` (x along the line, z = −lateral):
   * at 0 the house's front, a long wall (its own +z), faces the line, at π/2 towards +x.
   */
  rotation: number;
  /** Size relative to HOUSE_SHAPES[type]. */
  scale: number;
  /** Half the extent of the box round it, eaves included, along the line and across it (m). */
  halfX: number;
  halfLateral: number;
  /** Height of its ridge above the ground (m). */
  height: number;
  /** Its form, its finishes and its fittings (world/houseLooks.ts). */
  look: HouseLook;
  /** Where its washing hangs out to dry, in its own frame at scale 1; null for none. */
  laundry: HouseSpot | null;
}

export interface VendingMachine {
  kind: VendingKind;
  x: number;
  lateral: number;
  /** As House.rotation: at 0 its front faces the line. A quarter turn, with no jitter. */
  rotation: number;
}

/** What one chunk's village fields hold. */
export interface VillageContent {
  houses: House[];
  vendingMachines: VendingMachine[];
  trees: Tree[];
  props: Prop[];
  greenhouses: Greenhouse[];
  farmThings: FarmThing[];
}

// Hash streams, keyed by a lot's parcel id (world/landuse.ts).
const SALT_TYPE = 0x9b31;
const SALT_JITTER = 0x9d01;
const SALT_SCALE = 0x9e01;
const SALT_ALONG = 0x9f01;
const SALT_SETBACK = 0xa001;
const SALT_VENDING = 0xa101;
const SALT_VENDING_COUNT = 0xa201;
const SALT_VENDING_KIND = 0xa301;
const SALT_GARDEN = 0xa401;
const SALT_GARDEN_COUNT = 0xa441;
const SALT_CORNER = 0xa501;
/** Garden trees: four values per tree, GARDEN_TREES.max trees per lot. */
const SALT_GARDEN_TREE = 0xc001;

/**
 * Pool size: the most vending machines a slot draws per chunk. The hard bound (three machines
 * before each house) is far above what the shares and odds produce (at most 30 over 300 seeds ×
 * 300 chunks), so the pool is sized from that with headroom; world/villages.test.ts checks a sample
 * of chunks stays within 80% of it. A chunk beyond it would drop its extra machines, not fail.
 * (The houses' room is render/villages.ts's MAX_HOUSE_TRIANGLES.)
 */
export const MAX_VILLAGE_VENDING = 40;

function pickType(r: number, odds: HamletCharacter['types']): HouseType {
  let total = 0;
  for (const t of HOUSE_TYPES) total += odds[t];
  let left = r * total;
  for (const t of HOUSE_TYPES) {
    left -= odds[t];
    if (left < 0) return t;
  }
  return HOUSE_TYPES[HOUSE_TYPES.length - 1] as HouseType;
}

const presence = emptyWeights();

/**
 * Whether a biome has any weight at world distance `x`. A field's cover is drawn from the
 * weights at its middle, so a field may reach a little past where its biome ends; content is
 * only placed where its biome is present, so it is exactly absent where the weight is 0.
 */
export function biomePresent(seed: number, biome: Biome, x: number): boolean {
  return biomeWeights(seed, x, presence)[biome] > 0;
}

/**
 * Whether an area from `x0` to `x1` along the line (world m), from `lateral0` out to `lateral1`,
 * keeps `clearance` (default VILLAGE_FEATURE_CLEARANCE_M) from every feature's extent: from a
 * station's only within STATION_YARD_LATERAL_M of the track, from any other's at every lateral
 * distance. A tunnel's extent takes in its hill's flanks (world/tunnel.ts), which reach further
 * beyond its portals the further out the area reaches, up to the hill's outer foot.
 */
export function clearOfFeatures(
  features: readonly LineFeature[],
  x0: number,
  x1: number,
  lateral0: number,
  lateral1: number,
  clearance = VILLAGE_FEATURE_CLEARANCE_M,
): boolean {
  for (const f of features) {
    const reach = featureReach(f, lateral0, lateral1);
    if (x1 > f.start - reach - clearance && x0 < f.end + reach + clearance) return false;
  }
  return true;
}

/** How far a feature reaches past its extent along the line for an area from `lateral0` out to `lateral1` (m); -Infinity where it doesn't reach the area at all. */
function featureReach(f: LineFeature, lateral0: number, lateral1: number): number {
  if (f.kind === 'station' && lateral0 >= STATION_YARD_LATERAL_M) return -Infinity;
  return f.kind === 'tunnel' && lateral0 < TUNNEL_HILL_OUTER ? tunnelHillReach(Math.min(lateral1, TUNNEL_HILL_OUTER)) : 0;
}

/** The part of [x0, x1] (world m) that {@link clearOfFeatures} leaves of such an area: what lies by one of its ends, as a crossing does by a parcel's, moves that end in. */
export function clearRun(features: readonly LineFeature[], x0: number, x1: number, lateral0: number, lateral1: number): readonly [from: number, to: number] {
  let [from, to] = [x0, x1];
  for (const f of features) {
    const reach = featureReach(f, lateral0, lateral1) + VILLAGE_FEATURE_CLEARANCE_M;
    if (x1 <= f.start - reach || x0 >= f.end + reach) continue;
    if (f.start + f.end < x0 + x1) from = Math.max(from, f.end + reach);
    else to = Math.min(to, f.start - reach);
  }
  return [from, to];
}

/**
 * What the hamlets' lots and the verge plots hold whose centres lie in [start, end) (world m),
 * with positions chunk-local to `start`.
 */
export function generateVillage(seed: number, start: number, end: number): VillageContent {
  const out: VillageContent = { houses: [], vendingMachines: [], trees: [], props: [], greenhouses: [], farmThings: [] };
  const keep = <T extends { x: number }>(from: readonly T[], to: T[]): void => {
    for (const o of from) if (o.x >= start && o.x < end) to.push({ ...o, x: o.x - start });
  };
  // Every parcel overlapping the chunk: its content stays inside it.
  for (const p of landUseIn(seed, start, end).parcels) {
    if (p.lot) {
      const own = lotContent(seed, p, p.lot);
      keep(own.houses, out.houses);
      keep(own.vendingMachines, out.vendingMachines);
      keep(own.trees, out.trees);
      keep(own.props, out.props);
    }
    if (p.farm) {
      const own = farmContent(seed, p, p.farm);
      // Each house by its own number, as if it stood on a lot of its own.
      const all: VillageContent = { ...own, houses: own.houses.map((h) => h.house), vendingMachines: [], props: [], farmThings: own.things };
      const boxes = [...own.greenhouses.map(greenhouseBox), ...own.things.map(thingBox), ...farmEdges(seed, p, p.farm)];
      own.houses.forEach(({ house, id }) => fitHouse(seed, { ...p, id }, house, all, [...boxes, ...all.houses.filter((h) => h !== house).map(houseBox)]));
      keep(all.houses, out.houses);
      keep(all.trees, out.trees);
      keep(all.greenhouses, out.greenhouses);
      keep(all.farmThings, out.farmThings);
    }
    if (p.shrine) keep(shrineTrees(seed, p, p.shrine), out.trees);
    if (p.sacred) keep(groveTrees(seed, p, p.sacred), out.trees);
    if (p.plot) {
      const own = plotContent(seed, p, p.plot);
      keep(own.props, out.props);
      keep(own.trees, out.trees);
    }
  }
  return out;
}

/** The box round a house, eaves included. */
export function houseBox(h: House): LandBox {
  return { x0: h.x - h.halfX, x1: h.x + h.halfX, lateral0: h.lateral - h.halfLateral, lateral1: h.lateral + h.halfLateral };
}

/** The box round a vending machine as it is turned. */
export function vendingBox(m: VendingMachine): LandBox {
  const { halfX, halfLateral } = vendingExtent(m.rotation);
  return { x0: m.x - halfX, x1: m.x + halfX, lateral0: m.lateral - halfLateral, lateral1: m.lateral + halfLateral };
}

/** The box round a tree's crown. */
function crownBox(x: number, lateral: number, crown: number): LandBox {
  return { x0: x - crown, x1: x + crown, lateral0: lateral - crown, lateral1: lateral + crown };
}

const clearOf = (taken: readonly LandBox[], b: LandBox, gap: number): boolean => !overlapsAny(taken, b.x0 - gap, b.x1 + gap, b.lateral0 - gap, b.lateral1 + gap);

/** Everything standing on one lot, in its parcel's frame. */
export function lotContent(seed: number, p: LandParcel, lot: HamletLot): VillageContent {
  const out: VillageContent = { houses: [], vendingMachines: [], trees: [], props: [], greenhouses: [], farmThings: [] };
  if (lot.yard) furnishYard(seed, p, lot, lot.yard, out);
  // Its entrance is kept clear, as wide as its walls open and as deep as a gate's swing.
  const across = lot.front === '-x' || lot.front === '+x';
  const door = across ? lot.entrance.lateral - p.lateral0 : lot.entrance.x - p.x0;
  const taken = [...out.houses.map(houseBox), ...out.vendingMachines.map(vendingBox), lotBox(p, lot.front, door - HAMLET_OPENING_M / 2, door + HAMLET_OPENING_M / 2, 0, HAMLET_OPENING_M)];
  // A lot has one row of machines at most, and nothing else beside it.
  if (lot.corner && out.vendingMachines.length === 0) furnishCorner(seed, p, lot.corner, taken, out);
  plantGarden(seed, p, lot, taken, out.trees);
  for (const h of out.houses) fitHouse(seed, p, h, out);
  return out;
}

/** The box round a part of a house's own, a porch or its washing, as the house is turned. */
export function spotBox(h: House, spot: HouseSpot): LandBox {
  const cos = Math.cos(h.rotation);
  const sin = Math.sin(h.rotation);
  const x = h.x + h.scale * (spot.x * cos + spot.z * sin);
  const lateral = h.lateral + h.scale * (spot.x * sin - spot.z * cos);
  const halfX = h.scale * (Math.abs(cos) * spot.halfWidth + Math.abs(sin) * spot.halfDepth);
  const halfLateral = h.scale * (Math.abs(sin) * spot.halfWidth + Math.abs(cos) * spot.halfDepth);
  return { x0: x - halfX, x1: x + halfX, lateral0: lateral - halfLateral, lateral1: lateral + halfLateral };
}

/**
 * Give a house its porch and its washing where the lot has room for them, once all else stands on
 * it: they give way to what is there (`others` too), so they move nothing.
 */
function fitHouse(seed: number, p: LandParcel, h: House, out: VillageContent, others: readonly LandBox[] = []): void {
  const { gapM, edgeM } = HOUSE_SPOT;
  const taken = [...out.vendingMachines.map(vendingBox), ...out.trees.map((t) => crownBox(t.x, t.lateral, t.crown)), ...out.props.map(propBox), ...others];
  const free = (b: LandBox): boolean => b.x0 >= p.x0 + edgeM && b.x1 <= p.x1 - edgeM && b.lateral0 >= p.lateral0 + edgeM && b.lateral1 <= p.lateral1 - edgeM && clearOf(taken, b, gapM);
  const { porch } = h.look;
  if (porch && !free(spotBox(h, porch))) h.look = { ...h.look, porch: null };
  // Nothing hangs before the door, or into the eaves.
  taken.push(houseBox(h));
  const door = doorX(h.type, h.look.form, h.look.flip);
  if (door !== null) taken.push(spotBox(h, { x: door, z: HOUSE_SHAPES[h.type].depth / 2 + 1, halfWidth: 1.3, halfDepth: 1 }));
  h.laundry = laundrySpots(seed, p.id, h.type, lotCharacter(seed, p.id)).find((spot) => free(spotBox(h, spot))) ?? null;
}

/** A lot's house in its yard, and the vending machines before it, maybe. */
function furnishYard(seed: number, p: LandParcel, lot: HamletLot, yard: LandBox, out: VillageContent): void {
  const r = (salt: number): number => hash01(seed, p.id, salt);
  // The house in its yard, in the yard's own frame: `u` along the front, `v` back from the road.
  const hamlet = lotCharacter(seed, p.id);
  const type = pickType(r(SALT_TYPE), hamlet.types);
  const shape = HOUSE_SHAPES[type];
  const rotation = FRONT_ROTATION[lot.front] + ((r(SALT_JITTER) * 2 - 1) * HOUSE_ROTATION_JITTER_DEG * Math.PI) / 180;
  const scale = HOUSE_SCALE_MIN + r(SALT_SCALE) * (HOUSE_SCALE_MAX - HOUSE_SCALE_MIN);
  const vending = r(SALT_VENDING) < VILLAGE_VENDING_SHARE;
  // The box round the house, eaves and all.
  const hx = (shape.width / 2 + shape.overhang) * scale;
  const hz = (shape.depth / 2 + shape.overhang) * scale;
  const cos = Math.abs(Math.cos(rotation));
  const sin = Math.abs(Math.sin(rotation));
  const halfX = cos * hx + sin * hz;
  const halfLateral = sin * hx + cos * hz;
  const across = lot.front === '-x' || lot.front === '+x';
  const halfFront = across ? halfLateral : halfX;
  const width = lotSize(yard, lot.front).width;
  const free = width / 2 - halfFront;
  if (free < 0) return;
  const play = Math.max(0, free - LOT_MARGIN_M);
  const u = width / 2 + (r(SALT_ALONG) * 2 - 1) * play;
  // The front wall's setback: with machines before it, their room and the eaves' reach at least.
  const least = vending ? VILLAGE_VENDING_FRONT_M + (across ? halfX : halfLateral) - (shape.depth / 2) * scale : HOUSE_SETBACK_MIN_M;
  const setback = Math.min(HOUSE_SETBACK_MAX_M, Math.max(least, HOUSE_SETBACK_MIN_M) + r(SALT_SETBACK) * (HOUSE_SETBACK_MAX_M - HOUSE_SETBACK_MIN_M));
  const look = houseLook(seed, p.id, type, hamlet);
  const height = houseRidge(look.form) * scale;
  out.houses.push({ type, ...lotPoint(yard, lot.front, u, setback + (shape.depth / 2) * scale), rotation, scale, halfX, halfLateral, height, look, laundry: null });
  if (!vending) return;
  // A row of machines at the lot's edge in front of the house, facing its road, on the roomier
  // side of the entrance.
  const count = 1 + Math.floor(r(SALT_VENDING_COUNT) * VILLAGE_VENDING_GROUP_MAX);
  const door = across ? lot.entrance.lateral - yard.lateral0 : lot.entrance.x - yard.x0;
  const beyond = door < width / 2;
  for (let i = 0; i < count; i++) {
    const off = VILLAGE_VENDING_ENTRANCE_M + (i + 0.5) * VILLAGE_VENDING_WIDTH_M;
    const m = lotPoint(yard, lot.front, beyond ? door + off : door - off, VILLAGE_VENDING_EDGE_M + VILLAGE_VENDING_DEPTH_M / 2);
    out.vendingMachines.push({ kind: vendingKind(r(SALT_VENDING_KIND), i), ...m, rotation: FRONT_ROTATION[lot.front] });
  }
}

/** The scheme of a row's machine `i`, the first by `r`: no two neighbours are the same machine. */
const vendingKind = (r: number, i: number): VendingKind => VILLAGE_VENDING_KINDS[(Math.floor(r * VILLAGE_VENDING_KINDS.length) + i) % VILLAGE_VENDING_KINDS.length]!;

/** What stands at the street corner a lot has the say of, clear of `taken`, to which it adds itself. */
function furnishCorner(seed: number, p: LandParcel, corner: LotCorner, taken: LandBox[], out: VillageContent): void {
  const r = (k: number): number => hash01(seed, p.id, SALT_CORNER + k);
  const { crossingVending, vending, marker, tree, insetM, gapM } = HAMLET_CORNER;
  // The road its things stand by: a crossing's own, else mostly the one that runs along the line,
  // on the side of the lot nearer the window.
  const side: LotFront = corner.crossing || r(1) >= (corner.lateral === '-lateral' ? 0.75 : 0.5) ? corner.x : corner.lateral;
  const { width } = lotSize(p, side);
  const upper = side === corner.x ? corner.lateral === '+lateral' : corner.x === '+x';
  /** A box from `u0` to `u1` along that side from the corner, and `v0` to `v1` back from the road. */
  const at = (u0: number, u1: number, v0: number, v1: number): LandBox => (upper ? lotBox(p, side, width - u1, width - u0, v0, v1) : lotBox(p, side, u0, u1, v0, v1));
  const middle = (b: LandBox): { x: number; lateral: number } => ({ x: (b.x0 + b.x1) / 2, lateral: (b.lateral0 + b.lateral1) / 2 });
  const draw = r(0);
  const machines = corner.crossing ? crossingVending : vending;
  if (draw < machines) {
    const count = 1 + Math.floor(r(3) * VILLAGE_VENDING_GROUP_MAX);
    for (let i = 0; i < count; i++) {
      const box = at(insetM + i * VILLAGE_VENDING_WIDTH_M, insetM + (i + 1) * VILLAGE_VENDING_WIDTH_M, VILLAGE_VENDING_EDGE_M, VILLAGE_VENDING_EDGE_M + VILLAGE_VENDING_DEPTH_M);
      if (!clearOf(taken, box, gapM)) break;
      out.vendingMachines.push({ kind: vendingKind(r(2), i), ...middle(box), rotation: FRONT_ROTATION[side] });
    }
    taken.push(...out.vendingMachines.map(vendingBox));
    return;
  }
  if (corner.crossing || draw >= machines + marker + tree) return;
  if (draw < machines + marker) {
    const stone: Prop = { kind: 'marker', ...middle(at(insetM, insetM, insetM, insetM)), rotation: FRONT_ROTATION[side] };
    if (!clearOf(taken, propBox(stone), gapM)) return;
    out.props.push(stone);
    taken.push(propBox(stone));
    return;
  }
  const [least, most] = GARDEN_TREES.corner;
  const height = least + r(4) * (most - least);
  const crown = height * TREE_SHAPES.broadleaf.crown;
  const from = crown + GARDEN_TREES.gapM;
  const trunk = middle(at(from, from, from, from));
  const box = crownBox(trunk.x, trunk.lateral, crown);
  if (!clearOf(taken, box, 0)) return;
  out.trees.push({ kind: 'broadleaf', ...trunk, height, crown, rotation: r(5) * Math.PI * 2 });
  taken.push(box);
}

/** The trees of a lot's garden, maybe: in a row along its back, each crown inside the garden and clear of `taken`. */
function plantGarden(seed: number, p: LandParcel, lot: HamletLot, taken: readonly LandBox[], trees: Tree[]): void {
  const r = (salt: number): number => hash01(seed, p.id, salt);
  const { shareByRow, max, minHeight, maxHeight, leastHeight, stripM, gapM } = GARDEN_TREES;
  if (r(SALT_GARDEN) >= (shareByRow[parcelRow(p)] ?? 0) * lotCharacter(seed, p.id).trees) return;
  const shape = TREE_SHAPES.broadleaf;
  // The garden's strip away from the road, in the lot's frame.
  const { u0, u1, v0, v1 } = lotSpan(p, lot.front, lot.garden);
  const back = Math.max(v0, v1 - stripM);
  const most = Math.min(maxHeight, (Math.min(u1 - u0, v1 - back) / 2 - gapM) / shape.crown);
  if (most < leastHeight) return;
  const count = Math.min(1 + Math.floor(r(SALT_GARDEN_COUNT) * max), Math.max(1, Math.floor((u1 - u0) / (2 * most * shape.crown + gapM))));
  const room = (u1 - u0) / count;
  for (let i = 0; i < count; i++) {
    const s = (k: number): number => r(SALT_GARDEN_TREE + i * 4 + k);
    const least = Math.min(minHeight, most);
    const height = least + s(0) * (most - least);
    const crown = height * shape.crown;
    // Anywhere in its share of the row, its crown inside it.
    const u = u0 + room * i + crown + gapM / 2 + s(1) * Math.max(0, room - 2 * crown - gapM);
    const v = v1 - gapM - crown - s(2) * Math.max(0, v1 - back - 2 * crown - 2 * gapM);
    const at = lotPoint(p, lot.front, u, v);
    if (!clearOf(taken, crownBox(at.x, at.lateral, crown), 0)) continue;
    trees.push({ kind: 'broadleaf', ...at, height, crown, rotation: s(3) * Math.PI * 2 });
  }
}

/** The height of a porch's roof and of a pole of washing, over the ground (m). */
const PORCH_TOP_M = 3.4;
const LAUNDRY_TOP_M = 2.2;

/** The houses' footprints: the box round each, eaves included, from the ground to its ridge or aerial, and those of its porch and its washing. */
export const houseFootprints: FootprintSource = (chunk, out) => {
  for (const h of chunk.middle.houses) {
    out.push({
      source: 'middle.houses',
      kind: `house-${h.type}`,
      ...houseBox(h),
      bottom: 0,
      top: h.height + (h.look.aerial ? HOUSE_AERIAL_M : 0),
    });
    if (h.look.porch) out.push({ source: 'middle.houses', kind: 'porch', ...spotBox(h, h.look.porch), bottom: 0, top: PORCH_TOP_M });
    if (h.laundry) out.push({ source: 'middle.houses', kind: 'washing', ...spotBox(h, h.laundry), bottom: 0, top: LAUNDRY_TOP_M });
  }
};

/** The vending machines' footprints: the box round each, as it is turned. */
export const vendingFootprints: FootprintSource = (chunk, out) => {
  for (const m of chunk.middle.vendingMachines) {
    out.push({
      source: 'middle.vendingMachines',
      kind: 'vending-machine',
      ...vendingBox(m),
      bottom: 0,
      top: VILLAGE_VENDING_HEIGHT_M,
    });
  }
};

/** Half the extent of the box round a vending machine turned by `rotation`, along the line and across it (m). */
export function vendingExtent(rotation: number): { halfX: number; halfLateral: number } {
  const cos = Math.abs(Math.cos(rotation));
  const sin = Math.abs(Math.sin(rotation));
  return {
    halfX: (cos * VILLAGE_VENDING_WIDTH_M + sin * VILLAGE_VENDING_DEPTH_M) / 2,
    halfLateral: (sin * VILLAGE_VENDING_WIDTH_M + cos * VILLAGE_VENDING_DEPTH_M) / 2,
  };
}
