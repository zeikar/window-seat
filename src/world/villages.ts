import {
  GARDEN_TREE_SHARE,
  GARDEN_TREES_MAX,
  HOUSE_LOT_M,
  HOUSE_ROTATION_JITTER_DEG,
  HOUSE_SCALE_MAX,
  HOUSE_SCALE_MIN,
  HOUSE_SHAPES,
  HOUSE_SHARE_BY_ROW,
  HOUSE_TYPE_ODDS,
  LOT_MARGIN_M,
  NEAR_GROUND_OUTER,
  TREE_SHAPES,
  VILLAGE_VENDING_AT_CROSSING_MAX,
  VILLAGE_VENDING_DEPTH_M,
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
import { landUseIn, overlapsAny, parcelRow, type LandBox, type LandParcel } from './landuse';
import { featuresIn, type LineFeature } from './line';
import { TUNNEL_HILL_REACH, tunnelHillReach } from './tunnel';

/*
 * Villages: houses, vending machines and garden trees on the land use's hamlet parcels
 * (world/landuse.ts). Pure functions of (seed, world position), no Three.js, so a chunk holds
 * exactly what lies in it whatever else was generated, and neighbouring chunks agree at their
 * edge.
 *
 * Every hamlet parcel is cut into lots of at least HOUSE_LOT_M a side, LOT_MARGIN_M in from the
 * parcel's edges (until the hamlet gets lanes and lots of its own). A lot holds one house
 * (HOUSE_SHARE_BY_ROW, by the parcel's row), sometimes with a few vending machines in front of it
 * facing the line, or else maybe a few garden trees. Each house's type, size, quarter-turn
 * orientation (jittered) and place in its lot come from hash(seed, parcel, lot). No lot reaches
 * past the coast's sea wall (world/coast.ts, landReach). Everything stays inside its own lot, so
 * nothing overlaps, and a lot within VILLAGE_FEATURE_CLEARANCE_M of a line feature's extent is
 * left empty: of a crossing's road and aprons, a tunnel or a bridge at any lateral distance, of a
 * station's platform out to STATION_YARD_LATERAL_M (its building and forecourt), beyond which the
 * village goes on behind the station. The parcels lie between the land use's roads, farm tracks
 * and ditches, so no lot reaches over one. Beside each crossing whose corner is on a hamlet
 * parcel, a few vending machines stand by the road, facing the line, where no farm track or
 * ditch runs.
 *
 * A hamlet parcel's kind is drawn from the biome weights at its block (world/landuse.ts), so the
 * village content follows them block row by block row: none where the village weight is 0 (a
 * parcel reaching past the weight's end leaves its lots there empty), as dense as the lots allow
 * in a village's core, and mixed with paddies and other covers through a transition.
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
   * at 0 the house's front, a long wall (its own +z), faces the line.
   */
  rotation: number;
  /** Size relative to HOUSE_SHAPES[type]. */
  scale: number;
  /** Half the extent of the box round it, eaves and yard included, along the line and across it (m). */
  halfX: number;
  halfLateral: number;
  /** Height of its ridge above the ground (m). */
  height: number;
}

export interface VendingMachine {
  kind: VendingKind;
  x: number;
  lateral: number;
  /** As House.rotation: at 0 its front faces the line. */
  rotation: number;
}

/** What one chunk's village fields hold. */
export interface VillageContent {
  houses: House[];
  vendingMachines: VendingMachine[];
  trees: Tree[];
}

// Hash streams, each with room for a parcel's lots below it.
const SALT_LOT = 0x9a01;
const SALT_TYPE = 0x9b01;
const SALT_TURN = 0x9c01;
const SALT_JITTER = 0x9d01;
const SALT_SCALE = 0x9e01;
const SALT_AT_X = 0x9f01;
const SALT_AT_LATERAL = 0xa001;
const SALT_VENDING = 0xa101;
const SALT_VENDING_COUNT = 0xa201;
const SALT_VENDING_KIND = 0xa301;
const SALT_GARDEN = 0xa401;
const SALT_CROSSING_VENDING = 0xa501;
/** Garden trees: four values per tree, GARDEN_TREES_MAX trees per lot. */
const SALT_GARDEN_TREE = 0xc001;

/**
 * Lot ids within a parcel: `along · LOT_STRIDE + across`. A hamlet parcel is a block's row, at
 * most 60 m deep (3 lots) and about 210 m long (13 lots), so its ids stay below 0x40, within
 * each stream's room (SALT_GARDEN's second stream starts 0x40 above it); a longer one's lots
 * past that are left empty.
 */
