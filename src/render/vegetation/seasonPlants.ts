import { FALLING, LEAF_STANDS, PERSIMMONS, PORTAL_FACE_LATERAL, SEASON_LEAVES, TREE_SHAPES } from '../../config';
import { hash01 } from '../../sim/random';
import type { Season } from '../../sim/season';
import type { HedgeCard, Tree, WoodCard, YardCrop } from '../../world/forests';
import type { ChunkDescription } from '../../world/generate';
import type { HillTree } from '../../world/hillWoods';
import type { VergePlant } from '../../world/verge';
import { type FieldPiece, leveeLilies, racksIn } from '../../world/racks';
import { WAYSIDE_KINDS } from '../../world/wayside';
import { BLOSSOM, EVERGREEN, type Leaf, leafStand } from './leafStands';
import { isCherry, lieUnder, springMore } from './springPlants';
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
  /** What stands in the place of a plant that is out, where that grew: what of it is otherwise (its name, its size). */
  readonly instead?: Readonly<Partial<Record<PlantName, (t: Readonly<Tree>) => Partial<Tree>>>>;
  /** What has one leaf wherever it stands: an evergreen that turns, a grass gone dry, an oak that is ochre and never red. Hedges, conifers, camphors and small plants have summer's without. The cedars' is also the far villages' and the headlands' dark trees'. */
  readonly leaves?: Readonly<Partial<Record<PlantName, Leaf>>>;
  /** Which of the trees that turn (no conifer, hedge or small plant) are in blossom. */
  readonly blossoms?: (t: Readonly<Tree>, chunk: ChunkDescription) => boolean;
  /**
   * The one of a style's trees that is kept for those in blossom, by number (treeCards.ts, VARIANTS): only they draw it, and the others the rest. A picture is
   * shared by all that draw it, so without one every tree of the style would bloom.
   */
  readonly kept?: Readonly<Partial<Record<TreeStyle, number>>>;
  /** Its broadleaves are bare (winterPictures.ts): where the hill's leaves are an evergreen's stands a conifer, and no bush keeps its leaves. */
  readonly bare?: boolean;
  /** What stands besides, each by the name of a plant that is out, whose box its picture takes, in the leaf it says or, without, its name's in `leaves`; among the field's plants. A pure function of the chunk. */
  readonly more?: (chunk: ChunkDescription) => readonly SeasonTree[];
}

const SALT_LEAF = 0x9d40;
/** Half a card's width over the crown it is drawn with (treeCards.ts, putCard). */
const CARD_HALF = 1.06;

/** What autumn stands in the fields (#366): the racks' sheaves in the kudzu's box, spider lilies in the daylilies'. */
function autumnFields(chunk: ChunkDescription): SeasonTree[] {
  const piece = (verge: VergePlant) => ({ x, lateral, height, half, tone }: FieldPiece): SeasonTree => ({ kind: 'bush', verge, x, lateral, height, crown: half / CARD_HALF, rotation: 0, tone });
  return [...racksIn(chunk).map(piece('kudzu')), ...leveeLilies(chunk).map(piece('daylilies')), ...leavesUnder(chunk)];
}

/** The leaves that lie under a broadleaf standing by itself, in its own; in a wood the floor has them. */
function leavesUnder(chunk: ChunkDescription): SeasonTree[] {
  const { trees, stationTrees } = chunk.middle;
  const leafOf = leavesOf(chunk, 'autumn', SEASON_PLANTS.autumn);
  const out: SeasonTree[] = [];
  for (const t of [...trees, ...stationTrees]) {
    if (t.lateral > FALLING.toM || t.shadowOnly || nameOf(t) !== 'broadleaf') continue;
    const leaf = leafOf(t);
    if (leaf >= 1 && leaf <= 3) out.push({ ...lieUnder(t, 'tomato'), leaf });
  }
  return out;
}

