import { cuttingsIn, groundAt } from './cutting';
import { FOREST_TREE_PITCH_M, GROVE_MANTLE, MIXED_WOOD, TREE_SHAPES, UNDERGROWTH, WOOD_CARDS, WOOD_EDGES, WOOD_ENDS, WOOD_MANTLE, WOOD_ODDS, WOOD_RANKS, WOOD_SEEN_M, WOOD_WALLS, WOODS } from '../config';
import { hash01 } from '../sim/random';
import { biomeWeights } from './biomes';
import { CARD_HALF_M, isWall, type Tree, TREE_MARGIN_M, type WoodCard, woodsPresent } from './forests';
import { parcelRow, type LandParcel } from './landuse';
import type { LineFeature } from './line';
import { clearOfFeatures, clearRun } from './villages';

/*
 * The woods (#197): how a forest's parcels, and a grove of bamboo, are planted. Pure; no Three.js.
 *
 * A wood is a few ranks of trees along its near edge, ferns and undergrowth at their feet, and behind
 * them a wall: cards with trunk behind trunk and the crowns' ragged edge on top
 * (render/vegetation/standPictures.ts). The wall stands in place of every tree beyond it. Only at a
 * parcel's ends are there more, all the way out, for a track or a clearing beside it shows them: a near
 * plantation thins out there in young cedars and undergrowth, which hide where its wall ends (#289), and a near
 * grove in younger, lower culms, their plumes nearer the ground (#297); and
 * where the row before it is wooded too, a wood is planted only as far in from its ends as the gaps
 * before it show. Beside a level crossing those ends stand back from the road, as every tree does.
 *
 * Which wood it is goes by the place on the line, in stretches of a few hundred metres, so a plantation
 * runs on across the farm tracks. Every other stretch at least is the bright mixed wood. By the line it closes too, but
 * in the light (#351): brush in layers over its floor, young trees and ferns in it, its own trees (world/forests.ts) in clumps whose crowns meet
 * (mixedStand), and behind them a wall of its own in paler greens (render/vegetation/mixedPictures.ts). Farther out it gets its trees alone.
 */

export type WoodKind = keyof typeof WOOD_RANKS;

/** A rank of a wood (config.ts, WOOD_RANKS and WOOD_EDGES). */
interface WoodRank {
  readonly plant: WoodCard | 'under' | 'broadleaf' | 'cedar';
  readonly pitchM: number;
  readonly stray: number;
  readonly share: number;
  readonly from: number;
  readonly to: number;
  readonly heightM?: readonly [number, number];
  /** The share of it that is there for a preset to leave out (Tree.rank). */
  readonly spare?: number;
}

const SALT_CELL = 0x8701;
const SALT_KIND = 0x8702;
const SALT_DARK = 0x8703;
const SALT_CLUMP = 0x8704;
/** The ranks' streams, by the parcel's id: SALT_RANK + 8 · rank + n, each with room for a place's number in its low 16 bits. */
const SALT_RANK = (n: number): number => (0x7a00 + n) * 0x10000;
const WALL = 16;
const ENDS = 17;
const MANTLE = 18;
const CLOSE = 19;

/** The odd ones, which may be dark, start late: the bright ones are the longer. */
const cellStart = (seed: number, k: number): number => (k + (k % 2 === 0 ? 0 : WOODS.longerM / 2 / WOODS.cellM)) * WOODS.cellM + (hash01(seed, k, SALT_CELL) * 2 - 1) * WOODS.strayM;

/** Whether a wood is one that closes like a wall. */
export const isDark = (kind: WoodKind | null): boolean => kind === 'sugi' || kind === 'bamboo';

/** Which wood grows at a world distance, where there is one. */
export function woodAt(seed: number, x: number): WoodKind {
  let k = Math.floor(x / WOODS.cellM);
  if (cellStart(seed, k) > x) k--;
  else if (cellStart(seed, k + 1) <= x) k++;
  if (k % 2 === 0 || hash01(seed, k, SALT_DARK) >= WOODS.dark) return 'mixed';
  // By the land at its middle, so that it is one wood from end to end.
  const w = biomeWeights(seed, (k + 0.5) * WOODS.cellM + WOODS.longerM / 4);
  const odds = WOOD_ODDS[w.mountain > w.forest ? 'mountain' : 'forest'];
  const kinds = Object.keys(odds) as (keyof typeof odds)[];
  let r = hash01(seed, k, SALT_KIND) * kinds.reduce((sum, kind) => sum + odds[kind], 0);
  for (const kind of kinds) if ((r -= odds[kind]) < 0) return kind;
  return kinds[0]!;
}

