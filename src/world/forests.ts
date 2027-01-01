import {
  CEDAR_STAND_SHARE,
  FOREST_MIX,
  FOREST_TREE_PITCH_M,
  FOREST_TREE_SHARE_BY_ROW,
  GROVE_BAMBOO_SHARE,
  GROVE_TREE_PITCH_M,
  GROVE_TREE_SHARE,
  type HEDGE_CARDS,
  MOUNTAIN_CEDAR_STAND_SHARE,
  ORCHARD_TREE_PITCH_M,
  ORCHARD_TREE_SHARE,
  TREE_JITTER,
  TREE_SHAPES,
  UNDERGROWTH,
  VILLAGE_FEATURE_CLEARANCE_M,
  WOOD_CARDS,
  WOOD_SEEN_M,
  type YARD_CROPS,
} from '../config';
import { hash01 } from '../sim/random';
import { biomeWeights, emptyWeights } from './biomes';
import { cuttingsIn, groundAt } from './cutting';
import type { VergePlant } from './verge';
import type { FootprintSource } from './gauge';
import { landUseIn, parcelRow, type LandParcel } from './landuse';
import { featuresIn, type LineFeature } from './line';
import { TUNNEL_HILL_REACH } from './tunnel';
import { clearOfFeatures } from './villages';
import { isDark, mixedStand, type MixedStand, plantWood, seenPastWalls, woodAt, type WoodKind } from './woods';

/*
 * Forests, orchards and groves: the trees on the land use's forest, orchard and grove parcels
 * (world/landuse.ts). Pure functions of (seed, world position), no Three.js.
 *
 * Each such parcel is a grid of cells, a margin in from its edges, and a cell holds at most one
 * tree, so a tree's crown stays inside its parcel: it never reaches over a neighbouring lot, a
 * road, a farm track or a ditch, all of which lie between the parcels.
 * - A forest parcel is a bright mixed wood, or one that closes like a wall: a sugi plantation or a
 *   bamboo grove (world/woods.ts, woodAt, by the place on the line). The closed ones are planted
 *   there. In a mixed wood the parcel's cells are about FOREST_TREE_PITCH_M a side; a cell holds a tree (by the
 *   parcel's row, FOREST_TREE_SHARE_BY_ROW), jittered in its cell, and maybe a low bush in the
 *   undergrowth (UNDERGROWTH). A parcel is a cedar plantation (CEDAR_STAND_SHARE, mostly
 *   cedar; on the mountains MOUNTAIN_CEDAR_STAND_SHARE) or a broadleaf wood (mostly broadleaf). By the line
 *   its trees are drawn together in clumps before a wall of its own (#351; world/woods.ts, mixedStand).
 * - An orchard's cells are ORCHARD_TREE_PITCH_M a side, each a small, round fruit tree (a
 *   bush's shape) at its centre, so they stand in straight rows along and across the line.
 * - A grove's cells are GROVE_TREE_PITCH_M a side, each a clump of bamboo, or in a broadleaf
 *   grove a broadleaf tree over the undergrowth's bushes, jittered in its cell.
 *
 * Parcels are laid out clear of the line's features as village content is (world/villages.ts,
 * clearOfFeatures: a crossing road through a forest runs through a clearing) and inland of the
 * coast's sea wall; trees keep clear of the features too. Forest, orchard and grove parcels come
 * from the forest and mountain biomes, and a tree stands only where one of them weighs above 0.
 * Villages add a few garden trees of their own (world/villages.ts); a chunk's `middle.trees`
 * holds both.
 *
 * Each tree belongs to the chunk holding its trunk (`x` in [0, length)).
 */

export const TREE_KINDS = ['cedar', 'broadleaf', 'bush', 'bamboo'] as const;
export type TreeKind = (typeof TREE_KINDS)[number];

/**
 * How a wood stands that the eye can't see through (#197): a sugi or some culms of bamboo at its edge, bare a long
 * way up; the wall behind them, a card some fifteen metres wide with everything farther in on it; and the ferns
 * at their feet.
 */
export type WoodCard = keyof typeof WOOD_CARDS;
/** Whether a card is a wall: wide along the line, and no deeper than its stray across it. */
export const isWall = (card: WoodCard | undefined): boolean => card === 'sugiWall' || card === 'caneWall' || card === 'mixedWall';

