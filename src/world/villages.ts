import {
  GARDEN_TREE_SHARE,
  GARDEN_TREES_MAX,
  HOUSE_ROTATION_JITTER_DEG,
  HOUSE_SCALE_MAX,
  HOUSE_SCALE_MIN,
  HOUSE_SHAPES,
  HOUSE_SETBACK_MAX_M,
  HOUSE_SETBACK_MIN_M,
  HOUSE_TYPE_ODDS,
  LOT_MARGIN_M,
  NEAR_GROUND_OUTER,
  TREE_SHAPES,
  VILLAGE_VENDING_AT_CROSSING_MAX,
  VILLAGE_VENDING_DEPTH_M,
  VILLAGE_VENDING_EDGE_M,
  VILLAGE_VENDING_ENTRANCE_M,
  VILLAGE_VENDING_FRONT_M,
  VILLAGE_VENDING_GROUP_MAX,
  VILLAGE_VENDING_HEIGHT_M,
  VILLAGE_VENDING_SHARE,
  VILLAGE_VENDING_WIDTH_M,
  STATION_YARD_LATERAL_M,
  VILLAGE_FEATURE_CLEARANCE_M,
  TUNNEL_HILL_OUTER,
} from '../config';
import { hash01 } from '../sim/random';
import { biomeWeights, emptyWeights, type Biome } from './biomes';
import { landReachOver } from './coast';
import type { Tree } from './forests';
import type { FootprintSource } from './gauge';
import { FRONT_ROTATION, lotPoint, lotSize, type HamletLot } from './hamlets';
import { landUseIn, overlapsAny, type LandParcel, type LandUse } from './landuse';
import { featuresIn, type LineFeature } from './line';
import { shrineTrees } from './shrine';
import { TUNNEL_HILL_REACH, tunnelHillReach } from './tunnel';

/*
 * Villages: houses, vending machines and garden trees on the lots of the land use's hamlets
 * (world/hamlets.ts, world/landuse.ts). Pure functions of (seed, world position), no Three.js, so
 * a chunk holds exactly what lies in it whatever else was generated, and neighbouring chunks
 * agree at their edge.
 *
 * Every lot has one side on a lane or a farm track. On a lot with a house (`built`), the house
 * stands in the lot's yard with its front, a long wall, towards that road: HOUSE_SETBACK_MIN_M to
 * HOUSE_SETBACK_MAX_M back from the lot's edge, so the houses along a lane line up, turned off it
 * by a jitter of a few degrees. Now and then a few vending machines stand at the lot's edge in
 * front of the house, beside its entrance, facing the same road squarely. A lot without a house
 * may hold a few garden trees. Each house's type, size, turn and place in its yard come from
 * hash(seed, lot). Everything stays inside its own lot, and the lots lie between the roads, farm
 * tracks and ditches and clear of the exclusions (world/landuse.ts), so nothing overlaps or
 * reaches over one. A hamlet's shrine grove (world/shrine.ts) has its own trees, which are among
 * the village's.
 *
 * Beside each crossing whose corner is on a lot, a few vending machines stand by the road, facing
 * the line, where no road or ditch runs; a lot's own house stands further in.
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

/** Vending machine colour schemes (fictional, no brand). */
export const VILLAGE_VENDING_KINDS = ['pale', 'deep'] as const;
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
}

// Hash streams, keyed by a lot's parcel id (a crossing's feature id for its machines).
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
const SALT_CROSSING_VENDING = 0xa501;
/** Garden trees: four values per tree, GARDEN_TREES_MAX trees per lot. */
const SALT_GARDEN_TREE = 0xc001;

/**
 * Pool sizes: the most houses of one type, and vending machines of one scheme, a slot draws per
 * chunk. The hard bounds (a house of one type on every lot a chunk holds, about 75; three
 * machines before each) are far above what the shares and odds produce (at most 35 houses
 * of a type, gabled, and 26 machines of a scheme over 300 seeds × 300 chunks), so the pools are
 * sized from those with headroom; world/villages.test.ts checks a sample of chunks stays within 80% of them. A chunk beyond a
 * pool would drop its extra instances, not fail.
 */
export const MAX_HOUSES_PER_TYPE = 48;
export const MAX_VILLAGE_VENDING_PER_KIND = 36;

function pickType(r: number): HouseType {
  let total = 0;
  for (const t of HOUSE_TYPES) total += HOUSE_TYPE_ODDS[t];
  let left = r * total;
  for (const t of HOUSE_TYPES) {
    left -= HOUSE_TYPE_ODDS[t];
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
    if (f.kind === 'station' && lateral0 >= STATION_YARD_LATERAL_M) continue;
    const reach = f.kind === 'tunnel' && lateral0 < TUNNEL_HILL_OUTER ? tunnelHillReach(Math.min(lateral1, TUNNEL_HILL_OUTER)) : 0;
    if (x1 > f.start - reach - clearance && x0 < f.end + reach + clearance) return false;
  }
  return true;
}

/**
 * What the hamlets' lots hold whose centres lie in [start, end) (world m), with positions
 * chunk-local to `start`.
 */