const cardKind = { stand: 'cedar', boles: 'cedar', cane: 'bamboo', sugiWall: 'cedar', caneWall: 'bamboo', ferns: 'cedar', willow: 'broadleaf', bough: 'broadleaf', boughShade: 'broadleaf', palm: 'broadleaf', mixedWall: 'broadleaf', oak: 'broadleaf', sapling: 'broadleaf', brush: 'broadleaf' } as const satisfies Record<WoodCard, Tree['kind']>;
/** A card's half-width over its height: a tree's card is 2.12 crown radii wide (render/vegetation/treeCards.ts). */
const crownOf = (card: WoodCard): number => WOOD_CARDS[card].wide / 2.12;
const between = ([low, high]: readonly [number, number], r: number): number => low + (high - low) * r;

/** Where along the line parcel `p`'s wood is seen: all of it, or, behind another wood, from its ends in (world m). */
function seenOver(p: LandParcel, parcels: readonly LandParcel[]): (x: number) => boolean {
  const before = parcels.filter((q) => q.kind === 'forest' && q.lateral1 <= p.lateral0 + 1e-6 && q.x1 > p.x0 - WOOD_SEEN_M && q.x0 < p.x1 + WOOD_SEEN_M);
  return (x) => !before.some((q) => x > q.x0 + WOOD_SEEN_M && x < q.x1 - WOOD_SEEN_M);
}

/**
 * Where the wall of parcel `p`'s wood stands, out from the line, and where its trees begin and end along it: the parcel's ends, or as far in as they
 * keep clear of a crossing. A mixed wood has one in the nearest row alone (#351): farther out its trees stand all through it (world/forests.ts).
 */
function wallOf(seed: number, p: LandParcel, kind: WoodKind, features: readonly LineFeature[]): { readonly x0: number; readonly x1: number; readonly wallAt: number } {
  const near = parcelRow(p) === 0;
  if (kind === 'mixed' && !near) return { x0: p.x0, x1: p.x1, wallAt: Infinity };
  const clear = clearRun(features, p.x0, p.x1, p.lateral0, p.lateral1);
  const wall = WOOD_WALLS[kind];
  const inM = 'hill' in wall && near && cuttingsIn(seed, p.x0, p.x1).length > 0 ? wall.hill.at : wall.at[near ? 0 : 1];
  return {
    x0: Math.max(p.x0, clear[0] - TREE_MARGIN_M),
    x1: Math.min(p.x1, clear[1] + TREE_MARGIN_M),
    wallAt: Math.min(p.lateral0 + inM, p.lateral1 - TREE_MARGIN_M - wall.strayM - CARD_HALF_M),
  };
}

/** How far in from its wood's end a wall's first card stands by its middle, and half as wide as the widest (m). */
function wallInset(kind: WoodKind): readonly [inset: number, half: number] {
  const { card } = WOOD_WALLS[kind];
  const half = WOOD_CARDS[card].heightM[1] * crownOf(card) + TREE_MARGIN_M + 0.05;
  return [half + (kind === 'sugi' ? WOOD_MANTLE.closeM.wall : kind === 'bamboo' ? GROVE_MANTLE.closeM.wall : MIXED_WOOD.wallInM), half];
}

/** What the bright mixed wood by the line makes of a tree in its cell (#351). */
export interface MixedTree { readonly kind: 'cedar' | 'broadleaf'; /** Along the line (world m). */ readonly x: number; readonly height: number; readonly card?: 'oak' }

/** How a mixed wood's own trees stand (world/forests.ts, plantParcel). */
export interface MixedStand {
  /** What becomes of a tree whose cell puts it at a place (world m along the line, and out from it), or null for none; `r` 0 to 1 is how well it has grown. */
  stand?(x: number, lateral: number, kind: 'cedar' | 'broadleaf', r: number): MixedTree | null;
  /** Whether what stands at a place may be seen, no wall before it. */
  seen(x: number, lateral: number): boolean;
  /** The share of a wood's undergrowth there is at a place along the line, about a cell with its middle there. */
  mounds(x: number): number;
}

