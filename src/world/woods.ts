import { cuttingsIn, groundAt } from './cutting';
import { TREE_SHAPES, UNDERGROWTH, WOOD_CARDS, WOOD_EDGES, WOOD_ENDS, WOOD_ODDS, WOOD_RANKS, WOOD_SEEN_M, WOOD_WALLS, WOODS } from '../config';
import { hash01 } from '../sim/random';
import { biomeWeights } from './biomes';
import { CARD_HALF_M, isWall, type Tree, TREE_MARGIN_M, type WoodCard, woodsPresent } from './forests';
import { parcelRow, type LandParcel } from './landuse';
import type { LineFeature } from './line';
import { clearOfFeatures } from './villages';

/*
 * The woods (#197): how a forest's parcels, and a grove of bamboo, are planted. Pure; no Three.js.
 *
 * A wood is a few ranks of trees along its near edge, ferns and undergrowth at their feet, and behind
 * them a wall: cards with trunk behind trunk in the dark and the crowns' ragged edge on top
 * (render/vegetation/standPictures.ts). The wall stands in place of every tree beyond it. Only at a
 * parcel's ends are there more, all the way out, for a track or a clearing beside it shows them; and
 * where the row before it is wooded too, a wood is planted only as far in from its ends as the gaps
 * before it show.
 *
 * Which wood it is goes by the place on the line, in stretches of a few hundred metres, so a plantation
 * runs on across the farm tracks. Every other stretch at least is the bright mixed wood, which doesn't close:
 * here it gets only the ferns and the bushes of its edge, and its trees from world/forests.ts.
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
}

const SALT_CELL = 0x8701;
const SALT_KIND = 0x8702;
const SALT_DARK = 0x8703;
/** The ranks' streams, by the parcel's id: SALT_RANK + 8 · rank + n, each with room for a place's number in its low 16 bits. */
const SALT_RANK = (n: number): number => (0x7a00 + n) * 0x10000;
const WALL = 16;
const ENDS = 17;

/** The odd ones, which may be dark, start late: the bright ones are the longer. */
const cellStart = (seed: number, k: number): number => (k + (k % 2 === 0 ? 0 : WOODS.longerM / 2 / WOODS.cellM)) * WOODS.cellM + (hash01(seed, k, SALT_CELL) * 2 - 1) * WOODS.strayM;

/** Whether a wood is one that closes like a wall, and lets no light in. */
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

const cardKind = { stand: 'cedar', cane: 'bamboo', sugiWall: 'cedar', caneWall: 'bamboo', ferns: 'cedar', willow: 'broadleaf' } as const satisfies Record<WoodCard, Tree['kind']>;
/** A card's half-width over its height: a tree's card is 2.12 crown radii wide (render/vegetation/treeCards.ts). */
const crownOf = (card: WoodCard): number => WOOD_CARDS[card].wide / 2.12;
const between = ([low, high]: readonly [number, number], r: number): number => low + (high - low) * r;

/** Where along the line parcel `p`'s wood is seen: all of it, or, behind another wood, from its ends in (world m). */
function seenOver(p: LandParcel, parcels: readonly LandParcel[]): (x: number) => boolean {
  const before = parcels.filter((q) => q.kind === 'forest' && q.lateral1 <= p.lateral0 + 1e-6 && q.x1 > p.x0 - WOOD_SEEN_M && q.x0 < p.x1 + WOOD_SEEN_M);
  return (x) => !before.some((q) => x > q.x0 + WOOD_SEEN_M && x < q.x1 - WOOD_SEEN_M);
}

