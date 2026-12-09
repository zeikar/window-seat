import {
  CEDAR_STAND_SHARE,
  CHUNK_LENGTH,
  FIELD_JITTER,
  FIELD_LENGTH,
  FOREST_MIX,
  FOREST_TREE_PITCH_M,
  FOREST_TREE_SHARE_BY_ROW,
  GARDEN_TREES_MAX,
  GROUND_ROW_EDGES,
  TREE_JITTER,
  TREE_SHAPES,
  VILLAGE_FEATURE_CLEARANCE_M,
} from '../config';
import { hash01 } from '../sim/random';
import type { FootprintSource } from './gauge';
import { fieldBoundary, fieldCover } from './generate';
import { featuresIn, type LineFeature } from './line';
import { maxLotsPerChunk, rowInner } from './villages';

/*
 * Forests: trees on the middle band's forest fields. Pure functions of (seed, world position),
 * no Three.js.
 *
 * Every field whose cover is `forest` (world/generate.ts, fieldCover, from the biome weights)
 * is a jittered grid of cells about FOREST_TREE_PITCH_M a side, a margin in from the field's
 * edges; a cell holds one tree (FOREST_TREE_SHARE_BY_ROW). A field is a cedar plantation
 * (CEDAR_STAND_SHARE, mostly cedar) or a broadleaf wood (mostly broadleaf). A tree's crown
 * stays inside its field, so it never reaches over a neighbouring village lot, and every tree
 * keeps VILLAGE_FEATURE_CLEARANCE_M of every line feature's extent clear (a crossing road
 * through a forest runs through a clearing). So trees follow the forest weight field by field.
 * Villages add a few garden trees of their own (world/villages.ts); a chunk's `middle.trees`
 * holds both.
 *
 * Each tree belongs to the chunk holding its trunk (`x` in [0, length)).
 */

export const TREE_KINDS = ['cedar', 'broadleaf'] as const;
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
 * Most trees a chunk can hold: forest cells are disjoint and at least FOREST_TREE_PITCH_M long,
 * so at most this many columns per row meet a chunk, plus every garden tree its lots can hold.
 */
export const MAX_TREES_PER_CHUNK = (() => {
  let across = 0;
  for (let row = 0; row < ROWS; row++) across += treeCellsAcross(row);
  return across * (Math.floor(CHUNK_LENGTH / FOREST_TREE_PITCH_M) + 2) + maxLotsPerChunk() * GARDEN_TREES_MAX;
})();

/** Furthest a field reaches along the line (m). */
const FIELD_REACH = FIELD_LENGTH * (1 + 2 * FIELD_JITTER);

function clearOfFeatures(features: readonly LineFeature[], x0: number, x1: number): boolean {
  for (const f of features) if (x1 > f.start - VILLAGE_FEATURE_CLEARANCE_M && x0 < f.end + VILLAGE_FEATURE_CLEARANCE_M) return false;
  return true;
}

/** The forest trees whose trunks lie in [start, end) (world m), chunk-local to `start`. */
export function generateForest(seed: number, start: number, end: number): Tree[] {
  const trees: Tree[] = [];
  const features = featuresIn(seed, start - FIELD_REACH - VILLAGE_FEATURE_CLEARANCE_M, end + FIELD_REACH + VILLAGE_FEATURE_CLEARANCE_M);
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
          if (r(SALT_TREE) >= share) continue;
          const other = r(SALT_TREE_KIND) < FOREST_MIX;
          const kind: TreeKind = cedarStand !== other ? 'cedar' : 'broadleaf';
          const shape = TREE_SHAPES[kind];
          const height = shape.minHeight + r(SALT_TREE_HEIGHT) * (shape.maxHeight - shape.minHeight);
          const crown = height * shape.crown;
          const x = cx0 + cellLength * (0.5 + (r(SALT_TREE_X) * 2 - 1) * TREE_JITTER);
          const lateral = lateral0 + TREE_MARGIN_M + cellDepth * (c + 0.5 + (r(SALT_TREE_LATERAL) * 2 - 1) * TREE_JITTER);
          if (x < start || x >= end) continue;
          // The crown stays inside the field, and clear of every feature.
          if (x - crown < b0 + TREE_MARGIN_M || x + crown > b1 - TREE_MARGIN_M) continue;
          if (lateral - crown < lateral0 || lateral + crown > lateral1) continue;
          if (!clearOfFeatures(features, x - crown, x + crown)) continue;
          trees.push({ kind, x: x - start, lateral, height, crown, rotation: r(SALT_TREE_TURN) * Math.PI * 2 });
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