/** The bright mixed wood's on the near parcel `p`: in clumps, each of one height and mostly of one kind, and none behind its wall but by its ends. */
export function mixedStand(seed: number, p: LandParcel, cedars: boolean, features: readonly LineFeature[]): MixedStand {
  const { clumpM, pull, tall, cedar, open, edgeM, endsM } = MIXED_WOOD;
  const { x0, x1, wallAt } = wallOf(seed, p, 'mixed', features);
  const walled = x1 - x0 > 2 * wallInset('mixed')[0];
  const middle = (k: number): number => (k + 0.5 + (hash01(seed, k, SALT_CLUMP) - 0.5) * 0.6) * clumpM;
  const seen = (x: number, lateral: number): boolean => !walled || lateral < wallAt - 1 || x < x0 + endsM || x > x1 - endsM;
  const stand: MixedStand['stand'] = (x, lateral, kind, r) => {
    const near = Math.floor(x / clumpM);
    let k = near;
    for (const q of [near - 1, near + 1]) if (Math.abs(middle(q) - x) < Math.abs(middle(k) - x)) k = q;
    const c = (n: number): number => hash01(seed, k, SALT_CLUMP + n);
    const off = Math.abs(middle(k) - x) / clumpM;
    const at = x + (middle(k) - x) * pull;
    // Now and then a tree of the other kind stays as it was.
    const of = r < 0.12 ? kind : c(1) < cedar[cedars ? 0 : 1] ? 'cedar' : 'broadleaf';
    const card = of === 'broadleaf' && lateral < p.lateral0 + edgeM ? 'oak' : undefined;
    const [low, high] = card ? WOOD_CARDS.oak.heightM : [TREE_SHAPES[of].minHeight, TREE_SHAPES[of].maxHeight];
    const grown = between(tall, c(2)) * (1.1 - 0.5 * off);
    const clearing = c(3) < open;
    if (clearing && r > 0.45) return null;
    return { kind: of, x: at, height: Math.max(between([low, high], r) * (clearing ? 0.72 : grown), low * 0.7), ...(card ? { card } : {}) };
  };
  return { stand, seen, mounds: () => MIXED_WOOD.mounds };
}

/** Where a farther row's mixed wood on parcel `p` is seen past the walls of those before it (world m): all of it where none stands there. */
export function seenPastWalls(seed: number, p: LandParcel, parcels: readonly LandParcel[], features: readonly LineFeature[]): MixedStand {
  const inset = wallInset('mixed')[0];
  const before = parcels
    .filter((q) => q.kind === 'forest' && parcelRow(q) === 0 && q.lateral1 <= p.lateral0 + 1e-6 && q.x1 > p.x0 - WOOD_SEEN_M && q.x0 < p.x1 + WOOD_SEEN_M && woodAt(seed, (q.x0 + q.x1) / 2) === 'mixed')
    .map((q) => wallOf(seed, q, 'mixed', features))
    .filter((q) => q.x1 - q.x0 > 2 * inset);
  // Beside such a wall its brush hides what is low. No farther off than any chunk with a tree of that cell has the parcel before it, or they would not agree.
  const besideM = WOOD_SEEN_M - 2 * FOREST_TREE_PITCH_M;
  return {
    seen: (x) => !before.some((q) => x > q.x0 + WOOD_SEEN_M && x < q.x1 - WOOD_SEEN_M),
    mounds: (x) => (before.some((q) => x > q.x0 - besideM && x < q.x1 + besideM) ? MIXED_WOOD.mounds : 1),
  };
}