export function generateVillage(seed: number, start: number, end: number): VillageContent {
  const out: VillageContent = { houses: [], vendingMachines: [], trees: [] };
  // Every lot overlapping the chunk: a lot's content stays inside it.
  const land = landUseIn(seed, start, end);
  for (const p of land.parcels) {
    if (p.lot) fillLot(seed, p, p.lot, start, end, out);
    if (p.shrine) for (const t of shrineTrees(seed, p, p.shrine)) if (t.x >= start && t.x < end) out.trees.push({ ...t, x: t.x - start });
  }
  crossingVending(seed, land, start, end, out);
  return out;
}

/** Everything standing on one lot, wherever the chunks' edges fall, with positions from the lot's `x0`. */
export function lotContent(seed: number, p: LandParcel, lot: HamletLot): VillageContent {
  const own: VillageContent = { houses: [], vendingMachines: [], trees: [] };
  fillLot(seed, p, lot, p.x0, p.x1, own);
  return own;
}

/** The vending machines by crossing roads whose centres lie in [start, end) (world m), from `start`; `land` is the land use there. */
export function crossingMachines(seed: number, land: LandUse, start: number, end: number): VendingMachine[] {
  const out: VillageContent = { houses: [], vendingMachines: [], trees: [] };
  crossingVending(seed, land, start, end, out);
  return out.vendingMachines;
}

/** One lot's content, kept where its centre is in [start, end). */
function fillLot(seed: number, p: LandParcel, lot: HamletLot, start: number, end: number, out: VillageContent): void {
  const r = (salt: number): number => hash01(seed, p.id, salt);
  if (!lot.yard) {
    // An empty lot: maybe a few garden trees, their crowns inside the lot.
    if (r(SALT_GARDEN) >= GARDEN_TREE_SHARE) return;
    const count = 1 + Math.floor(r(SALT_GARDEN_COUNT) * GARDEN_TREES_MAX);
    const shape = TREE_SHAPES.broadleaf;
    for (let i = 0; i < count; i++) {
      const s = (k: number): number => r(SALT_GARDEN_TREE + i * 4 + k);
      // Garden trees are the smaller half of the broadleaf range.
      const height = shape.minHeight + s(0) * 0.5 * (shape.maxHeight - shape.minHeight);
      const crown = height * shape.crown;
      if (p.x1 - p.x0 < 2 * crown || p.lateral1 - p.lateral0 < 2 * crown) continue;
      const x = p.x0 + crown + s(1) * (p.x1 - p.x0 - 2 * crown);
      const lateral = p.lateral0 + crown + s(2) * (p.lateral1 - p.lateral0 - 2 * crown);
      if (x >= start && x < end) out.trees.push({ kind: 'broadleaf', x: x - start, lateral, height, crown, rotation: s(3) * Math.PI * 2 });
    }
    return;
  }

  // The house in its yard, in the yard's own frame: `u` along the front, `v` back from the road.
  const type = pickType(r(SALT_TYPE));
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
  const yard = lot.yard;
  const width = lotSize(yard, lot.front).width;
  const free = width / 2 - halfFront;
  if (free < 0) return;
  const play = Math.max(0, free - LOT_MARGIN_M);
  const u = width / 2 + (r(SALT_ALONG) * 2 - 1) * play;
  // The front wall's setback: with machines before it, their room and the eaves' reach at least.
  const least = vending ? VILLAGE_VENDING_FRONT_M + (across ? halfX : halfLateral) - (shape.depth / 2) * scale : HOUSE_SETBACK_MIN_M;
  const setback = Math.min(HOUSE_SETBACK_MAX_M, Math.max(least, HOUSE_SETBACK_MIN_M) + r(SALT_SETBACK) * (HOUSE_SETBACK_MAX_M - HOUSE_SETBACK_MIN_M));
  const at = lotPoint(yard, lot.front, u, setback + (shape.depth / 2) * scale);
  if (at.x >= start && at.x < end) {
    const height = (shape.wallHeight + (shape.depth / 2 + shape.overhang) * shape.pitch) * scale;
    out.houses.push({ type, x: at.x - start, lateral: at.lateral, rotation, scale, halfX, halfLateral, height });
  }
  if (!vending) return;
  // A row of machines at the lot's edge in front of the house, facing its road, on the roomier
  // side of the entrance.
  const kind = VILLAGE_VENDING_KINDS[r(SALT_VENDING_KIND) < 0.5 ? 0 : 1] as VendingKind;
  const count = 1 + Math.floor(r(SALT_VENDING_COUNT) * VILLAGE_VENDING_GROUP_MAX);
  const door = across ? lot.entrance.lateral - yard.lateral0 : lot.entrance.x - yard.x0;
  const beyond = door < width / 2;
  for (let i = 0; i < count; i++) {
    const off = VILLAGE_VENDING_ENTRANCE_M + (i + 0.5) * VILLAGE_VENDING_WIDTH_M;
    const m = lotPoint(yard, lot.front, beyond ? door + off : door - off, VILLAGE_VENDING_EDGE_M + VILLAGE_VENDING_DEPTH_M / 2);
    if (m.x >= start && m.x < end) out.vendingMachines.push({ kind, x: m.x - start, lateral: m.lateral, rotation: FRONT_ROTATION[lot.front] });
  }
}