/** Each season's own. (Tests put rows of theirs in.) */
export const SEASON_PLANTS: Record<Season, SeasonPlants> = {
  summer: {},
  /** #366 */
  autumn: {
    // Midsummer's: what flowers then, and the gardens' crops that are over.
    out: new Set(['himawari', 'corn', 'cucumber', 'tomato', 'glory', 'kudzu'] as const),
    // Where the kudzu has died back, silver grass.
    instead: { kudzu: (t) => ({ verge: 'susuki', height: t.height * 1.15, crown: t.height * 0.8 }) },
    leaves: { cedar: EVERGREEN, bough: EVERGREEN, boughShade: EVERGREEN, bamboo: EVERGREEN, cane: EVERGREEN, caneWall: EVERGREEN, willow: 3, oak: 3, fruit: BLOSSOM, kudzu: 3, foxtails: 3 },
    // A persimmon here and there among the gardens' trees, as in the farmyards and the orchards: its fruit has the blossom's paint.
    kept: { round: 1 },
    blossoms: (t, chunk) => t.kind === 'broadleaf' && !t.card && t.height < PERSIMMONS.toM && chunk.middle.houses.length > 0 && hash01(chunk.seed, Math.round((chunk.start + t.x) * 10), SALT_LEAF + 2) < PERSIMMONS.share,
    more: autumnFields,
  },
  /** #369. Under the snow (#368) lie the grasses, the flowers and the crops but the greens and leeks of the gardens; what keeps its leaves stands dark out of it. */
  winter: {
    bare: true,
    out: new Set<PlantName>(['weeds', 'kudzu', 'daylilies', 'reeds', 'brush', 'ferns', ...WAYSIDE_KINDS, 'hydrangea', 'corn', 'cucumber', 'tomato', 'aubergine', 'taro', 'himawari', 'glory', 'imo', 'potted', 'ajisai', 'hana', 'tuft']),
    leaves: { cedar: 5, stand: 5, boles: 5, sugiWall: 5, pine: 5, bamboo: 5, cane: 5, caneWall: 5, palm: 5, trim: 5, trimEnd: 5, grown: 5, grownEnd: 5, bough: 5, boughShade: 5, greens: 5, negi: 5, susuki: BLOSSOM },
  },
  /** #367 */
  spring: {
    out: new Set(['corn', 'cucumber', 'tomato', 'aubergine', 'taro', 'glory', 'ajisai', 'imo']),
    leaves: { cedar: 5 },
    kept: { round: 1, wide: 1 },
    blossoms: isCherry,
    more: springMore,
  },
};

/**
 * Whether a tree's leaves go by its stand: no conifer's or bamboo's, nor a palm's, a hedge's or a small plant's. Nor those of the great trees by the platforms
 * and in the shrines' groves, which are camphors: many cards are one tree there, and would turn each by itself.
 */
const turns = (t: Readonly<Tree>): boolean => (t.kind === 'broadleaf' || t.kind === 'bush') && !t.verge && !t.crop && !t.hedge && t.card !== 'palm' && t.card !== 'bough' && t.card !== 'boughShade';

/** The cedar that stands in a broadleaf's place: higher, and as slim as they are. */
const cedarFor = (t: Readonly<Tree>): Pick<Tree, 'kind' | 'height' | 'crown'> => ({ kind: 'cedar', height: 1.15 * t.height, crown: 1.15 * t.height * TREE_SHAPES.cedar.crown });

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
      const leaf = standing(LEAF_STANDS.near * (t.x - under.x0), LEAF_STANDS.near * ((t.ground ?? 0) + t.height / 2), hills);
      // A tree with a trunk flowers there, not the scrub at its foot, nor the young ones behind a portal's wall, sunk in the slope to half their height.
      return leaf === BLOSSOM && (t.kind !== 'broadleaf' || (off(under) > 0 && t.lateral < PORTAL_FACE_LATERAL + 6)) ? 1 : leaf;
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
    for (const own of list) {
      const other = row.instead?.[nameOf(own)];
      const t = other ? { ...own, ...other(own) } : own;
      if (row.out?.has(nameOf(t))) continue;
      const leaf = leafOf(t);
      if (row.bare && leaf === EVERGREEN && turns(t)) out.push(t.kind === 'bush' ? { ...t, leaf: 2 } : { ...t, ...cedarFor(t), leaf: row.leaves?.cedar ?? leaf });
      else out.push(leaf ? { ...t, leaf } : t);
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