const LOT_STRIDE = 4;
const MAX_LOTS_ALONG = 0x40 / LOT_STRIDE;

/**
 * Pool sizes: the most houses of one type, and vending machines of one scheme, a slot draws per
 * chunk. The hard bounds (every lot of every hamlet parcel a house of one type: about 75; three
 * machines in front of each) are far above what the shares and odds produce (at most 29 houses
 * of a type, gabled, and 21 machines of a scheme over 300 seeds × 300 chunks), so the pools are
 * sized from those with headroom;
 * world/villages.test.ts checks a sample of chunks stays within 80% of them. A chunk beyond a
 * pool would drop its extra instances, not fail.
 */
export const MAX_HOUSES_PER_TYPE = 40;
export const MAX_VILLAGE_VENDING_PER_KIND = 32;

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
 * What the hamlet parcels hold whose centres lie in [start, end) (world m), with positions
 * chunk-local to `start`.
 */
export function generateVillage(seed: number, start: number, end: number): VillageContent {
  const out: VillageContent = { houses: [], vendingMachines: [], trees: [] };
  const margin = VILLAGE_FEATURE_CLEARANCE_M + TUNNEL_HILL_REACH;
  const features = featuresIn(seed, start - margin, end + margin);
  // Every parcel overlapping the chunk: a lot's content stays inside its lot.
  const land = landUseIn(seed, start, end);
  const roads: LandBox[] = [...land.roads, ...land.ditches];
  for (const p of land.parcels) {
    if (p.kind !== 'hamlet') continue;
    const row = parcelRow(p);
    const across = Math.min(LOT_STRIDE, Math.floor((p.lateral1 - p.lateral0 - 2 * LOT_MARGIN_M) / HOUSE_LOT_M));
    const along = Math.floor((p.x1 - p.x0 - 2 * LOT_MARGIN_M) / HOUSE_LOT_M);
    if (across < 1 || along < 1) continue;
    const lotDepth = (p.lateral1 - p.lateral0 - 2 * LOT_MARGIN_M) / across;
    const lotLength = (p.x1 - p.x0 - 2 * LOT_MARGIN_M) / along;
    for (let a = 0; a < Math.min(along, MAX_LOTS_ALONG); a++) {
      const x0 = p.x0 + LOT_MARGIN_M + a * lotLength;
      const x1 = x0 + lotLength;
      // A lot is wholly in or out of a chunk's reach; skip those that cannot hold its content.
      if (x1 <= start || x0 >= end) continue;
      // Where the parcel reaches past the village weight's end, its lots there stay empty.
      if (!biomePresent(seed, 'village', x0) || !biomePresent(seed, 'village', x1)) continue;
      // Where the coast's beach and sea come into the band, lots stop inland of its sea wall.
      const reach = landReachOver(seed, x0, x1);
      for (let c = 0; c < across; c++) {
        const l0 = p.lateral0 + LOT_MARGIN_M + c * lotDepth;
        if (l0 + lotDepth > reach) continue;
        if (!clearOfFeatures(features, x0, x1, l0, l0 + lotDepth)) continue;
        if (overlapsAny(roads, x0, x1, l0, l0 + lotDepth)) continue;
        fillLot(seed, p.id, a * LOT_STRIDE + c, row, x0, x1, l0, l0 + lotDepth, start, end, out);
      }
    }
  }
  crossingVending(seed, features, land.parcels, roads, start, end, out);
  return out;
}

