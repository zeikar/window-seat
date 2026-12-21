import {
  CEDAR_STAND_SHARE,
  FIELD_JITTER,
  FIELD_LENGTH,
  FOREST_BUSH_SHARE,
  FOREST_MIX,
  FOREST_TREE_PITCH_M,
  FOREST_TREE_SHARE_BY_ROW,
  GROUND_ROW_EDGES,
  TREE_JITTER,
  TREE_SHAPES,
  VILLAGE_FEATURE_CLEARANCE_M,
} from '../config';
import { hash01 } from '../sim/random';
import { landReachOver } from './coast';
import type { FootprintSource } from './gauge';
import { fieldBoundary, fieldCover } from './fields';
import { featuresIn } from './line';
import { TUNNEL_HILL_REACH } from './tunnel';
import { overlapsAny } from './landuse';
import { biomePresent, clearOfFeatures, landRoadsAndDitches, rowInner } from './villages';

/*
 * Forests: trees on the middle band's forest fields. Pure functions of (seed, world position),
 * no Three.js.
 *
 * Every field whose cover is `forest` (world/generate.ts, fieldCover, from the biome weights)
 * is a jittered grid of cells about FOREST_TREE_PITCH_M a side, a margin in from the field's
 * edges; a cell holds a tree (FOREST_TREE_SHARE_BY_ROW) and maybe a low bush in the undergrowth
 * (FOREST_BUSH_SHARE). A field is a cedar plantation
 * (CEDAR_STAND_SHARE, mostly cedar) or a broadleaf wood (mostly broadleaf). A tree's crown
 * stays inside its field, so it never reaches over a neighbouring village lot, and every tree
 * keeps clear of the line's features as village content does (world/villages.ts,
 * clearOfFeatures: a crossing road through a forest runs through a clearing), and no crown
 * reaches over a road, farm track or ditch of the land use (world/landuse.ts). So trees follow
 * the forest weight field by field, and stand only where it is above 0.
 * Villages add a few garden trees of their own (world/villages.ts); a chunk's `middle.trees`
 * holds both.
 *
 * Each tree belongs to the chunk holding its trunk (`x` in [0, length)).
 */

export const TREE_KINDS = ['cedar', 'broadleaf', 'bush'] as const;
export type TreeKind = (typeof TREE_KINDS)[number];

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
}

const SALT_STAND = 0xb001;
const SALT_TREE = 0xb101;
const SALT_TREE_KIND = 0xb201;
const SALT_TREE_HEIGHT = 0xb301;
const SALT_TREE_X = 0xb401;
const SALT_TREE_LATERAL = 0xb501;
const SALT_TREE_TURN = 0xb601;
const SALT_BUSH = 0xb701;
const SALT_BUSH_HEIGHT = 0xb801;
const SALT_BUSH_X = 0xb901;
const SALT_BUSH_LATERAL = 0xba01;
const SALT_BUSH_TURN = 0xbb01;
/** A bush stands within this share of its cell's size of the cell's centre, either way. */
const BUSH_JITTER = 0.45;

/** Trees keep this far in from their field's edges, besides their crown (m). */
const TREE_MARGIN_M = 0.5;
/** Cell ids per column of a field: more than any row has cells across (and columns × stride < 0x100). */
const COLUMN_STRIDE = 16;
const ROWS = GROUND_ROW_EDGES.length - 1;

/** How many cells of trees fit across ground row `row`. */
export function treeCellsAcross(row: number): number {
  const { lateral0, lateral1 } = rowInner(row);
  return Math.max(0, Math.floor((lateral1 - lateral0 - 2 * TREE_MARGIN_M) / FOREST_TREE_PITCH_M));
}

/**
 * Pool size: the most trees of one kind a slot draws per chunk. The hard bound (every cell of
 * every row a tree and a bush, plus every lot's garden trees: over 600 of a kind) is well above
 * what the shares produce (at most 335 of a kind, cedar, over 250 seeds × 600 chunks), so the
 * pool is sized from that with headroom; world/villages.test.ts checks a sample of chunks stays
 * within 80% of it. A chunk beyond it would drop its extra trees, not fail.
 */
export const MAX_TREES_PER_KIND = 480;

/** Furthest a field reaches along the line (m). */
const FIELD_REACH = FIELD_LENGTH * (1 + 2 * FIELD_JITTER);

