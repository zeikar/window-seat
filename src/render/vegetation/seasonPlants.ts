import { LEAF_STANDS, SEASON_LEAVES } from '../../config';
import { hash01 } from '../../sim/random';
import type { Season } from '../../sim/season';
import type { HedgeCard, Tree, WoodCard, YardCrop } from '../../world/forests';
import type { ChunkDescription } from '../../world/generate';
import type { HillTree } from '../../world/hillWoods';
import type { VergePlant } from '../../world/verge';
import { WAYSIDE_KINDS } from '../../world/wayside';
import { BLOSSOM, type Leaf, leafStand } from './leafStands';
import type { TreeStyle } from './treePictures';

/*
 * What of the land's trees and plants stands in a season (#361), and in which leaves. The world has summer's, in every season the
 * same; `seasonTrees` is the one way from them to what is drawn, asked by the slots and by what paints their pictures
 * (render/forests.ts), so none is painted that nobody draws. Each season has a row in {@link SEASON_PLANTS}: what it leaves as it is
 * it does not name, and an empty row is summer. Its pictures are in a file of its own (autumnPictures.ts and so on).
 */

/** What a tree or plant is drawn as (treeCards.ts, STYLES). */
export type PlantName = Tree['kind'] | 'fruit' | 'under' | 'pine' | VergePlant | WoodCard | HedgeCard | YardCrop;
export const nameOf = (t: Readonly<Tree>): PlantName => t.verge ?? t.crop ?? t.hedge ?? t.card ?? (t.under ? 'under' : t.pine ? 'pine' : t.fruit ? 'fruit' : t.kind);

/** A tree as a season has it. */
export interface SeasonTree extends Tree {
  /** What became of its leaves (default: nothing). */
  readonly leaf?: Leaf;
}

/** The trees and plants of a chunk that a slot draws, in the chunk's own lists. */
export interface Standing {
  readonly vergePlants: readonly SeasonTree[];
  readonly wayside: readonly SeasonTree[];
  readonly trees: readonly SeasonTree[];
  readonly stationTrees: readonly SeasonTree[];
  readonly pines: readonly SeasonTree[];
  readonly yardPlants: readonly SeasonTree[];
  readonly fieldPlants: readonly SeasonTree[];
  readonly bankPlants: readonly SeasonTree[];
  readonly hillTrees: readonly (SeasonTree & Pick<HillTree, 'rank' | 'ground'>)[];
}

export interface SeasonPlants {
  /** What doesn't stand. Its boxes in the atlas are free for the season's own pictures. */
  readonly out?: ReadonlySet<PlantName>;
  /** What has one leaf wherever it stands: an evergreen that turns, a grass gone dry, an oak that is ochre and never red. Hedges, conifers, camphors and small plants have summer's without. The cedars' is also the far villages' and the headlands' dark trees'. */
  readonly leaves?: Readonly<Partial<Record<PlantName, Leaf>>>;
  /** Which of the trees that turn (no conifer, hedge or small plant) are in blossom. */
  readonly blossoms?: (t: Readonly<Tree>, chunk: ChunkDescription) => boolean;
  /**
   * The one of a style's trees that is kept for those in blossom, by number (treeCards.ts, VARIANTS): only they draw it, and the others the rest. A picture is
   * shared by all that draw it, so without one every tree of the style would bloom.
   */
  readonly kept?: Readonly<Partial<Record<TreeStyle, number>>>;
  /** What stands besides, each by the name of a plant that is out, whose box its picture takes, in the leaf it says or, without, its name's in `leaves`; among the field's plants. A pure function of the chunk. */
  readonly more?: (chunk: ChunkDescription) => readonly SeasonTree[];
}

/** Each season's own. (Tests put rows of theirs in.) */
export const SEASON_PLANTS: Record<Season, SeasonPlants> = {
  summer: {},
  /** #366 */
  autumn: {},
  /** #369. Under the snow (#368) lie the grasses, the flowers and the crops but the greens and leeks of the gardens; what keeps its leaves stands dark out of it. */
  winter: {
    out: new Set<PlantName>(['weeds', 'kudzu', 'daylilies', 'reeds', 'brush', 'ferns', ...WAYSIDE_KINDS, 'hydrangea', 'corn', 'cucumber', 'tomato', 'aubergine', 'taro', 'himawari', 'glory', 'imo', 'potted', 'ajisai', 'hana', 'tuft']),
    leaves: { cedar: 5, stand: 5, boles: 5, sugiWall: 5, pine: 5, bamboo: 5, cane: 5, caneWall: 5, palm: 5, trim: 5, trimEnd: 5, grown: 5, grownEnd: 5, bough: 5, boughShade: 5, greens: 5, negi: 5, susuki: 3 },
  },
  /** #367 */
  spring: {},
};