/** Plant wood `kind` on parcel `p`, of which this chunk owns the trees whose foot is in [start, end). */
export function plantWood(seed: number, p: LandParcel, kind: WoodKind, parcels: readonly LandParcel[], features: readonly LineFeature[], start: number, end: number, trees: Tree[]): void {
  const row = parcelRow(p);
  const near = row === 0;
  const seen = seenOver(p, parcels);
  // The ones over a cutting stand on its hill: a plantation with one is the shallower, so that its wall is up there too.
  const cuttings = near ? cuttingsIn(seed, p.x0, p.x1) : [];
  const hill = kind === 'sugi' && cuttings.length > 0 ? WOOD_WALLS.sugi.hill : undefined;
  const { x0, x1, wallAt } = wallOf(seed, p, kind, features);
  // Several trees on one card stand as low as the lowest of them, so that none hangs over a slope.
  const lowest = (x: number, at: number, crown: number): number => (cuttings.length > 0 ? Math.min(...[-0.6, 0, 0.6].map((u) => groundAt(cuttings, x + u * crown, at))) : 0);
  const wallFoot = (x: number, at: number, crown: number): number => Math.max(lowest(x, at, crown) - WOOD_WALLS.sugi.hill.sunkM, 0);
  const caneFoot = (x: number, at: number): number => Math.max(groundAt(cuttings, x, at) - WOOD_WALLS.bamboo.sunkM, 0);
  const put = (plant: WoodCard | 'under' | 'broadleaf' | 'cedar', x: number, lateral: number, r: (n: number) => number, heightM?: readonly [number, number], spare = 0): void => {
    if (x < start || x >= end) return;
    const card = plant === 'under' || plant === 'broadleaf' || plant === 'cedar' ? undefined : plant;
    const [low, high] = UNDERGROWTH.heightM;
    const shape = TREE_SHAPES[plant === 'cedar' ? 'cedar' : 'broadleaf'];
    const stands = card ? between((card === 'stand' ? undefined : heightM) ?? WOOD_CARDS[card].heightM, r(3)) : plant === 'under' ? low + (high - low) * r(3) ** 1.6 : between(heightM ?? [shape.minHeight + 1, shape.maxHeight + 1.5], r(3));
    const sunk = card === 'cane' ? GROVE_MANTLE.sunk * Math.min(Math.max((WOOD_CARDS.cane.heightM[0] - stands) / GROVE_MANTLE.lowerM, 0), 1) : 0;
    const height = stands / (1 - sunk);
    const crown = height * (card ? crownOf(card) : plant === 'under' ? between(UNDERGROWTH.crown, r(4)) : shape.crown);
    const deep = card ? CARD_HALF_M : crown;
    const at = Math.min(Math.max(lateral, p.lateral0 + TREE_MARGIN_M + deep), p.lateral1 - TREE_MARGIN_M - deep);
    if (x - crown < p.x0 + TREE_MARGIN_M || x + crown > p.x1 - TREE_MARGIN_M || at - deep < p.lateral0 + TREE_MARGIN_M) return;
    if (!clearOfFeatures(features, x - crown, x + crown, at - deep, at + deep) || !woodsPresent(seed, x)) return;
    const ground = card === 'sugiWall' || card === 'mixedWall' ? wallFoot(x, at, crown) : card === 'caneWall' ? caneFoot(x, at) : card === 'boles' ? lowest(x, at, crown) : groundAt(cuttings, x, at);
    trees.push({ ...(ground > 0 || sunk > 0 ? { ground: ground - (ground > 0 && !isWall(card) ? 0.2 : 0) - sunk * height } : {}), kind: card ? cardKind[card] : plant === 'under' ? 'bush' : plant === 'cedar' ? 'cedar' : 'broadleaf', x: x - start, lateral: at, height, crown, rotation: r(5) * Math.PI * 2, ...(spare > 0 ? { rank: Math.max(1 - (1 - r(7)) / spare, 0) } : {}), ...(card === 'boles' ? { wallM: wallAt - at } : {}), ...(card ? { card } : plant === 'under' ? { under: true } : {}) });
  };
  const stream = (rank: number, k: number) => (n: number): number => hash01(seed, p.id, SALT_RANK(8 * rank + n) + k);

  const ranks: readonly WoodRank[] = near ? WOOD_RANKS[kind] : kind === 'mixed' ? [] : WOOD_EDGES[kind];
  ranks.forEach((rank, i) => {
    const n = Math.max(1, Math.round((p.x1 - p.x0) / rank.pitchM));
    const pitch = (p.x1 - p.x0) / n;
    for (let k = Math.max(0, Math.floor((start - p.x0) / pitch) - 1); k < n && p.x0 + (k - 1) * pitch < end; k++) {
      const r = stream(i, k);
      const x = p.x0 + (k + 0.5 + (r(1) * 2 - 1) * rank.stray) * pitch;
      if (r(0) >= rank.share || !seen(x)) continue;
      const inM = between([rank.from, rank.to], r(2));
      if (!hill || rank.from < hill.fromM) put(rank.plant, x, p.lateral0 + inM, r, rank.heightM, rank.spare);
      else {
        // Its crest hides the wall's foot, and what is low before it.
        const plant = rank.plant !== 'ferns' ? rank.plant : r(6) < hill.young.share ? 'cedar' : 'under';
        put(plant, x, p.lateral0 + hill.at - Math.max((WOOD_WALLS.sugi.at[0] - inM) * hill.close, hill.clearM), r, plant === 'cedar' ? hill.young.heightM : undefined);
      }
    }
  });

  if (kind === 'mixed' && !near) return;

  // The wall, its cards overlapping.
  const wall = WOOD_WALLS[kind];
  const [inset, half] = wallInset(kind);
  const from = x0 + inset;
  const run = x1 - inset - from;
  // A whole cedar before the wall, where a card's side would show.
  const close = (x: number, n: number): void => {
    const { before, heightM } = WOOD_MANTLE.closeM;
    const r = stream(CLOSE, n);
    const height = between(heightM, r(0));
    put('cedar', x, wallAt - before - height * TREE_SHAPES.cedar.crown, r, [height, height]);
  };
  // A mixed wood's are of uneven heights, and so widths, and lie closer.
  const [apart, stray] = kind === 'mixed' ? [1, 0.2] : [1.25, 0.3];
  const n = Math.max(1, Math.ceil(run / (half * apart)));
  // How far wall card `k` of a grove reaches to either side.
  const reach = (k: number): number => between(WOOD_CARDS.caneWall.heightM, stream(WALL, k)(3)) * crownOf('caneWall');
  if (run >= 0) {
    let last: { readonly x: number; readonly foot: number; readonly side: number } | undefined;
    for (let k = 0; k <= n; k++) {
      const r = stream(WALL, k);
      const x = from + (run * (k + (k > 0 && k < n ? (r(1) - 0.5) * stray : 0))) / n;
      if (seen(x)) put(wall.card, x, wallAt + (((k % 2) * 2 - 1) * 0.5 + (r(2) - 0.5)) * wall.strayM, r);
      // On a hill its cards stand one above the other, and the higher one's side is to be seen.
      const card = kind !== 'bamboo' ? { x, foot: wallFoot(x, wallAt, half), side: half * 0.8 } : { x, foot: caneFoot(x, wallAt), side: reach(k) };
      const step = last ? card.foot - last.foot : 0;
      const side = step > 0 ? x - card.side : last ? last.x + last.side : x;
      if (kind !== 'bamboo' && Math.abs(step) > WOOD_MANTLE.closeM.stepM) close(side, 2 + k);
      // A grove's side is lit, from the ground to the crowns: a whole clump before its upper part, a young one before its foot.
      if (kind === 'bamboo' && Math.abs(step) > GROVE_MANTLE.closeM.stepM && seen(side)) {
        GROVE_MANTLE.closeM.steps.forEach(({ aside, before, heightM }, i) => {
          const s = stream(CLOSE, 16 + k * 2 + i);
          put('cane', side + Math.sign(step) * between(aside, s(1)), wallAt - between(before, s(2)), s, heightM);
        });
      }
      last = card;
    }
  }

  for (const side of [0, 1]) {
    if (!seen(side === 0 ? from : from + run)) continue;
    if (kind !== 'bamboo') {
      const inM = between(WOOD_MANTLE.closeM.inM, stream(CLOSE, side)(1));
      close(side === 0 ? x0 + inM : x1 - inM, side);
      continue;
    }
    // Bamboo is bare below: a few culms of falling heights, and a bush at their feet.
    GROVE_MANTLE.closeM.plants.forEach(({ plant, aside, before, heightM }, i) => {
      const r = stream(CLOSE, side * 8 + i);
      const x = between(aside, r(1));
      put(plant, side === 0 ? from - reach(0) + x : from + run + reach(n) - x, wallAt - between(before, r(2)), r, heightM);
    });
  }

  // A mixed wood's own trees stand all the way out by its ends (mixedStand).
  if (kind === 'mixed') return;

  // A near wood's ends, all the way out.
  if (near) {
    const { fromM, pitchM, files } = kind === 'sugi' ? WOOD_MANTLE : GROVE_MANTLE;
    for (let k = 0; p.lateral0 + fromM + k * pitchM < p.lateral1; k++) {
      for (const side of [0, 1]) {
        files.forEach((file, i) => {
          const r = stream(MANTLE, k * 8 + side * 4 + i);
          const x = between(file.inM, r(1));
          put(r(0) < file.young ? (kind === 'sugi' ? 'cedar' : 'cane') : file.else, side === 0 ? x0 + x : x1 - x, p.lateral0 + fromM + (k + r(2)) * pitchM, r, file.heightM);
        });
      }
    }
    return;
  }

  // Beyond it, its ends.
  const tree = kind === 'bamboo' ? 'cane' : 'cedar';
  // A whole cedar needs more room to the side than a bare trunk.
  const further = tree === 'cedar' ? 1.8 : 0;
  const pitch = WOOD_ENDS.pitchM[Math.min(row, WOOD_ENDS.pitchM.length - 1)]!;
  for (let k = 0; wallAt + (k + 1) * pitch < p.lateral1; k++) {
    for (const side of [0, 1]) {
      WOOD_ENDS.inM.forEach((inM, file) => {
        const r = stream(ENDS, k * 8 + side * 4 + file);
        const x = inM + further + (r(1) - 0.3) * 1.5;
        put(tree, side === 0 ? x0 + x : x1 - x, wallAt + (k + 0.6 + r(2) * 0.7) * pitch, r);
      });
    }
  }
}