/** A hedge's leaves: clipped or let go, along the line or seen end-on. */
export type HedgeCard = Exclude<keyof typeof HEDGE_CARDS, 'overlap'>;
/** What grows in a kitchen garden, and morning glory up its canes in a pot. */
export type YardCrop = keyof typeof YARD_CROPS;

export interface Tree {
  kind: TreeKind;
  /** Chunk-local position of the trunk (m) and its lateral distance from the track (m). */
  x: number;
  lateral: number;
  /** Height of the top above the ground (m). */
  height: number;
  /** Radius of the crown at its widest (m). */
  crown: number;
  /** Turn about the vertical (rad), for variety. */
  rotation: number;
  /** An orchard's fruit tree: a `bush` on a short trunk, its crown pruned round. */
  fruit?: true;
  /** A windbreak's cedar (world/farmland.ts): in the open, its boughs reach down to the ground. */
  low?: true;
  /** Its foot above the ground datum (m), where it stands on a hill (world/hillWoods.ts). */
  ground?: number;
  /** A mound's on a hill: how steeply the ground under it rises along the line (m/m). It is drawn round below. */
  slope?: number;
  /** The woods' undergrowth: a `bush` lower than it is wide. */
  under?: true;
  /** What a wood is closed with, drawn on a card of its own: see {@link WoodCard}. */
  card?: WoodCard;
  /** Within a plantation, how far beyond it the wood's wall stands (m). */
  wallM?: number;
  /** No tree but a plant of the railway's verge (world/verge.ts), drawn on a card of its own among them. */
  verge?: VergePlant;
  /** The leaves of a hamlet's hedge, or what grows in its gardens (world/yards.ts), drawn on a card of its own. */
  hedge?: HedgeCard;
  crop?: YardCrop;
  /** Its greens' tone (0–1), where it is one plant with others (default: by its place's hash). */
  tone?: number;
  /** A bed of a low crop in ranks (world/yards.ts): how far its top lies behind its foot (m). */
  deep?: number;
  /** A coast's pine (world/coastFeatures.ts): a `cedar` by its greens alone, flat-crowned on a bent trunk. Which of the pictures of one it is, from 1. */
  pine?: number;
  /** Which way along the line it leans (default: by its place's hash). */
  lean?: 1 | -1;
  /** A field's tree by itself (world/props.ts): at a low sun its shadow lies whole over the open land. */
  lone?: true;
  /** Nothing of it is seen but the shadow it casts. */
  shadowOnly?: true;
  /** Its place in the order they are left out in, 0 to 1, where many stand close: a preset draws those below its share (config.ts, `trees`). */
  rank?: number;
}

/**
 * Hash streams of a parcel's cells, keyed by the parcel's id: each stream's salt has room for a
 * cell id (`along · CELL_STRIDE + across`) in its low 16 bits.
 */
const STREAM = (n: number): number => (0x7e00 + n) * 0x10000;
const SALT_STAND = STREAM(0);
const SALT_TREE = STREAM(1);
const SALT_TREE_KIND = STREAM(2);
const SALT_TREE_HEIGHT = STREAM(3);
const SALT_TREE_X = STREAM(4);
const SALT_TREE_LATERAL = STREAM(5);
const SALT_TREE_TURN = STREAM(6);
const SALT_BUSH = STREAM(7);
const SALT_BUSH_HEIGHT = STREAM(8);
const SALT_BUSH_X = STREAM(9);
const SALT_BUSH_LATERAL = STREAM(10);
const SALT_BUSH_TURN = STREAM(11);
const SALT_BUSH_CROWN = STREAM(12);
const SALT_BUSH_MORE = STREAM(13);
/** The second and the third of a drift draw from the same streams, this far on in the ids. */
const DRIFT_IDS = 0x4000;
/** Cell ids per column of a parcel: more than any parcel has cells across (60 m at the least pitch). */
const CELL_STRIDE = 32;
/** A bush in the open stands within this share of its cell's size of the cell's centre, either way. */
const BUSH_JITTER = 0.45;

/** Trees keep this far in from their parcel's edges, besides their crown (m). */
export const TREE_MARGIN_M = 0.5;

/**
 * The most trees of one kind a chunk may hold, which world/villages.test.ts keeps a sample of
 * chunks within 80% of. The hard bound (every cell of every parcel a tree and a bush, plus every
 * lot's garden trees: over 1 500 of a kind) is well above what the shares produce (at most 828 of
 * a kind, the bush, an orchard's fruit trees, over 300 seeds × 300 chunks; cedar 379, broadleaf
 * 426, bamboo 568). The renderer's pool, of the parts they are drawn in, is config.ts's
 * MAX_TREE_CARDS.
 */