/** One lot's content, kept if its centre is in [start, end). `id` is the lot within parcel `j`. */
function fillLot(
  seed: number,
  j: number,
  id: number,
  row: number,
  x0: number,
  x1: number,
  l0: number,
  l1: number,
  start: number,
  end: number,
  out: VillageContent,
): void {
  const r = (salt: number): number => hash01(seed, j, salt + id);
  if (r(SALT_LOT) < (HOUSE_SHARE_BY_ROW[row] ?? 0)) {
    const type = pickType(r(SALT_TYPE));
    const shape = HOUSE_SHAPES[type];
    const jitter = ((r(SALT_JITTER) * 2 - 1) * HOUSE_ROTATION_JITTER_DEG * Math.PI) / 180;
    const rotation = (r(SALT_TURN) < 0.5 ? 0 : Math.PI / 2) + jitter;
    const scale = HOUSE_SCALE_MIN + r(SALT_SCALE) * (HOUSE_SCALE_MAX - HOUSE_SCALE_MIN);
    // The box round the house: its eaves or its yard, whichever reaches further.
    const reach = Math.max(shape.overhang, shape.yard);
    const hx = (shape.width / 2 + reach) * scale;
    const hz = (shape.depth / 2 + reach) * scale;
    const cos = Math.abs(Math.cos(rotation));
    const sin = Math.abs(Math.sin(rotation));
    const halfX = cos * hx + sin * hz;
    const halfLateral = sin * hx + cos * hz;
    const vending = r(SALT_VENDING) < VILLAGE_VENDING_SHARE;
    const front = vending ? VILLAGE_VENDING_FRONT_M : 0;
    const xLo = x0 + halfX;
    const xHi = x1 - halfX;
    const lLo = l0 + front + halfLateral;
    const lHi = l1 - halfLateral;
    if (xHi < xLo || lHi < lLo) return;
    const x = xLo + r(SALT_AT_X) * (xHi - xLo);
    const lateral = lLo + r(SALT_AT_LATERAL) * (lHi - lLo);
    if (x >= start && x < end) {
      const height = (shape.wallHeight + (shape.depth / 2 + shape.overhang) * shape.pitch) * scale;
      out.houses.push({ type, x: x - start, lateral, rotation, scale, halfX, halfLateral, height });
    }
    if (!vending) return;
    // A row of machines in front of the house, facing the line, inside the lot.
    const count = 1 + Math.floor(r(SALT_VENDING_COUNT) * VILLAGE_VENDING_GROUP_MAX);
    const kind = VILLAGE_VENDING_KINDS[r(SALT_VENDING_KIND) < 0.5 ? 0 : 1] as VendingKind;
    const width = count * VILLAGE_VENDING_WIDTH_M;
    const first = Math.min(Math.max(x - width / 2, x0 + 0.2), x1 - 0.2 - width) + VILLAGE_VENDING_WIDTH_M / 2;
    const at = l0 + 0.3 + VILLAGE_VENDING_DEPTH_M / 2;
    for (let i = 0; i < count; i++) {
      const mx = first + i * VILLAGE_VENDING_WIDTH_M;
      if (mx >= start && mx < end) out.vendingMachines.push({ kind, x: mx - start, lateral: at, rotation: 0 });
    }
    return;
  }
  // An empty lot: maybe a few garden trees, their crowns inside the lot.
  if (r(SALT_GARDEN) >= GARDEN_TREE_SHARE) return;
  const count = 1 + Math.floor(r(SALT_GARDEN + 0x40) * GARDEN_TREES_MAX);
  const shape = TREE_SHAPES.broadleaf;
  for (let i = 0; i < count; i++) {
    const s = (k: number): number => hash01(seed, j, SALT_GARDEN_TREE + (id * GARDEN_TREES_MAX + i) * 4 + k);
    // Garden trees are the smaller half of the broadleaf range.
    const height = shape.minHeight + s(0) * 0.5 * (shape.maxHeight - shape.minHeight);
    const crown = height * shape.crown;
    if (x1 - x0 < 2 * crown || l1 - l0 < 2 * crown) continue;
    const x = x0 + crown + s(1) * (x1 - x0 - 2 * crown);
    const lateral = l0 + crown + s(2) * (l1 - l0 - 2 * crown);
    if (x >= start && x < end) out.trees.push({ kind: 'broadleaf', x: x - start, lateral, height, crown, rotation: s(3) * Math.PI * 2 });
  }
}

/** Where crossing-road vending machines stand across the line: just beyond the near band's grass (m). */
const CROSSING_VENDING_LATERAL = NEAR_GROUND_OUTER + 1 + VILLAGE_VENDING_DEPTH_M / 2;

/** Vending machines beside each crossing road whose corner lies on a hamlet parcel. */
function crossingVending(
  seed: number,
  features: readonly LineFeature[],
  parcels: readonly LandParcel[],
  roads: readonly LandBox[],
  start: number,
  end: number,
  out: VillageContent,
): void {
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
    // The whole row of machines stands on one hamlet parcel.
    if (!parcels.some((p) => p.kind === 'hamlet' && p.x0 <= x0 && p.x1 >= x1 && p.lateral0 <= l0 && p.lateral1 >= l1)) continue;
    if (!biomePresent(seed, 'village', x0) || !biomePresent(seed, 'village', x1)) continue;
    if (l1 > landReachOver(seed, x0, x1)) continue;
    if (overlapsAny(roads, x0, x1, l0, l1)) continue;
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