const SALT_LEAF = 0x9d40;
/**
 * Whether a tree's leaves go by its stand: no conifer's or bamboo's, nor a palm's, a hedge's or a small plant's. Nor those of the great trees by the platforms
 * and in the shrines' groves, which are camphors: many cards are one tree there, and would turn each by itself.
 */
const turns = (t: Readonly<Tree>): boolean => (t.kind === 'broadleaf' || t.kind === 'bush') && !t.verge && !t.crop && !t.hedge && t.card !== 'palm' && t.card !== 'bough' && t.card !== 'boughShade';

/** The leaf of the stand at a place on a hill (m: along, up), by the season's shares: none in a season that turns nothing. */
const standing = (along: number, up: number, shares: readonly [number, number, number, number]): Leaf => (shares.some((s) => s > 0) ? leafStand(along, up, 0, shares) : 0);

/** The leaf of a tree that turns, at a place along the line (world m) and out from it, by the season's shares; `seed` and the place give those that stray from their stand. */
export function woodLeaf(seed: number, x: number, lateral: number, season: Season): Leaf {
  const [a, b, c] = SEASON_LEAVES[season].woods;
  const key = Math.round(x * 100) + Math.round(lateral * 100) * 7919;
  // One that strays has the leaf of some stand elsewhere.
  const away = hash01(seed, key, SALT_LEAF) < LEAF_STANDS.strayed ? hash01(seed, key, SALT_LEAF + 1) * 1e6 : 0;
  return standing(LEAF_STANDS.near * x + away, (LEAF_STANDS.near * lateral) / LEAF_STANDS.deepM, [a, b, c, 0]);
}

/** Which leaves `season` gives each tree of `chunk`. */
function leavesOf(chunk: ChunkDescription, season: Season, row: SeasonPlants): (t: Readonly<Tree>) => Leaf {
  const { hills } = SEASON_LEAVES[season];
  const hill = new Set<Readonly<Tree>>(chunk.middle.hillTrees);
  return (t) => {
    const fixed = row.leaves?.[nameOf(t)];
    if (!turns(t)) return fixed ?? 0;
    if (row.blossoms?.(t, chunk)) return BLOSSOM;
    if (fixed !== undefined) return fixed;
    if (hill.has(t)) {
      // As the slope it stands on (tunnelLayers.ts): by its place along the hill, and up it.
      const off = ({ x0, x1 }: { readonly x0: number; readonly x1: number }): number => Math.max(x0 - t.x, t.x - x1);
      const under = chunk.middle.tunnelHills.reduce((a, b) => (off(b) < off(a) ? b : a));
      return standing(LEAF_STANDS.near * (t.x - under.x0), LEAF_STANDS.near * ((t.ground ?? 0) + t.height / 2), hills);
    }
    return woodLeaf(chunk.seed, chunk.start + t.x, t.lateral, season);
  };
}

const built = new WeakMap<ChunkDescription, { readonly season: Season; readonly row: SeasonPlants; readonly stands: Standing }>();

/** What stands of a chunk's trees and plants in a season, each in its leaves. In summer the chunk's own lists. */
export function seasonTrees(chunk: ChunkDescription, season: Season): Standing {
  const { near: { vergePlants, wayside }, middle: { trees, stationTrees, pines, yardPlants, fieldPlants, bankPlants, hillTrees } } = chunk;
  const own: Standing = { vergePlants, wayside, trees, stationTrees, pines, yardPlants, fieldPlants, bankPlants, hillTrees };
  if (season === 'summer') return own;
  const row = SEASON_PLANTS[season];
  const held = built.get(chunk);
  if (held?.season === season && held.row === row) return held.stands;
  const leafOf = leavesOf(chunk, season, row);
  const inSeason = <T extends Tree>(list: readonly T[]): (T & SeasonTree)[] => {
    const out: (T & SeasonTree)[] = [];
    for (const t of list) {
      if (row.out?.has(nameOf(t))) continue;
      const leaf = leafOf(t);
      out.push(leaf ? { ...t, leaf } : t);
    }
    return out;
  };
  const stands: Standing = {
    vergePlants: inSeason(vergePlants), wayside: inSeason(wayside), trees: inSeason(trees), stationTrees: inSeason(stationTrees), pines: inSeason(pines), yardPlants: inSeason(yardPlants),
    fieldPlants: [...inSeason(fieldPlants), ...(row.more?.(chunk) ?? []).map((t) => ({ leaf: row.leaves?.[nameOf(t)], ...t }))], bankPlants: inSeason(bankPlants), hillTrees: inSeason(hillTrees),
  };
  built.set(chunk, { season, row, stands });
  return stands;
}