export const MAX_TREES_PER_KIND = 1024;

const woods = emptyWeights();

/** Whether the forest or the mountain biome, whose parcels hold trees, weighs above 0 at world distance `x`. */
export function woodsPresent(seed: number, x: number): boolean {
  const w = biomeWeights(seed, x, woods);
  return w.forest + w.mountain > 0;
}

/** How a parcel's cells are planted. */
interface Planting extends Partial<MixedStand> {
  pitch: number;
  /** A cell's tree: its kind and height (from the cell's hash), or null for none. */
  tree(r: (salt: number) => number): { kind: TreeKind; height: number; fruit?: true; card?: 'oak' } | null;
  /** How far a tree stands from its cell's centre, as a share of the cell, either way. */
  jitter: number;
  /** Whether its trees are mostly cedars. */
  cedars?: boolean;
  /** How much undergrowth stands at its trees' feet, as a share of a forest's (UNDERGROWTH). */
  undergrowth: number;
}

const height = (kind: TreeKind, r: number): number => {
  const shape = TREE_SHAPES[kind];
  return shape.minHeight + r * (shape.maxHeight - shape.minHeight);
};

/** What wood stands on parcel `p` (world/woods.ts), whose places along the line are from `start` on, or null where none does: a forest's, or a grove of bamboo. */
export function woodOf(seed: number, p: LandParcel, start = 0): WoodKind | null {
  if (p.kind === 'forest') return woodAt(seed, start + (p.x0 + p.x1) / 2);
  return p.kind === 'grove' && !p.sacred && hash01(seed, p.id, SALT_STAND) < GROVE_BAMBOO_SHARE ? 'bamboo' : null;
}

/** How parcel `p`'s trees are planted, or null where it holds no trees. */
function planting(seed: number, p: LandParcel): Planting | null {
  const stand = hash01(seed, p.id, SALT_STAND);
  switch (p.kind) {
    case 'forest': {
      const share = FOREST_TREE_SHARE_BY_ROW[parcelRow(p)] ?? 0;
      const w = biomeWeights(seed, (p.x0 + p.x1) / 2, woods);
      const cedarStand = stand < (w.mountain > w.forest ? MOUNTAIN_CEDAR_STAND_SHARE : CEDAR_STAND_SHARE);
      return {
        pitch: FOREST_TREE_PITCH_M,
        jitter: TREE_JITTER,
        undergrowth: 1,
        cedars: cedarStand,
        tree(r) {
          if (r(SALT_TREE) >= share) return null;
          const other = r(SALT_TREE_KIND) < FOREST_MIX;
          const kind: TreeKind = cedarStand !== other ? 'cedar' : 'broadleaf';
          return { kind, height: height(kind, r(SALT_TREE_HEIGHT)) };
        },
      };
    }
    case 'orchard':
      return {
        pitch: ORCHARD_TREE_PITCH_M,
        jitter: 0,
        undergrowth: 0,
        tree(r) {
          if (r(SALT_TREE) >= ORCHARD_TREE_SHARE) return null;
          // The upper half of a bush's heights: a row of round crowns.
          return { kind: 'bush', height: height('bush', 0.5 + 0.5 * r(SALT_TREE_HEIGHT)), fruit: true };
        },
      };
    case 'grove': {
      // A shrine's has its own (world/fieldGrove.ts).
      if (p.sacred) return null;
      // A bamboo grove is planted as the woods are (world/woods.ts).
      if (stand < GROVE_BAMBOO_SHARE) return null;
      const kind = 'broadleaf';
      return {
        pitch: GROVE_TREE_PITCH_M,
        jitter: TREE_JITTER,
        undergrowth: UNDERGROWTH.grove,
        tree(r) {
          if (r(SALT_TREE) >= GROVE_TREE_SHARE) return null;
          return { kind, height: height(kind, r(SALT_TREE_HEIGHT)) };
        },
      };
    }
    default:
      return null;
  }
}