/** Plant wood `kind` on parcel `p`, of which this chunk owns the trees whose foot is in [start, end). */
export function plantWood(seed: number, p: LandParcel, kind: WoodKind, parcels: readonly LandParcel[], features: readonly LineFeature[], start: number, end: number, trees: Tree[]): void {
  const row = parcelRow(p);
  const near = row === 0;
  const seen = seenOver(p, parcels);
  // The ones over a cutting stand on its hill.
  const cuttings = near ? cuttingsIn(seed, Math.max(p.x0, start), Math.min(p.x1, end)) : [];
  const put = (plant: WoodCard | 'under' | 'broadleaf' | 'cedar', x: number, lateral: number, r: (n: number) => number, heightM?: readonly [number, number]): void => {
    if (x < start || x >= end) return;
    const card = plant === 'under' || plant === 'broadleaf' || plant === 'cedar' ? undefined : plant;
    const [low, high] = UNDERGROWTH.heightM;
    const shape = TREE_SHAPES[plant === 'cedar' ? 'cedar' : 'broadleaf'];
    const height = card ? between(WOOD_CARDS[card].heightM, r(3)) : plant === 'under' ? low + (high - low) * r(3) ** 1.6 : between(heightM ?? [shape.minHeight + 1, shape.maxHeight + 1.5], r(3));
    const crown = height * (card ? crownOf(card) : plant === 'under' ? between(UNDERGROWTH.crown, r(4)) : shape.crown);
    const deep = card ? CARD_HALF_M : crown;
    const at = Math.min(Math.max(lateral, p.lateral0 + TREE_MARGIN_M + deep), p.lateral1 - TREE_MARGIN_M - deep);
    if (x - crown < p.x0 + TREE_MARGIN_M || x + crown > p.x1 - TREE_MARGIN_M || at - deep < p.lateral0 + TREE_MARGIN_M) return;
    if (!clearOfFeatures(features, x - crown, x + crown, at - deep, at + deep) || !woodsPresent(seed, x)) return;
    const ground = groundAt(cuttings, x, at);
    trees.push({ ...(ground > 0 ? { ground: ground - (card && isWall(card) ? 1.6 : 0.2) } : {}), kind: card ? cardKind[card] : plant === 'under' ? 'bush' : plant === 'cedar' ? 'cedar' : 'broadleaf', x: x - start, lateral: at, height, crown, rotation: r(5) * Math.PI * 2, ...(card ? { card } : plant === 'under' ? { under: true } : {}) });
  };
  const stream = (rank: number, k: number) => (n: number): number => hash01(seed, p.id, SALT_RANK(8 * rank + n) + k);

  const ranks: readonly WoodRank[] = near ? WOOD_RANKS[kind] : kind === 'mixed' ? [] : WOOD_EDGES[kind];
  ranks.forEach((rank, i) => {
    const n = Math.max(1, Math.round((p.x1 - p.x0) / rank.pitchM));
    const pitch = (p.x1 - p.x0) / n;
    for (let k = Math.max(0, Math.floor((start - p.x0) / pitch) - 1); k < n && p.x0 + (k - 1) * pitch < end; k++) {
      const r = stream(i, k);
      const x = p.x0 + (k + 0.5 + (r(1) * 2 - 1) * rank.stray) * pitch;
      if (r(0) < rank.share && seen(x)) put(rank.plant, x, p.lateral0 + between([rank.from, rank.to], r(2)), r, rank.heightM);
    }
  });

  // A mixed wood has no wall: its trees stand all through it (world/forests.ts).
  if (kind === 'mixed') return;

  // The wall, its cards overlapping.
  const wall = WOOD_WALLS[kind];
  const at = Math.min(p.lateral0 + wall.at[near ? 0 : 1], p.lateral1 - TREE_MARGIN_M - wall.strayM - CARD_HALF_M);
  const half = WOOD_CARDS[wall.card].heightM[1] * crownOf(wall.card) + TREE_MARGIN_M + 0.05;
  const from = p.x0 + half;
  const run = p.x1 - half - from;
  if (run >= 0) {
    const n = Math.max(1, Math.ceil(run / (half * 1.25)));
    for (let k = 0; k <= n; k++) {
      const r = stream(WALL, k);
      const x = from + (run * (k + (k > 0 && k < n ? (r(1) - 0.5) * 0.3 : 0))) / n;
      if (seen(x)) put(wall.card, x, at + (((k % 2) * 2 - 1) * 0.5 + (r(2) - 0.5)) * wall.strayM, r);
    }
  }

  // Beyond it, its ends.
  const tree = kind === 'bamboo' ? 'cane' : near ? 'stand' : 'cedar';
  // A whole cedar needs more room to the side than a bare trunk.
  const further = tree === 'cedar' ? 1.8 : 0;
  const pitch = WOOD_ENDS.pitchM[Math.min(row, WOOD_ENDS.pitchM.length - 1)]!;
  for (let k = 0; at + (k + 1) * pitch < p.lateral1; k++) {
    for (const side of [0, 1]) {
      WOOD_ENDS.inM.forEach((inM, file) => {
        const r = stream(ENDS, k * 8 + side * 4 + file);
        const x = inM + further + (r(1) - 0.3) * 1.5;
        put(tree, side === 0 ? p.x0 + x : p.x1 - x, at + (k + 0.6 + r(2) * 0.7) * pitch, r);
      });
    }
  }
}