/** The forest trees whose trunks lie in [start, end) (world m), chunk-local to `start`. */
export function generateForest(seed: number, start: number, end: number): Tree[] {
  const trees: Tree[] = [];
  const margin = FIELD_REACH + VILLAGE_FEATURE_CLEARANCE_M + TUNNEL_HILL_REACH;
  const features = featuresIn(seed, start - margin, end + margin);
  const roads = landRoadsAndDitches(seed, start - margin, end + margin);
  for (let row = 0; row < ROWS; row++) {
    const across = treeCellsAcross(row);
    if (across === 0) continue;
    const { lateral0, lateral1 } = rowInner(row);
    const cellDepth = (lateral1 - lateral0 - 2 * TREE_MARGIN_M) / across;
    const share = FOREST_TREE_SHARE_BY_ROW[row] ?? 0;
    for (let j = Math.floor(start / FIELD_LENGTH) - 2; fieldBoundary(seed, row, j) < end; j++) {
      const b0 = fieldBoundary(seed, row, j);
      const b1 = fieldBoundary(seed, row, j + 1);
      if (b1 <= start) continue;
      if (fieldCover(seed, row, j) !== 'forest') continue;
      const along = Math.floor((b1 - b0 - 2 * TREE_MARGIN_M) / FOREST_TREE_PITCH_M);
      if (along < 1) continue;
      const cellLength = (b1 - b0 - 2 * TREE_MARGIN_M) / along;
      const cedarStand = hash01(seed, j, SALT_STAND + row) < CEDAR_STAND_SHARE;
      for (let a = 0; a < along; a++) {
        const cx0 = b0 + TREE_MARGIN_M + a * cellLength;
        if (cx0 + cellLength <= start || cx0 >= end) continue;
        for (let c = 0; c < across; c++) {
          // One hash index per (field, row); a cell's id stays below each stream's 0x100.
          const id = a * COLUMN_STRIDE + c;
          const r = (salt: number): number => hash01(seed, j * ROWS + row, salt + id);
          const cx = cx0 + cellLength / 2;
          const cl = lateral0 + TREE_MARGIN_M + cellDepth * (c + 0.5);
          // Plant a tree of `kind` and `height` at the cell's centre plus a jitter (shares of the
          // cell), if its crown stays inside the field and clear of every feature.
          const plant = (kind: TreeKind, height: number, jx: number, jl: number, turn: number): void => {
            const crown = height * TREE_SHAPES[kind].crown;
            const x = cx + cellLength * jx;
            const lateral = cl + cellDepth * jl;
            if (x < start || x >= end) return;
            if (x - crown < b0 + TREE_MARGIN_M || x + crown > b1 - TREE_MARGIN_M) return;
            if (lateral - crown < lateral0 || lateral + crown > lateral1) return;
            if (!clearOfFeatures(features, x - crown, x + crown, lateral - crown, lateral + crown)) return;
            if (overlapsAny(roads, x - crown, x + crown, lateral - crown, lateral + crown)) return;
            if (!biomePresent(seed, 'forest', x)) return;
            // Never on the coast's beach or in its sea: inland of the sea wall.
            if (lateral + crown > landReachOver(seed, x - crown, x + crown)) return;
            trees.push({ kind, x: x - start, lateral, height, crown, rotation: turn * Math.PI * 2 });
          };
          if (r(SALT_TREE) < share) {
            const other = r(SALT_TREE_KIND) < FOREST_MIX;
            const kind: TreeKind = cedarStand !== other ? 'cedar' : 'broadleaf';
            const shape = TREE_SHAPES[kind];
            const height = shape.minHeight + r(SALT_TREE_HEIGHT) * (shape.maxHeight - shape.minHeight);
            const jitter = (salt: number): number => (r(salt) * 2 - 1) * TREE_JITTER;
            plant(kind, height, jitter(SALT_TREE_X), jitter(SALT_TREE_LATERAL), r(SALT_TREE_TURN));
          }
          // Undergrowth: a low bush, hiding the trunks' feet.
          if (r(SALT_BUSH) < FOREST_BUSH_SHARE) {
            const shape = TREE_SHAPES.bush;
            const height = shape.minHeight + r(SALT_BUSH_HEIGHT) * (shape.maxHeight - shape.minHeight);
            const jitter = (salt: number): number => (r(salt) * 2 - 1) * BUSH_JITTER;
            plant('bush', height, jitter(SALT_BUSH_X), jitter(SALT_BUSH_LATERAL), r(SALT_BUSH_TURN));
          }
        }
      }
    }
  }
  return trees;
}

/** The trees' footprints: the box round each crown, from the ground to the top. */
export const treeFootprints: FootprintSource = (chunk, out) => {
  for (const t of chunk.middle.trees) {
    out.push({
      source: 'middle.trees',
      kind: `tree-${t.kind}`,
      x0: t.x - t.crown,
      x1: t.x + t.crown,
      lateral0: t.lateral - t.crown,
      lateral1: t.lateral + t.crown,
      bottom: 0,
      top: t.height,
    });
  }
};