/** The trees of the forest, orchard and grove parcels whose trunks lie in [start, end) (world m), chunk-local to `start`. */
export function generateForest(seed: number, start: number, end: number): Tree[] {
  const trees: Tree[] = [];
  const margin = VILLAGE_FEATURE_CLEARANCE_M + TUNNEL_HILL_REACH;
  const { parcels } = landUseIn(seed, start - WOOD_SEEN_M, end + WOOD_SEEN_M);
  const own = parcels.filter((p) => p.x1 > start && p.x0 < end);
  // Those by its parcels' far ends too: a wood is laid out from end to end.
  const features = featuresIn(seed, Math.min(start, ...parcels.map((p) => p.x0)) - margin, Math.max(end, ...parcels.map((p) => p.x1)) + margin);
  for (const p of own) {
    const wood = woodOf(seed, p);
    if (wood) {
      plantWood(seed, p, wood, parcels, features, start, end, trees);
      // A mixed wood's trees are planted as a grove's are, by its cells.
      if (isDark(wood)) continue;
    }
    const plan = planting(seed, p);
    if (!plan) continue;
    // By the line in clumps before its wall; farther out only where one sees past the wall before it.
    const near = wood === 'mixed' && parcelRow(p) === 0;
    plantParcel(seed, p, near ? { ...plan, ...mixedStand(seed, p, plan.cedars ?? false, features) } : wood ? { ...plan, ...seenPastWalls(seed, p, parcels, features) } : plan, features, start, end, trees);
  }
  return trees;
}

