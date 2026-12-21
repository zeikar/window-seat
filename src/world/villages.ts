import {
  FIELD_INNER_JITTER,
  FIELD_JITTER,
  FIELD_LENGTH,
  GARDEN_TREE_SHARE,
  GARDEN_TREES_MAX,
  GROUND_ROW_EDGES,
  HOUSE_LOT_M,
  HOUSE_ROTATION_JITTER_DEG,
  HOUSE_SCALE_MAX,
  HOUSE_SCALE_MIN,
  HOUSE_SHAPES,
  HOUSE_SHARE_BY_ROW,
  HOUSE_TYPE_ODDS,
  LOT_MARGIN_M,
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
import { fieldBoundary, fieldCover } from './fields';
import { landUseIn, overlapsAny, type LandBox } from './landuse';
import { featuresIn, type LineFeature } from './line';
import { TUNNEL_HILL_REACH, tunnelHillReach } from './tunnel';

/*
 * Villages: houses, vending machines and garden trees on the middle band's village fields.
 * Pure functions of (seed, world position), no Three.js, so a chunk holds exactly what lies in
 * it whatever else was generated, and neighbouring chunks agree at their edge.
 *
 * Every field whose cover is `village` (world/generate.ts, fieldCover: drawn from the biome
 * weights at the field's middle) is cut into lots of at least HOUSE_LOT_M a side, LOT_MARGIN_M
 * in from the field's edges. A lot holds one house (HOUSE_SHARE_BY_ROW), sometimes with a few
 * vending machines in front of it facing the line, or else maybe a few garden trees. Each
 * house's type, size, quarter-turn orientation (jittered) and place in its lot come from
 * hash(seed, field, lot). No lot reaches past the coast's sea wall (world/coast.ts, landReach). Everything stays inside its own lot, so nothing overlaps, and a lot
 * within VILLAGE_FEATURE_CLEARANCE_M of a line feature's extent is left empty: of a crossing's
 * road and aprons, a tunnel or a bridge at any lateral distance, of a station's platform out to
 * STATION_YARD_LATERAL_M (its building and forecourt), beyond which the village goes on behind
 * the station. A lot a road, farm track or ditch of the land use runs through (world/landuse.ts)
 * is left empty too. Beside each crossing whose corner is on a village field, a few vending
 * machines stand by the road, facing the line, where no farm track or ditch runs.
 *
 * So the village content follows the biome weight field by field: none where the village
 * weight is 0 (a field reaching past the weight's end leaves its lots there empty), as dense as
 * the lots allow in a village's core, and mixed with paddies and other covers through a
 * transition.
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

// Hash streams, each with room for (row, lot) below it.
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

/** Lots per field across a ground row (fixed per row) and lot ids per row. */
const LOT_STRIDE = 8;
const ROW_STRIDE = 64;
/** Ground rows of the middle band. */
const ROWS = GROUND_ROW_EDGES.length - 1;

/** The lateral edges of ground row `row`'s inner area, the same for every field of the row (m). */
export function rowInner(row: number): { lateral0: number; lateral1: number } {
  const edge = GROUND_ROW_EDGES[row] ?? 0;
  // The nearest row's fields start up to FIELD_INNER_JITTER further out; keep clear of all.
  const lateral0 = edge + (row === 0 ? FIELD_INNER_JITTER : 0);
  return { lateral0, lateral1: GROUND_ROW_EDGES[row + 1] ?? edge };
}

/** How many lots fit across ground row `row`. */
export function lotsAcross(row: number): number {
  const { lateral0, lateral1 } = rowInner(row);
  return Math.max(0, Math.floor((lateral1 - lateral0 - 2 * LOT_MARGIN_M) / HOUSE_LOT_M));
}


/**
 * Pool sizes: the most houses of one type, and vending machines of one scheme, a slot draws per
 * chunk. The hard bounds (every lot a house of one type: 84; three machines in front of each)
 * are far above what the shares and odds produce (at most 27 houses of a type and 22 machines
 * of a scheme over 250 seeds × 600 chunks, since the lots a road, farm track or ditch runs
 * through stay empty), so the pools are sized from those with headroom;
 * world/villages.test.ts checks a sample of chunks stays within 80% of them. A chunk beyond a
 * pool would drop its extra instances, not fail.
 */
export const MAX_HOUSES_PER_TYPE = 36;
export const MAX_VILLAGE_VENDING_PER_KIND = 32;

/** Furthest any village content reaches past its lot's field, along the line (m). */
const FIELD_REACH = FIELD_LENGTH * (1 + 2 * FIELD_JITTER);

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

/** The ground row holding a lateral distance, or -1 outside the middle band's rows. */
function rowAt(lateral: number): number {
  for (let row = 0; row < ROWS; row++) {
    if (lateral >= (GROUND_ROW_EDGES[row] ?? 0) && lateral < (GROUND_ROW_EDGES[row + 1] ?? 0)) return row;
  }
  return -1;
}

/** The field of ground row `row` holding world distance `x`. */
function fieldAt(seed: number, row: number, x: number): number {
  let j = Math.floor(x / FIELD_LENGTH);
  while (fieldBoundary(seed, row, j) > x) j--;
  while (fieldBoundary(seed, row, j + 1) <= x) j++;
  return j;
}

/**
 * What the village fields hold whose centres lie in [start, end) (world m), with positions
 * chunk-local to `start`.
 */
export function generateVillage(seed: number, start: number, end: number): VillageContent {
  const out: VillageContent = { houses: [], vendingMachines: [], trees: [] };
  const margin = FIELD_REACH + VILLAGE_FEATURE_CLEARANCE_M + TUNNEL_HILL_REACH;
  const features = featuresIn(seed, start - margin, end + margin);
  const roads = landRoadsAndDitches(seed, start - margin, end + margin);
  for (let row = 0; row < ROWS; row++) {
    const across = lotsAcross(row);
    if (across === 0) continue;
    const { lateral0, lateral1 } = rowInner(row);
    const lotDepth = (lateral1 - lateral0 - 2 * LOT_MARGIN_M) / across;
    for (let j = Math.floor(start / FIELD_LENGTH) - 2; fieldBoundary(seed, row, j) < end; j++) {
      const b0 = fieldBoundary(seed, row, j);
      const b1 = fieldBoundary(seed, row, j + 1);
      if (b1 <= start) continue;
      if (fieldCover(seed, row, j) !== 'village') continue;
      const along = Math.floor((b1 - b0 - 2 * LOT_MARGIN_M) / HOUSE_LOT_M);
      if (along < 1) continue;
      const lotLength = (b1 - b0 - 2 * LOT_MARGIN_M) / along;
      for (let a = 0; a < along; a++) {
        const x0 = b0 + LOT_MARGIN_M + a * lotLength;
        const x1 = x0 + lotLength;
        // A lot is wholly in or out of a chunk's reach; skip those that cannot hold its content.
        if (x1 <= start || x0 >= end) continue;
        // Where the field reaches past the village weight's end, its lots there stay empty.
        if (!biomePresent(seed, 'village', x0) || !biomePresent(seed, 'village', x1)) continue;
        // Where the coast's beach and sea come into the band, lots stop inland of its sea wall.
        const reach = landReachOver(seed, x0, x1);
        for (let c = 0; c < across; c++) {
          const l0 = lateral0 + LOT_MARGIN_M + c * lotDepth;
          if (l0 + lotDepth > reach) continue;
          if (!clearOfFeatures(features, x0, x1, l0, l0 + lotDepth)) continue;
          if (overlapsAny(roads, x0, x1, l0, l0 + lotDepth)) continue;
          fillLot(seed, j, row * ROW_STRIDE + a * LOT_STRIDE + c, row, x0, x1, l0, l0 + lotDepth, start, end, out);
        }
      }
    }
  }
  crossingVending(seed, features, roads, start, end, out);
  return out;
}

/** The land use's roads, farm tracks and ditches overlapping [from, to) (world m): nothing stands on them. */
export function landRoadsAndDitches(seed: number, from: number, to: number): LandBox[] {
  const land = landUseIn(seed, from, to);
  return [...land.roads, ...land.ditches];
}

/** One lot's content, kept if its centre is in [start, end). `id` is the lot within field `j`. */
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

/** Vending machines beside each crossing road whose corner lies on a village field. */
function crossingVending(
  seed: number,
  features: readonly LineFeature[],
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
    const lateral = rowInner(0).lateral0 + 1 + VILLAGE_VENDING_DEPTH_M / 2;
    // Just beyond the crossing's apron, by the road's edge, in a row along the line.
    const gap = 1;
    const x0 = after ? f.end + gap : f.start - gap - count * VILLAGE_VENDING_WIDTH_M;
    const x1 = x0 + count * VILLAGE_VENDING_WIDTH_M;
    if (!clearOfFeatures(features, x0, x1, lateral - VILLAGE_VENDING_DEPTH_M / 2, lateral + VILLAGE_VENDING_DEPTH_M / 2, gap)) continue;
    const row = rowAt(lateral);
    // The whole row of machines stands on one village field.
    const field = fieldAt(seed, row, x0);
    if (fieldBoundary(seed, row, field + 1) < x1 || fieldCover(seed, row, field) !== 'village') continue;
    if (!biomePresent(seed, 'village', x0) || !biomePresent(seed, 'village', x1)) continue;
    if (lateral + VILLAGE_VENDING_DEPTH_M / 2 > landReachOver(seed, x0, x1)) continue;
    if (overlapsAny(roads, x0, x1, lateral - VILLAGE_VENDING_DEPTH_M / 2, lateral + VILLAGE_VENDING_DEPTH_M / 2)) continue;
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