/** Whether a box of a lot (world m) keeps VILLAGE_VENDING_EDGE_M from the house, machines and trees on it. */
function lotClear(seed: number, p: LandParcel, lot: HamletLot, x0: number, x1: number, lateral0: number, lateral1: number): boolean {
  const own = lotContent(seed, p, lot);
  const gap = VILLAGE_VENDING_EDGE_M;
  const clear = (o: { x: number; lateral: number }, halfX: number, halfLateral: number): boolean =>
    Math.abs(p.x0 + o.x - (x0 + x1) / 2) >= halfX + (x1 - x0) / 2 + gap ||
    Math.abs(o.lateral - (lateral0 + lateral1) / 2) >= halfLateral + (lateral1 - lateral0) / 2 + gap;
  return (
    own.houses.every((h) => clear(h, h.halfX, h.halfLateral)) &&
    own.vendingMachines.every((m) => clear(m, vendingExtent(m.rotation).halfX, vendingExtent(m.rotation).halfLateral)) &&
    own.trees.every((t) => clear(t, t.crown, t.crown))
  );
}

/** Where crossing-road vending machines stand across the line: just beyond the near band's grass (m). */
const CROSSING_VENDING_LATERAL = NEAR_GROUND_OUTER + 1 + VILLAGE_VENDING_DEPTH_M / 2;

/** Vending machines beside each crossing road whose corner lies on a hamlet's lot. */
function crossingVending(
  seed: number,
  land: LandUse,
  start: number,
  end: number,
  out: VillageContent,
): void {
  const margin = VILLAGE_FEATURE_CLEARANCE_M + TUNNEL_HILL_REACH;
  const features = featuresIn(seed, start - margin, end + margin);
  for (const f of features) {
    if (f.kind !== 'crossing') continue;
    const r = (k: number): number => hash01(seed, f.id, SALT_CROSSING_VENDING + k);
    const count = Math.floor(r(0) * (VILLAGE_VENDING_AT_CROSSING_MAX + 1));
    if (count === 0) continue;
    const after = r(1) < 0.5;
    const kind = VILLAGE_VENDING_KINDS[r(2) < 0.5 ? 0 : 1] as VendingKind;
    const lateral = CROSSING_VENDING_LATERAL;
    const l0 = lateral - VILLAGE_VENDING_DEPTH_M / 2;
    const l1 = lateral + VILLAGE_VENDING_DEPTH_M / 2;
    // Just beyond the crossing's apron, by the road's edge, in a row along the line.
    const gap = 1;
    const x0 = after ? f.end + gap : f.start - gap - count * VILLAGE_VENDING_WIDTH_M;
    const x1 = x0 + count * VILLAGE_VENDING_WIDTH_M;
    if (!clearOfFeatures(features, x0, x1, l0, l1, gap)) continue;
    // The whole row of machines stands on one hamlet parcel, clear of what stands on its lot.
    const corner = land.parcels.find((p) => p.kind === 'hamlet' && p.x0 <= x0 && p.x1 >= x1 && p.lateral0 <= l0 && p.lateral1 >= l1);
    if (!corner || corner.shrine || (corner.lot && !lotClear(seed, corner, corner.lot, x0, x1, l0, l1))) continue;
    if (!biomePresent(seed, 'village', x0) || !biomePresent(seed, 'village', x1)) continue;
    if (l1 > landReachOver(seed, x0, x1)) continue;
    if (overlapsAny([...land.roads, ...land.ditches], x0, x1, l0, l1)) continue;
    for (let i = 0; i < count; i++) {
      const x = x0 + (i + 0.5) * VILLAGE_VENDING_WIDTH_M;
      if (x >= start && x < end) out.vendingMachines.push({ kind, x: x - start, lateral, rotation: 0 });
    }
  }
}

/** The houses' footprints: the box round each, eaves included, from the ground to its ridge. */
export const houseFootprints: FootprintSource = (chunk, out) => {
  for (const h of chunk.middle.houses) {
    out.push({
      source: 'middle.houses',
      kind: `house-${h.type}`,
      x0: h.x - h.halfX,
      x1: h.x + h.halfX,
      lateral0: h.lateral - h.halfLateral,
      lateral1: h.lateral + h.halfLateral,
      bottom: 0,
      top: h.height,
    });
  }
};

/** The vending machines' footprints: the box round each, as it is turned. */
export const vendingFootprints: FootprintSource = (chunk, out) => {
  for (const m of chunk.middle.vendingMachines) {
    const { halfX, halfLateral } = vendingExtent(m.rotation);
    out.push({
      source: 'middle.vendingMachines',
      kind: 'vending-machine',
      x0: m.x - halfX,
      x1: m.x + halfX,
      lateral0: m.lateral - halfLateral,
      lateral1: m.lateral + halfLateral,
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