/** Plant parcel `p`'s cells whose trees' trunks lie in [start, end). */
function plantParcel(
  seed: number,
  p: LandParcel,
  plan: Planting,
  features: readonly LineFeature[],
  start: number,
  end: number,
  trees: Tree[],
): void {
  const cuttings = p.kind === 'forest' && parcelRow(p) === 0 ? cuttingsIn(seed, Math.max(p.x0, start), Math.min(p.x1, end)) : [];
  const across = Math.min(CELL_STRIDE, Math.floor((p.lateral1 - p.lateral0 - 2 * TREE_MARGIN_M) / plan.pitch));
  const along = Math.floor((p.x1 - p.x0 - 2 * TREE_MARGIN_M) / plan.pitch);
  if (across < 1 || along < 1) return;
  const cellDepth = (p.lateral1 - p.lateral0 - 2 * TREE_MARGIN_M) / across;
  const cellLength = (p.x1 - p.x0 - 2 * TREE_MARGIN_M) / along;
  // Only the columns whose trunks can lie in [start, end).
  const stray = plan.stand ? 2 : 1;
  const first = Math.max(0, Math.floor((start - p.x0 - TREE_MARGIN_M) / cellLength) - stray);
  const last = Math.min(along - 1, Math.ceil((end - p.x0 - TREE_MARGIN_M) / cellLength) + stray - 1);
  for (let a = first; a <= last; a++) {
    const cx = p.x0 + TREE_MARGIN_M + (a + 0.5) * cellLength;
    const undergrowth = plan.undergrowth * (plan.mounds?.(cx) ?? 1);
    for (let c = 0; c < across; c++) {
      const id = a * CELL_STRIDE + c;
      const r = (salt: number): number => hash01(seed, p.id, salt + id);
      const cl = p.lateral0 + TREE_MARGIN_M + cellDepth * (c + 0.5);
      // Plant a tree of `kind` and `height` at the cell's centre plus a jitter (shares of the
      // cell), if its crown stays inside the parcel and clear of every feature.
      const plant = (kind: TreeKind, h: number, jx: number, jl: number, turn: number, as: Pick<Tree, 'fruit' | 'under' | 'card'> = {}, crown = h * TREE_SHAPES[kind].crown): void => {
        const x = cx + cellLength * jx;
        // A mound at a front tree's foot moves back inside the parcel's margin, against the trunk.
        const lateral = as.under ? Math.max(cl + cellDepth * jl, p.lateral0 + TREE_MARGIN_M + crown) : cl + cellDepth * jl;
        if (x < start || x >= end || (plan.seen && !plan.seen(x, lateral))) return;
        const deep = treeDepth({ crown, ...as });
        if (x - crown < p.x0 + TREE_MARGIN_M || x + crown > p.x1 - TREE_MARGIN_M) return;
        if (lateral - deep < p.lateral0 + TREE_MARGIN_M || lateral + deep > p.lateral1 - TREE_MARGIN_M) return;
        if (!clearOfFeatures(features, x - crown, x + crown, lateral - deep, lateral + deep)) return;
        if (!woodsPresent(seed, x)) return;
        const ground = groundAt(cuttings, x, lateral);
        trees.push({ kind, x: x - start, lateral, height: h, crown, rotation: turn * Math.PI * 2, ...(ground > 0 ? { ground: ground - 0.2 } : {}), ...as });
      };
      let tree = plan.tree(r);
      // How far the cell's tree, and the bushes at its foot, are drawn along the line from the cell's own place (shares of it).
      let drawn = 0;
      if (tree && plan.stand) {
        const x = cx + cellLength * (r(SALT_TREE_X) * 2 - 1) * plan.jitter;
        const at = plan.stand(x, cl + cellDepth * (r(SALT_TREE_LATERAL) * 2 - 1) * plan.jitter, tree.kind === 'cedar' ? 'cedar' : 'broadleaf', r(SALT_TREE_HEIGHT));
        if (!at) continue;
        drawn = (at.x - x) / cellLength;
        tree = at;
      }
      if (tree) {
        const jitter = (salt: number): number => (r(salt) * 2 - 1) * plan.jitter;
        const { card, fruit } = tree;
        plant(tree.kind, tree.height, jitter(SALT_TREE_X) + drawn, jitter(SALT_TREE_LATERAL), r(SALT_TREE_TURN), { ...(fruit ? { fruit } : {}), ...(card ? { card } : {}) }, card ? (tree.height * WOOD_CARDS[card].wide) / 2.12 : undefined);
      }
      // Undergrowth: mounds at a tree's foot, a little nearer than its trunk (a cedar's before its
      // lowest boughs, which hang to the ground), near the line two or three joined; a few in the
      // open.
      const near = cl < UNDERGROWTH.nearM;
      if (r(SALT_BUSH) < undergrowth * (tree ? UNDERGROWTH.atTree[near ? 0 : 1] : UNDERGROWTH.open)) {
        const at = (salt: number, jitter: number): number => (r(salt) * 2 - 1) * jitter;
        const boughs = tree?.kind === 'cedar' ? tree.height * TREE_SHAPES.cedar.crown * 0.6 : 0;
        let jx = tree ? at(SALT_TREE_X, plan.jitter) + drawn + ((r(SALT_BUSH_X) * 2 - 1) * (0.9 + boughs * 0.5)) / cellLength : at(SALT_BUSH_X, BUSH_JITTER);
        const jl = tree ? at(SALT_TREE_LATERAL, plan.jitter) - (0.3 + boughs + 0.8 * r(SALT_BUSH_LATERAL)) / cellDepth : at(SALT_BUSH_LATERAL, BUSH_JITTER);
        const more = near && r(SALT_BUSH_MORE) < undergrowth * UNDERGROWTH.second ? (r(SALT_BUSH_MORE + DRIFT_IDS) < UNDERGROWTH.third ? 2 : 1) : 0;
        const side = r(SALT_BUSH_TURN) < 0.5 ? -1 : 1;
        let reach = 0;
        for (let k = 0; k <= more; k++) {
          const on = (salt: number): number => r(salt + k * DRIFT_IDS);
          const [low, high] = UNDERGROWTH.heightM;
          const h = (low + (high - low) * on(SALT_BUSH_HEIGHT) ** 1.6) * (k > 0 ? 0.8 : 1);
          const crown = h * (UNDERGROWTH.crown[0] + (UNDERGROWTH.crown[1] - UNDERGROWTH.crown[0]) * on(SALT_BUSH_CROWN));
          // Each overlaps the last, by about a third.
          if (k > 0) jx += (side * (reach + crown) * 0.68) / cellLength;
          reach = crown;
          plant('bush', h, jx, jl + (k * 0.35) / cellDepth, on(SALT_BUSH_TURN), { under: true }, crown);
        }
      }
    }
  }
}

/** How far a wood's card is held to reach across the line, either way: it is flat (m). */
export const CARD_HALF_M = 0.3;
/** How far a tree reaches across the line, either way (m). */
export const treeDepth = (t: Pick<Tree, 'card' | 'crown'>): number => (t.card ? CARD_HALF_M : t.crown);

/** The trees' footprints: the box round each crown, from the ground to the top. */
export const treeFootprints: FootprintSource = (chunk, out) => {
  const { trees, stationTrees } = chunk.middle;
  for (const [i, t] of [...trees, ...stationTrees].entries()) {
    out.push({
      source: i < trees.length ? 'middle.trees' : 'middle.stationTrees',
      kind: `tree-${t.kind}`,
      x0: t.x - t.crown,
      x1: t.x + t.crown,
      lateral0: t.lateral - treeDepth(t),
      lateral1: t.lateral + treeDepth(t),
      bottom: t.ground ?? 0,
      top: (t.ground ?? 0) + t.height,
    });
  }
};
